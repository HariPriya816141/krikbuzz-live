export class GeminiRequestLimitError extends Error {
  constructor(retryAfterMs, reason = 'request_budget_exhausted') {
    super('Gemini request budget is temporarily exhausted.');
    this.name = 'GeminiRequestLimitError';
    this.statusCode = 429;
    this.retryAfterMs = retryAfterMs;
    this.reason = reason;
  }
}

function parseRetryAfter(value, now) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

export class GeminiRequestLimiter {
  constructor({ windowMs = 60000, maxRequests = 10, maxCommentaryRequests = 2, now = Date.now } = {}) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.maxCommentaryRequests = maxCommentaryRequests;
    this.now = now;
    this.requests = [];
    this.commentaryRequests = [];
    this.active = false;
    this.blockedUntil = 0;
  }

  noteRateLimit(retryAfterHeader) {
    const now = this.now();
    const retryAfterMs = parseRetryAfter(retryAfterHeader, now) ?? this.windowMs;
    this.blockedUntil = Math.max(this.blockedUntil, now + retryAfterMs);
    return retryAfterMs;
  }

  async run(feature, operation) {
    const now = this.now();
    this.requests = this.requests.filter(timestamp => now - timestamp < this.windowMs);
    this.commentaryRequests = this.commentaryRequests.filter(timestamp => now - timestamp < this.windowMs);

    if (now < this.blockedUntil) throw new GeminiRequestLimitError(this.blockedUntil - now, 'provider_retry_after');
    if (this.active) throw new GeminiRequestLimitError(1000, 'request_in_flight');
    if (this.requests.length >= this.maxRequests) {
      throw new GeminiRequestLimitError(this.requests[0] + this.windowMs - now);
    }
    if (feature === 'commentary' && this.commentaryRequests.length >= this.maxCommentaryRequests) {
      throw new GeminiRequestLimitError(this.commentaryRequests[0] + this.windowMs - now, 'commentary_budget_exhausted');
    }

    this.active = true;
    this.requests.push(now);
    if (feature === 'commentary') this.commentaryRequests.push(now);
    try {
      return await operation();
    } finally {
      this.active = false;
    }
  }
}

export function createRateLimitAwareFetch(limiter, fetchImpl = (...args) => globalThis.fetch(...args)) {
  return async (...args) => {
    const response = await fetchImpl(...args);
    if (response.status === 429) limiter.noteRateLimit(response.headers.get('retry-after'));
    return response;
  };
}
