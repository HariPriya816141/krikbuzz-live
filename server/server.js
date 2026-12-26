import 'dotenv/config';
import http from 'node:http';
import mongoose from 'mongoose';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import cors from 'cors';
import { connectDatabase } from './config/database.js';
import { createAuthController } from './controllers/authController.js';
import authRoutes from './routes/authRoutes.js';
import Match from './models/Match.js';
import Ball from './models/Ball.js';
import { createBallSimulator } from './services/ballSimulator.js';
import matchRoutes from './routes/matchRoutes.js';
import { createWebSocketHub } from './services/websocketService.js';
import Prediction from './models/Prediction.js';
import { createPredictionController } from './controllers/predictionController.js';
import ChatMessage from './models/ChatMessage.js';
import { createChatController } from './controllers/chatController.js';
import chatRoutes from './routes/chatRoutes.js';
import { createModerationService } from './services/moderationService.js';
import { createChatRateLimiter } from './services/rateLimitService.js';
import { createCommentaryService } from './services/commentaryService.js';
import { createAskMatchService } from './services/askMatchService.js';
import { createAiController } from './controllers/aiController.js';
import aiRoutes from './routes/aiRoutes.js';
import { createHealthRoutes } from './routes/healthRoutes.js';
import { createGracefulShutdown } from './services/gracefulShutdown.js';

const app = express();
const server = http.createServer(app);
const webSocketHub = createWebSocketHub(server, { Match, Ball });
const port = Number(process.env.PORT) || 4000;
const jwtSecret = process.env.JWT_SECRET;
let databaseReady = false;
let ballSimulator;
let startupStage = 'configuration';
const isDatabaseReady = () => databaseReady && mongoose.connection.readyState === 1;

app.disable('x-powered-by');
const allowedClientOrigins = (process.env.CLIENT_URL ?? 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',').map(value => value.trim()).filter(Boolean);
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedClientOrigins.includes(origin)) }));
app.use(express.json({ limit: '20kb' }));
app.use(createHealthRoutes({ isDatabaseConnected: isDatabaseReady }));
const predictionController = createPredictionController({ Prediction, Ball, Match, webSocketHub });
app.use('/api/matches', matchRoutes({ Ball, Match, isDatabaseReady, predictionController, jwtSecret }));
const chatController = createChatController({
  ChatMessage, Match, moderation: createModerationService(), rateLimiter: createChatRateLimiter(), webSocketHub
});
app.use('/api/matches', chatRoutes({ controller: chatController, ChatMessage, isDatabaseReady, jwtSecret }));
const commentaryService = createCommentaryService({
  Ball,
  onUpdate: update => webSocketHub.broadcastMessage(update.matchId, { type: 'commentary_update', seq: update.seq, commentary: update.commentary })
});
const aiController = createAiController({ askMatchService: createAskMatchService({ Match, Ball }) });
app.use('/api/matches', aiRoutes({ controller: aiController, isDatabaseReady }));
if (jwtSecret) {
  const router = authRoutes(createAuthController({ jwtSecret }));
  app.use('/api/auth', (req, res, next) => isDatabaseReady()
    ? router(req, res, next)
    : res.status(503).json({ error: 'Database is not configured or connected.' }));
} else app.use('/api/auth', (_req, res) => res.status(503).json({ error: 'Authentication is not configured.' }));
app.use((error, _req, res, _next) => {
  const status = error?.status === 413 || error?.type === 'entity.too.large' ? 413
    : error?.status === 400 || error?.type === 'entity.parse.failed' ? 400 : 500;
  if (status === 500) console.error(error);
  res.status(status).json({ error: status === 413 ? 'Request body is too large.' : status === 400 ? 'Request body is invalid.' : 'An unexpected server error occurred.' });
});

const shutdown = createGracefulShutdown({
  server,
  stopSimulator: () => ballSimulator?.stop(),
  closeWebSockets: () => webSocketHub.close(),
  disconnectDatabase: () => mongoose.disconnect()
});

async function start() {
  if (process.env.MONGODB_URI) {
    startupStage = 'mongodb_connect';
    try {
      await connectDatabase(process.env.MONGODB_URI);
      databaseReady = true;
    } catch (error) {
      if (process.env.NODE_ENV === 'production') throw error;
      logStartupFailure(error);
    }
    if (databaseReady) {
      startupStage = 'commentary_recovery';
      void commentaryService.recoverPending('demo').catch(() => console.error('Commentary recovery failed.'));
      ballSimulator = createBallSimulator({ Match, Ball, onBall: async ball => {
        webSocketHub.broadcast(ball);
        void commentaryService.processBall(ball).catch(() => console.error('Commentary processing failed.'));
        try { await predictionController.ballPersisted(ball); }
        catch { console.error('Prediction scoring failed.'); }
      } });
      startupStage = 'prediction_reconciliation';
      await predictionController.reconcile('demo');
      // If another instance temporarily holds the lease during a rolling deploy,
      // the simulator retries acquisition while this process serves HTTP traffic.
      startupStage = 'simulator_start';
      await ballSimulator.start();
    }
  } else if (process.env.NODE_ENV === 'production') {
    throw new Error('MONGODB_URI is required in production.');
  } else {
    console.warn('MONGODB_URI is missing; database-backed routes are unavailable.');
  }
  startupStage = 'http_listen';
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, '0.0.0.0', () => {
      server.off('error', rejectListen);
      console.log(`Krikbuzz API listening on port ${port}`);
      resolveListen();
    });
  });
}

function logStartupFailure(error) {
  const safeCode = value => typeof value === 'string' && /^[A-Z0-9_.-]{1,64}$/i.test(value) ? value : undefined;
  console.error(`[Startup] ${JSON.stringify({
    stage: startupStage,
    errorClass: safeCode(error?.name) || 'Error',
    ...(safeCode(error?.code) ? { errorCode: safeCode(error.code) } : {}),
    ...(safeCode(error?.cause?.code) ? { causeCode: safeCode(error.cause.code) } : {})
  })}`);
}

async function handleSignal() {
  try { await shutdown(); }
  catch { console.error('Graceful shutdown failed.'); process.exitCode = 1; }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.once('SIGINT', () => { void handleSignal(); });
  process.once('SIGTERM', () => { void handleSignal(); });
  start().catch(async error => {
    logStartupFailure(error);
    try { await shutdown(); } catch { /* Startup already failed; process exits with a failure code. */ }
    process.exitCode = 1;
  });
}

export { app, server, ballSimulator, webSocketHub, shutdown };
