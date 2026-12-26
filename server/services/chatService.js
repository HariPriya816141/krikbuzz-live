export class ChatError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

export async function sendChatMessage({ ChatMessage, Match, moderation, rateLimiter, userId, matchId, text }) {
  if (typeof text !== 'string' || !text.trim()) throw new ChatError('Message text is required.', 400);
  const cleanText = text.trim();
  if (cleanText.length > 500) throw new ChatError('Message must be 500 characters or fewer.', 400);
  if (!await Match.exists({ _id: matchId })) throw new ChatError('Match not found.', 404);
  if (!rateLimiter.consume(userId)) throw new ChatError('You are sending messages too quickly. Try again shortly.', 429);

  const decision = await moderation.moderate(cleanText);
  if (!decision.allowed) throw new ChatError('This message cannot be published because it violates chat guidelines.', 422);
  return ChatMessage.create({ userId, matchId, text: cleanText, moderationStatus: 'approved' });
}
