import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createWebSocketHub } from '../services/websocketService.js';
import matchRoutes from '../routes/matchRoutes.js';
import express from 'express';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function fakeModels({ matches = ['demo', 'other'], balls = [] } = {}) {
  return {
    Match: { exists: async ({ _id }) => matches.includes(_id) ? { _id } : null },
    Ball: {
      find: ({ matchId, seq }) => ({
        sort: () => ({ lean: async () => balls.filter(ball => ball.matchId === matchId && ball.seq > seq.$gt).sort((a, b) => a.seq - b.seq) })
      }),
      findOne: ({ matchId }) => ({
        sort: () => ({ select: () => ({ lean: async () => {
          const found = balls.filter(ball => ball.matchId === matchId).sort((a, b) => b.seq - a.seq)[0];
          return found ? { seq: found.seq } : null;
        } }) })
      })
    }
  };
}

async function setup(models = fakeModels()) {
  const server = http.createServer();
  const hub = createWebSocketHub(server, { ...models, heartbeatMs: 100000 });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    hub,
    url: `ws://127.0.0.1:${address.port}/ws`,
    async close() {
      hub.close();
      if (server.listening) await new Promise(resolve => server.close(resolve));
    }
  };
}

function openSocket(url) {
  const socket = new WebSocket(url);
  socket.ballQueue = [];
  socket.ballWaiters = [];
  socket.on('message', data => {
    const message = JSON.parse(data.toString());
    const waiter = socket.ballWaiters.shift();
    if (waiter) waiter(message);
    else socket.ballQueue.push(message);
  });
  socket.nextBall = () => socket.ballQueue.length
    ? Promise.resolve(socket.ballQueue.shift())
    : new Promise(resolve => socket.ballWaiters.push(resolve));
  return once(socket, 'open').then(() => socket);
}

test('WebSocket connects and sends replay in the required JSON shape and order', async t => {
  const db = fakeModels({ balls: [
    { matchId: 'demo', seq: 2, runs: 4 },
    { matchId: 'demo', seq: 1, runs: 1 }
  ] });
  const setupResult = await setup(db);
  t.after(() => setupResult.close());
  const socket = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  t.after(() => socket.close());
  const first = await socket.nextBall();
  const second = await socket.nextBall();
  assert.deepEqual([first.seq, second.seq], [1, 2]);
  assert.equal(first.type, 'ball');
  assert.equal(first.ball.runs, 1);
});

test('multiple clients receive the same match ball, while other match subscribers do not', async t => {
  const setupResult = await setup();
  t.after(() => setupResult.close());
  const first = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  const second = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  const other = await openSocket(`${setupResult.url}?matchId=other&since=0`);
  t.after(() => { first.close(); second.close(); other.close(); });
  await wait(10);
  const one = first.nextBall();
  const two = second.nextBall();
  setupResult.hub.broadcast({ matchId: 'demo', seq: 1, runs: 6 });
  assert.equal((await one).seq, 1);
  assert.equal((await two).seq, 1);
  assert.equal(setupResult.hub.getClientCount('demo'), 2);
  assert.equal(setupResult.hub.getClientCount('other'), 1);
  assert.equal(other.ballQueue.length, 0);
});

test('duplicate live sequences are suppressed and increasing sequences are delivered', async t => {
  const setupResult = await setup();
  t.after(() => setupResult.close());
  const socket = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  t.after(() => socket.close());
  await wait(10);
  const messages = [socket.nextBall(), socket.nextBall(), socket.nextBall()];
  setupResult.hub.broadcast({ matchId: 'demo', seq: 1, runs: 1 });
  setupResult.hub.broadcast({ matchId: 'demo', seq: 1, runs: 1 });
  setupResult.hub.broadcast({ matchId: 'demo', seq: 2, runs: 2 });
  setupResult.hub.broadcast({ matchId: 'demo', seq: 3, runs: 3 });
  assert.deepEqual((await Promise.all(messages)).map(message => message.seq), [1, 2, 3]);
});

test('a ball arriving during replay is buffered, ordered and not duplicated', async t => {
  let releaseReplay;
  let replayStarted;
  const replayReady = new Promise(resolve => { replayStarted = resolve; });
  const replayGate = new Promise(resolve => { releaseReplay = resolve; });
  const models = fakeModels();
  models.Ball.find = () => ({ sort: () => ({ lean: async () => { replayStarted(); await replayGate; return [
    { matchId: 'demo', seq: 1, runs: 0 }, { matchId: 'demo', seq: 2, runs: 4 }
  ]; } }) });
  const setupResult = await setup(models);
  t.after(() => setupResult.close());
  const socket = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  t.after(() => socket.close());
  await replayReady;
  setupResult.hub.broadcast({ matchId: 'demo', seq: 2, runs: 4 });
  setupResult.hub.broadcast({ matchId: 'demo', seq: 3, runs: 6 });
  releaseReplay();
  const messages = [socket.nextBall(), socket.nextBall(), socket.nextBall()];
  assert.deepEqual((await Promise.all(messages)).map(message => message.seq), [1, 2, 3]);
});

