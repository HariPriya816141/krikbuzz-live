export function createChatRateLimiter({ limit = 5, windowMs = 10000, now = Date.now } = {}) {
  const recentMessages = new Map();

  return {
    consume(userId) {
      const key = String(userId);
      const cutoff = now() - windowMs;
      const recent = (recentMessages.get(key) ?? []).filter(timestamp => timestamp > cutoff);
      if (recent.length >= limit) {
        recentMessages.set(key, recent);
        return false;
      }
      recent.push(now());
      recentMessages.set(key, recent);
      return true;
    }
  };
}
