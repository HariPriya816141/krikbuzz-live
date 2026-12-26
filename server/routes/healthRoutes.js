import { Router } from 'express';

export function createHealthRoutes({ isDatabaseConnected }) {
  const router = Router();
  router.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  router.get('/api/ready', (_req, res) => {
    if (!isDatabaseConnected()) return res.status(503).json({ status: 'not_ready', database: 'unavailable' });
    return res.json({ status: 'ready', database: 'connected' });
  });
  return router;
}
