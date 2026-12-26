
const DEFAULT_BLOCKED_TERMS = [
  'kill yourself',
  'go die',
  'racial slur',
  'hate speech'
];

export class ModerationUnavailable extends Error {
  constructor() {
    super('Message moderation is temporarily unavailable.');
    this.statusCode = 503;
  }
}

function normalizeForModeration(value) {
  return value.toLowerCase().normalize('NFKC').replace(/[^a-z0-9]+/g, ' ').trim();
}

function hasBlockedTerm(text, terms) {
  const normalizedText = ` ${normalizeForModeration(text)} `;
  return terms.some(term => {
    const normalizedTerm = normalizeForModeration(term);
    return normalizedTerm && normalizedText.includes(` ${normalizedTerm} `);
  });
}

export function createModerationService({
  blockedTerms = [
    ...DEFAULT_BLOCKED_TERMS,
    ...(process.env.CHAT_BLOCKED_TERMS ?? '')
      .split(',')
      .map(term => term.trim())
      .filter(Boolean)
  ],
  cacheTtlMs = 60000,
  cacheLimit = 500
} = {}) {
  const cache = new Map();

  return {
    async moderate(text) {
      const normalized = normalizeForModeration(text);
      const cached = cache.get(normalized);

      if (cached && cached.expiresAt > Date.now()) {
        return cached.decision;
      }

      const decision = {
        allowed: !hasBlockedTerm(text, blockedTerms)
      };

      if (cache.size >= cacheLimit) {
        cache.delete(cache.keys().next().value);
      }

      cache.set(normalized, {
        decision,
        expiresAt: Date.now() + cacheTtlMs
      });

      return decision;
    }
  };
}
