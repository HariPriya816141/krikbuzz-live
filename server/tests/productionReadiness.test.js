import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createHealthRoutes } from '../routes/healthRoutes.js';
import { createGracefulShutdown } from '../services/gracefulShutdown.js';

test('liveness stays healthy while readiness follows MongoDB connectivity', async t => {
  let connected = false;
  const app = express();
  app.use(createHealthRoutes({ isDatabaseConnected: () => connected }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  assert.equal((await fetch(`${base}/api/ready`)).status, 503);
  connected = true;
  assert.equal((await fetch(`${base}/api/ready`)).status, 200);
  connected = false;
  assert.equal((await fetch(`${base}/api/ready`)).status, 503);
});

test('graceful shutdown is idempotent and stops simulator, HTTP, WebSocket and MongoDB once', async () => {
  const events = [];
  const server = http.createServer((_req, res) => res.end('ok'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const shutdown = createGracefulShutdown({
    server,
    stopSimulator: async () => { events.push('simulator'); },
    closeWebSockets: async () => { events.push('websocket'); },
    disconnectDatabase: async () => { events.push('database'); }
  });
  const first = shutdown();
  const second = shutdown();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.deepEqual(events, ['simulator', 'websocket', 'database']);
  assert.equal(server.listening, false);
});
