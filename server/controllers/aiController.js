
import { AskMatchError } from '../services/askMatchService.js';

export function createAiController({ askMatchService }) {
  return {
    async ask(req, res, next) {
      try {
        const answer = await askMatchService.ask(
          req.params.id,
          req.body?.question
        );

        return res.json({ answer });
      } catch (error) {
        if (error instanceof AskMatchError) {
          return res.status(error.statusCode).json({
            error: error.message
          });
        }

        return next(error);
      }
    }
  };
}