test('invalid match and invalid since values are rejected during upgrade', async t => {
  const setupResult = await setup();
  t.after(() => setupResult.close());
  async function statusFor(path) {
    const socket = new WebSocket(`${setupResult.url}${path}`);
    socket.on('error', () => {});
    const response = await new Promise(resolve => socket.on('unexpected-response', (_request, result) => resolve(result)));
    return response.statusCode;
  }
  assert.equal(await statusFor('?matchId=missing&since=0'), 404);
  assert.equal(await statusFor('?matchId=demo&since=-1'), 400);
  assert.equal(await statusFor('?matchId=demo&since=1.2'), 400);
});

test('closed clients are removed and remaining clients continue receiving balls', async t => {
  const setupResult = await setup();
  t.after(() => setupResult.close());
  const closed = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  const live = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  closed.close();
  await once(closed, 'close');
  await wait(10);
  assert.equal(setupResult.hub.getClientCount('demo'), 1);
  const message = live.nextBall();
  setupResult.hub.broadcast({ matchId: 'demo', seq: 1, runs: 4 });
  assert.equal((await message).seq, 1);
  t.after(() => live.close());
});

test('leaderboard updates reach all subscribers without changing ball replay', async t => {
  const setupResult = await setup();
  t.after(() => setupResult.close());
  const first = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  const second = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  t.after(() => { first.close(); second.close(); });
  await wait(10);
  const one = first.nextBall();
  const two = second.nextBall();
  setupResult.hub.broadcastMessage('demo', { type: 'leaderboard_update', leaderboard: [{ userId: 'u1', totalPoints: 10 }] });
  assert.equal((await one).type, 'leaderboard_update');
  assert.equal((await two).leaderboard[0].totalPoints, 10);
  const next = first.nextBall();
  setupResult.hub.broadcast({ matchId: 'demo', seq: 1, runs: 4 });
  assert.equal((await next).type, 'ball');
});

test('chat messages are delivered only to subscribers of their match', async t => {
  const setupResult = await setup();
  t.after(() => setupResult.close());
  const demo = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  const demoAlso = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  const other = await openSocket(`${setupResult.url}?matchId=other&since=0`);
  t.after(() => { demo.close(); demoAlso.close(); other.close(); });
  await wait(10);
  setupResult.hub.broadcastMessage('demo', { type: 'chat_message', message: { user: 'Fan', text: 'Six!', timestamp: 'now' } });
  const message = await demo.nextBall();
  const secondMessage = await demoAlso.nextBall();
  assert.equal(message.type, 'chat_message');
  assert.equal(message.message.text, 'Six!');
  assert.equal(secondMessage.message.user, 'Fan');
  assert.deepEqual(other.ballQueue, []);
});

test('commentary updates carry the persisted delivery sequence without rebroadcasting a ball', async t => {
  const setupResult = await setup();
  t.after(() => setupResult.close());
  const socket = await openSocket(`${setupResult.url}?matchId=demo&since=0`);
  t.after(() => socket.close());
  await wait(10);
  const received = socket.nextBall();
  setupResult.hub.broadcastMessage('demo', { type: 'commentary_update', seq: 101, commentary: 'A crisp four.' });
  const update = await received;
  assert.deepEqual(update, { type: 'commentary_update', seq: 101, commentary: 'A crisp four.' });
});

test('balls HTTP endpoint filters by since and rejects invalid sequence input', async t => {
  const models = fakeModels({ balls: [
    { matchId: 'demo', seq: 1 }, { matchId: 'demo', seq: 2 }, { matchId: 'other', seq: 3 }
  ] });
  const app = express();
  app.use('/api/matches', matchRoutes({ Ball: models.Ball, isDatabaseReady: () => true }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const result = await fetch(`${base}/api/matches/demo/balls?since=1`).then(response => response.json());
  assert.deepEqual(result.balls.map(ball => ball.seq), [2]);
  const invalid = await fetch(`${base}/api/matches/demo/balls?since=bad`);
  assert.equal(invalid.status, 400);
});
