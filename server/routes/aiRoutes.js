import { Router } from 'express';

export default function aiRoutes({ controller, isDatabaseReady }) {
  const router = Router();
  router.post('/:id/ask', (req, res, next) => {
    if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
    return next();
  }, controller.ask);
  return router;
}
