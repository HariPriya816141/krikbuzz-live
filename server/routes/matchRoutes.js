import { Router } from 'express';
import { getBallsSince } from '../services/websocketService.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';

export default function matchRoutes({ Ball, Match, isDatabaseReady, predictionController, jwtSecret }) {
  const router = Router();
  // Keep display calculations on the server beside the stored scoreboard totals.
  const presentMatch = match => ({
    ...match,
    status: 'live',
    overs: `${Math.floor((match.legalBalls ?? 0) / 6)}.${(match.legalBalls ?? 0) % 6}`,
    runRate: match.legalBalls ? ((match.runs ?? 0) * 6) / match.legalBalls : 0
  });
  router.get('/', async (_req, res, next) => {
    if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
    try {
      const matches = await Match.find().sort({ _id: 1 }).lean();
      return res.json({ matches: matches.map(presentMatch) });
    } catch (error) { return next(error); }
  });
  router.get('/:id', async (req, res, next) => {
    if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
    try {
      const match = await Match.findById(req.params.id).lean();
      if (!match) return res.status(404).json({ error: 'Match not found.' });
      return res.json({ match: presentMatch(match) });
    } catch (error) { return next(error); }
  });
  router.get('/:id/balls', async (req, res, next) => {
    const sinceText = req.query.since ?? '0';
    const since = /^(0|[1-9]\d*)$/.test(String(sinceText)) ? Number(sinceText) : NaN;
    if (!Number.isSafeInteger(since) || since < 0) return res.status(400).json({ error: 'since must be a non-negative integer.' });
    if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
    try {
      const balls = await getBallsSince(Ball, req.params.id, since);
      return res.json({ balls });
    } catch (error) { return next(error); }
  });
  if (predictionController) {
    router.get('/:id/predictions', (req, res, next) => {
      if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
      return next();
    }, requireAuth(jwtSecret), requireRole('fan'), predictionController.current);
    router.post('/:id/predictions', (req, res, next) => {
      if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
      return next();
    }, requireAuth(jwtSecret), requireRole('fan'), predictionController.submit);
    router.get('/:id/leaderboard', (req, res, next) => {
      if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
      return predictionController.leaderboard(req, res, next);
    });
  }
  return router;
}
