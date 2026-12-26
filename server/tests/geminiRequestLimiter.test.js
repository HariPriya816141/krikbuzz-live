import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimitAwareFetch, GeminiRequestLimiter } from '../services/geminiRequestLimiter.js';

test('shared Gemini budget is capped at ten requests per minute with at most two commentary calls', async () => {
  const limiter = new GeminiRequestLimiter({ now: () => 1000 });
  await limiter.run('commentary', async () => {});
  await limiter.run('commentary', async () => {});
  await assert.rejects(limiter.run('commentary', async () => {}), error => error.reason === 'commentary_budget_exhausted');
  for (let index = 0; index < 8; index += 1) await limiter.run(index % 2 ? 'ask_match' : 'moderation', async () => {});
  await assert.rejects(limiter.run('ask_match', async () => {}), error => error.statusCode === 429 && error.retryAfterMs === 60000);
});

test('shared limiter never runs two Gemini requests at once', async () => {
  const limiter = new GeminiRequestLimiter();
  let complete;
  const first = limiter.run('ask_match', () => new Promise(resolve => { complete = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(limiter.run('moderation', async () => {}), error => error.reason === 'request_in_flight');
  complete('done');
  assert.equal(await first, 'done');
});

test('429 Retry-After blocks later Gemini requests until the provider delay expires', async () => {
  let now = 1000;
  const limiter = new GeminiRequestLimiter({ now: () => now });
  let fetchCalls = 0;
  const fetchWithRateLimit = createRateLimitAwareFetch(limiter, async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }), {
      status: 429,
      headers: { 'retry-after': '30', 'content-type': 'application/json' }
    });
  });
  const response = await fetchWithRateLimit('https://example.invalid');
  assert.equal(response.status, 429);
  await assert.rejects(limiter.run('moderation', async () => {}), error => error.reason === 'provider_retry_after' && error.retryAfterMs === 30000);
  now += 30000;
  await limiter.run('moderation', async () => {});
  assert.equal(fetchCalls, 1);
});
