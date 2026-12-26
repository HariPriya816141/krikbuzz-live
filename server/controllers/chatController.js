import { ChatError, sendChatMessage } from '../services/chatService.js';
import { ModerationUnavailable } from '../services/moderationService.js';

export function createChatController({ ChatMessage, Match, moderation, rateLimiter, webSocketHub }) {
  return {
    async send(req, res, next) {
      try {
        const message = await sendChatMessage({
          ChatMessage, Match, moderation, rateLimiter,
          userId: req.user.id, matchId: req.params.id, text: req.body?.text
        });
        const published = {
          user: req.user.name,
          text: message.text,
          timestamp: message.timestamp.toISOString()
        };
        webSocketHub.broadcastMessage(req.params.id, { type: 'chat_message', message: published });
        return res.status(201).json({ message: published });
      } catch (error) {
        if (error instanceof ChatError || error instanceof ModerationUnavailable) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return next(error);
      }
    }
  };
}
