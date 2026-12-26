import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';

export default function chatRoutes({ controller, ChatMessage, isDatabaseReady, jwtSecret }) {
  const router = Router();
  router.get('/:id/chat', async (req, res, next) => {
    if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
    try {
      const messages = await ChatMessage.find({ matchId: req.params.id })
        .sort({ timestamp: -1 }).limit(50).populate({ path: 'userId', select: 'name' }).lean();
      return res.json({ messages: messages.reverse().map(message => ({
        user: message.userId?.name ?? 'Fan', text: message.text, timestamp: message.timestamp
      })) });
    } catch (error) { return next(error); }
  });
  router.post('/:id/chat', (req, res, next) => {
    if (!isDatabaseReady()) return res.status(503).json({ error: 'Database is not configured or connected.' });
    return next();
  }, requireAuth(jwtSecret), requireRole('fan'), controller.send);
  return router;
}
