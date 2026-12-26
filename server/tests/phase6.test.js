import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import ChatMessage from '../models/ChatMessage.js';
import { createChatController } from '../controllers/chatController.js';
import chatRoutes from '../routes/chatRoutes.js';
import { requireRole } from '../middleware/authMiddleware.js';
import { ChatError, sendChatMessage } from '../services/chatService.js';
import { createModerationService} from '../services/moderationService.js';
import { createChatRateLimiter } from '../services/rateLimitService.js';

function chatStore(matches = ['demo']) {
  const saved = [];
  return {
    saved,
    Match: { exists: async ({ _id }) => matches.includes(_id) ? { _id } : null },
    ChatMessage: { create: async fields => {
      const message = { _id: `c${saved.length + 1}`, timestamp: new Date('2026-12-21T00:00:00.000Z'), ...fields };
      saved.push(message);
      return message;
    } }
  };
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test('ChatMessage validates text and stores only minimal user and match references', async () => {
  const model = new ChatMessage({ userId: 'not-an-object-id', matchId: 'demo', text: '', moderationStatus: 'blocked' });
  const error = await model.validate().then(() => null, validationError => validationError);
  assert.ok(error);
  assert.ok(error.errors.userId);
  assert.ok(error.errors.text);
  assert.ok(error.errors.moderationStatus);
  assert.ok(ChatMessage.schema.indexes().some(([keys]) => keys.matchId && keys.timestamp));
});

test('valid message is moderated, trimmed, persisted and returned', async () => {
  const db = chatStore();
  let moderatedText;
  const message = await sendChatMessage({
    ...db, userId: 'fan-1', matchId: 'demo', text: '  What a fantastic six!  ',
    moderation: { moderate: async text => { moderatedText = text; return { allowed: true }; } },
    rateLimiter: createChatRateLimiter()
  });
  assert.equal(moderatedText, 'What a fantastic six!');
  assert.equal(message.text, moderatedText);
  assert.equal(message.moderationStatus, 'approved');
  assert.equal(db.saved.length, 1);
});

test('empty, non-text, oversized and invalid-match messages are rejected', async () => {
  const db = chatStore();
  const common = { ...db, userId: 'u1', matchId: 'demo', moderation: { moderate: async () => ({ allowed: true }) }, rateLimiter: createChatRateLimiter() };
  await assert.rejects(sendChatMessage({ ...common, text: '   ' }), { statusCode: 400 });
  await assert.rejects(sendChatMessage({ ...common, text: 42 }), { statusCode: 400 });
  await assert.rejects(sendChatMessage({ ...common, text: 'x'.repeat(501) }), { statusCode: 400 });
  await assert.rejects(sendChatMessage({ ...common, matchId: 'missing', text: 'hello' }), { statusCode: 404 });
  assert.equal(db.saved.length, 0);
});

test('local moderation allows harmless cricket banter and blocks configured phrases', async () => {
  const moderation = createModerationService({
    blockedTerms: ['abusive text', 'go die']
  });

  assert.deepEqual(await moderation.moderate('What a finish!'), { allowed: true });
  assert.deepEqual(await moderation.moderate('abusive text'), { allowed: false });
  assert.deepEqual(await moderation.moderate('GO DIE!'), { allowed: false });
});

test('local moderation does not call Gemini', async () => {
  let calls = 0;

  const moderation = createModerationService({
    blockedTerms: ['abusive text'],
    apiKey: 'test-key',
    generate: async () => {
      calls += 1;
      return '{"allowed":false}';
    }
  });

  assert.deepEqual(await moderation.moderate('Great six!'), { allowed: true });
  assert.deepEqual(await moderation.moderate('abusive text'), { allowed: false });
  assert.equal(calls, 0);
});


test('blocked message returns 422 and is neither stored nor broadcast', async () => {
  const db = chatStore();
  const events = [];
  const controller = createChatController({
    ...db, moderation: { moderate: async () => ({ allowed: false }) }, rateLimiter: createChatRateLimiter(),
    webSocketHub: { broadcastMessage: (...args) => events.push(args) }
  });
  const res = responseRecorder();
  await controller.send({ user: { id: 'fan-1', name: 'Fan' }, params: { id: 'demo' }, body: { text: 'abusive message' } }, res, error => { throw error; });
  assert.equal(res.statusCode, 422);
  assert.equal(db.saved.length, 0);
  assert.equal(events.length, 0);
});


test('chat controller uses authenticated identity and broadcasts only persisted content', async () => {
  const db = chatStore();
  const events = [];
  const controller = createChatController({
    ...db, moderation: { moderate: async () => ({ allowed: true }) }, rateLimiter: createChatRateLimiter(),
    webSocketHub: { broadcastMessage: (...args) => events.push(args) }
  });
  const res = responseRecorder();
  await controller.send({
    user: { id: 'verified-user', name: 'Verified Fan' }, params: { id: 'demo' },
    body: { userId: 'attacker', text: 'Great shot!' }
  }, res, error => { throw error; });
  assert.equal(res.statusCode, 201);
  assert.equal(db.saved[0].userId, 'verified-user');
  assert.deepEqual(events[0][1], { type: 'chat_message', message: { user: 'Verified Fan', text: 'Great shot!', timestamp: '2026-12-21T00:00:00.000Z' } });
});

test('rate limiter allows five messages per user, rejects the sixth and resets after ten seconds', () => {
  let time = 100;
  const limiter = createChatRateLimiter({ limit: 5, windowMs: 10000, now: () => time });
  for (let index = 0; index < 5; index += 1) assert.equal(limiter.consume('fan-1'), true);
  assert.equal(limiter.consume('fan-1'), false);
  assert.equal(limiter.consume('fan-2'), true);
  time += 10000;
  assert.equal(limiter.consume('fan-1'), true);
});

test('chat endpoint requires authentication', async t => {
  const db = chatStore();
  const app = express();
  app.use(express.json());
  app.use('/api/matches', chatRoutes({
    controller: { send: (_req, res) => res.status(201).end() },
    isDatabaseReady: () => true,
    jwtSecret: 'test-secret'
  }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/matches/demo/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello' })
  });
  assert.equal(response.status, 401);
});

test('admin roles are rejected by the fan-only role check', () => {
  let statusCode;
  const res = { status(code) { statusCode = code; return this; }, json() { return this; } };
  requireRole('fan')({ user: { role: 'admin' } }, res, () => assert.fail('Admin should not pass the fan role check'));
  assert.equal(statusCode, 403);
});

test('rate limiter runs only after text and match validation', async () => {
  const db = chatStore();
  let calls = 0;
  const rateLimiter = { consume: () => { calls += 1; return true; } };
  const common = { ...db, userId: 'u1', matchId: 'demo', moderation: { moderate: async () => ({ allowed: true }) }, rateLimiter };
  await assert.rejects(sendChatMessage({ ...common, text: '' }), ChatError);
  await assert.rejects(sendChatMessage({ ...common, matchId: 'missing', text: 'hello' }), ChatError);
  assert.equal(calls, 0);
});

test('chat controller returns 429 after five valid messages from the same fan', async () => {
  const db = chatStore();
  const controller = createChatController({
    ...db, moderation: { moderate: async () => ({ allowed: true }) }, rateLimiter: createChatRateLimiter(),
    webSocketHub: { broadcastMessage() {} }
  });
  const statuses = [];
  for (let index = 0; index < 6; index += 1) {
    const res = responseRecorder();
    await controller.send({ user: { id: 'same-fan', name: 'Fan' }, params: { id: 'demo' }, body: { text: `message ${index}` } }, res, error => { throw error; });
    statuses.push(res.statusCode);
  }
  assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429]);
  assert.equal(db.saved.length, 5);
});
