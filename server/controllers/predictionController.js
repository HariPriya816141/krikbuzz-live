import { getLeaderboard, PredictionError, processCompletedOver, reconcileCompletedOvers, submitPrediction } from '../services/predictionService.js';

export function createPredictionController({ Prediction, Ball, Match, webSocketHub }) {
  return {
    async submit(req, res, next) {
      try {
        const prediction = await submitPrediction({
          Prediction, Ball, Match, userId: req.user.id, matchId: req.params.id,
          innings: req.body?.innings, over: req.body?.over, bucket: req.body?.bucket
        });
        return res.status(201).json({ prediction: {
          id: prediction.id, matchId: prediction.matchId, innings: prediction.innings,
          over: prediction.over, bucket: prediction.bucket, status: prediction.status
        } });
      } catch (error) {
        if (error instanceof PredictionError) return res.status(error.statusCode).json({ error: error.message });
        return next(error);
      }
    },
    async leaderboard(req, res, next) {
      try { return res.json({ leaderboard: await getLeaderboard(Prediction, req.params.id) }); }
      catch (error) { return next(error); }
    },
    async current(req, res, next) {
      const innings = Number(req.query.innings);
      const over = Number(req.query.over);
      if (!Number.isSafeInteger(innings) || innings < 1 || !Number.isSafeInteger(over) || over < 1) {
        return res.status(400).json({ error: 'innings and over query values must be positive integers.' });
      }
      try {
        const prediction = await Prediction.findOne({ userId: req.user.id, matchId: req.params.id, innings, over }).lean();
        return res.json({ prediction: prediction ? {
          id: String(prediction._id), innings: prediction.innings, over: prediction.over,
          bucket: prediction.bucket, status: prediction.status, points: prediction.points
        } : null });
      } catch (error) { return next(error); }
    },
    async ballPersisted(ball) {
      const result = await processCompletedOver({ Prediction, Ball, matchId: ball.matchId, innings: ball.innings, over: ball.over });
      if (result.scoredCount > 0) {
        const leaderboard = await getLeaderboard(Prediction, ball.matchId);
        webSocketHub.broadcastMessage(ball.matchId, { type: 'leaderboard_update', leaderboard });
      }
      return result;
    },
    async reconcile(matchId) {
      const result = await reconcileCompletedOvers({ Prediction, Ball, matchId });
      if (result.scoredCount > 0) {
        const leaderboard = await getLeaderboard(Prediction, matchId);
        webSocketHub.broadcastMessage(matchId, { type: 'leaderboard_update', leaderboard });
      }
      return result;
    }
  };
}
