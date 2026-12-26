import { WebSocket, WebSocketServer } from 'ws';

const MAX_REPLAY_BUFFER = 10000;
const MAX_BUFFERED_BYTES = 1024 * 1024;

export function getBallsSince(Ball, matchId, since = 0) {
  return Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).lean();
}

export function createWebSocketHub(server, { Match, Ball, heartbeatMs = 30000 }) {
  const socketsByMatch = new Map();
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  function removeClient(client) {
    const clients = socketsByMatch.get(client.matchId);
    clients?.delete(client);
    if (clients?.size === 0) socketsByMatch.delete(client.matchId);
  }

  function sendBall(client, ball) {
    if (client.socket.readyState !== WebSocket.OPEN || ball.seq <= client.lastSeq) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      client.socket.close(1013, 'Client is too slow; reconnect to replay missed balls');
      return;
    }
    client.lastSeq = ball.seq;
    try { client.socket.send(JSON.stringify({ type: 'ball', seq: ball.seq, ball })); }
    catch {
      client.socket.terminate();
      removeClient(client);
    }
  }

  function sendMessage(client, message) {
    if (client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      client.socket.close(1013, 'Client is too slow; reconnect to replay missed balls');
      return;
    }
    try { client.socket.send(JSON.stringify(message)); }
    catch {
      client.socket.terminate();
      removeClient(client);
    }
  }

  function broadcast(ball) {
    const clients = socketsByMatch.get(ball.matchId);
    if (!clients) return;
    for (const client of clients) {
      if (client.replaying) {
        client.pending.push(ball);
        if (client.pending.length > MAX_REPLAY_BUFFER) client.socket.close(1013, 'Replay buffer exceeded; reconnect to replay missed balls');
      } else sendBall(client, ball);
    }
  }

  function broadcastMessage(matchId, message) {
    const clients = socketsByMatch.get(matchId);
    if (!clients) return;
    for (const client of clients) {
      if (client.replaying) client.pendingMessages.push(message);
      else sendMessage(client, message);
    }
  }

  async function replay(client) {
    try {
      const storedBalls = await getBallsSince(Ball, client.matchId, client.lastSeq);
      // The client was subscribed before this query. Merge the database snapshot with
      // live events buffered during the query, then send each sequence only once.
      const bySequence = new Map();
      for (const ball of [...storedBalls, ...client.pending]) {
        if (ball.seq > client.lastSeq) bySequence.set(ball.seq, ball);
      }
      client.pending.length = 0;
      const orderedBalls = [...bySequence.values()].sort((a, b) => a.seq - b.seq);
      for (const ball of orderedBalls) sendBall(client, ball);
      client.replaying = false;
      // Events cannot interleave with the synchronous send loop, but drain any arrivals
      // queued before replay mode was cleared as an additional ordering safeguard.
      const pending = client.pending.splice(0).sort((a, b) => a.seq - b.seq);
      for (const ball of pending) sendBall(client, ball);
      for (const message of client.pendingMessages.splice(0)) sendMessage(client, message);
    } catch {
      client.socket.close(1011, 'Unable to load ball replay');
    }
  }

  function rejectUpgrade(socket, status, message) {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  async function handleUpgrade(request, socket, head) {
    let url;
    try { url = new URL(request.url, 'http://localhost'); }
    catch { rejectUpgrade(socket, 400, 'Bad Request'); return; }
    if (url.pathname !== '/ws') { rejectUpgrade(socket, 404, 'Not Found'); return; }

    const matchId = url.searchParams.get('matchId');
    const sinceText = url.searchParams.get('since') ?? '0';
    const since = /^(0|[1-9]\d*)$/.test(sinceText) ? Number(sinceText) : NaN;
    if (!matchId || !/^[\w-]{1,80}$/.test(matchId) || !Number.isSafeInteger(since) || since < 0) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    try {
      if (!await Match.exists({ _id: matchId })) { rejectUpgrade(socket, 404, 'Not Found'); return; }
      const latest = await Ball.findOne({ matchId }).sort({ seq: -1 }).select('seq').lean();
      if (since > (latest?.seq ?? 0)) { rejectUpgrade(socket, 400, 'Bad Request'); return; }
    } catch {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, connection => {
      const client = { socket: connection, matchId, lastSeq: since, replaying: true, pending: [], pendingMessages: [], alive: true };
      let clients = socketsByMatch.get(matchId);
      if (!clients) socketsByMatch.set(matchId, clients = new Set());
      // Subscribe before starting replay so every ball is either in the query or pending buffer.
      clients.add(client);
      connection.on('pong', () => { client.alive = true; });
      connection.on('error', () => removeClient(client));
      connection.on('close', () => removeClient(client));
      void replay(client);
    });
  }

  server.on('upgrade', handleUpgrade);
  const heartbeat = setInterval(() => {
    for (const clients of socketsByMatch.values()) {
      for (const client of clients) {
        if (!client.alive) {
          client.socket.terminate();
          removeClient(client);
        } else if (client.socket.readyState === WebSocket.OPEN) {
          client.alive = false;
          try { client.socket.ping(); }
          catch { removeClient(client); }
        } else {
          removeClient(client);
        }
      }
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  return {
    broadcast,
    broadcastMessage,
    getClientCount(matchId) { return socketsByMatch.get(matchId)?.size ?? 0; },
    close() {
      clearInterval(heartbeat);
      server.off('upgrade', handleUpgrade);
      for (const clients of socketsByMatch.values()) for (const client of clients) client.socket.close(1001, 'Server shutting down');
      socketsByMatch.clear();
      return new Promise(resolve => webSocketServer.close(() => resolve()));
    }
  };
}
