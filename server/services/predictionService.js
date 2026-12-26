const BUCKETS = ['0-5', '6-10', '11+'];

export class PredictionError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function scoreBucket(predicted, actualRuns) {
  const predictedIndex = BUCKETS.indexOf(predicted);
  const actualIndex = actualRuns <= 5 ? 0 : actualRuns <= 10 ? 1 : 2;
  if (predictedIndex < 0) throw new PredictionError('Invalid prediction bucket.', 400);
  const distance = Math.abs(predictedIndex - actualIndex);
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

function validPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export async function submitPrediction({ Prediction, Ball, Match, userId, matchId, innings, over, bucket }) {
  if (!validPositiveInteger(innings) || !validPositiveInteger(over)) {
    throw new PredictionError('innings and over must be positive integers.', 400);
  }
  if (!BUCKETS.includes(bucket)) throw new PredictionError('bucket must be 0-5, 6-10, or 11+.', 400);
  if (Match && !await Match.exists({ _id: matchId })) throw new PredictionError('Match not found.', 404);
  const deliveryFilter = { matchId, innings, over };
  if (await Ball.exists(deliveryFilter)) throw new PredictionError('Predictions are locked because this over has started.', 409);

  try {
    const prediction = await Prediction.create({ userId, matchId, innings, over, bucket });
    // Recheck after insert to close the race with the first delivery of this over.
    if (await Ball.exists(deliveryFilter)) {
      await Prediction.deleteOne({ _id: prediction._id });
      throw new PredictionError('Predictions are locked because this over has started.', 409);
    }
    return prediction;
  } catch (error) {
    if (error instanceof PredictionError) throw error;
    if (error?.code === 11000) throw new PredictionError('A prediction for this over already exists.', 409);
    throw error;
  }
}

export async function processCompletedOver({ Prediction, Ball, matchId, innings, over }) {
  const overFilter = { matchId, innings, over };
  // The first stored delivery locks predictions, including an extra delivery.
  await Prediction.updateMany({ ...overFilter, status: 'pending' }, { $set: { status: 'locked' } });
  const balls = await Ball.find(overFilter).sort({ seq: 1 }).lean();
  const legalBalls = balls.filter(ball => ball.deliveryType === 'legal').length;
  if (legalBalls < 6) return { completed: false, scoredCount: 0, totalRuns: null };

  const totalRuns = balls.reduce((total, ball) => total + ball.runs + ball.extraRuns, 0);
  const predictions = await Prediction.find({ ...overFilter, status: { $in: ['pending', 'locked'] } }).lean();
  let scoredCount = 0;
  for (const prediction of predictions) {
    const result = await Prediction.updateOne(
      { _id: prediction._id, status: { $in: ['pending', 'locked'] } },
      { $set: { status: 'scored', points: scoreBucket(prediction.bucket, totalRuns), scoredAt: new Date() } }
    );
    scoredCount += result.modifiedCount ?? result.nModified ?? 0;
  }
  return { completed: true, scoredCount, totalRuns };
}

export async function reconcileCompletedOvers({ Prediction, Ball, matchId }) {
  // Only revisit overs with unfinished predictions rather than scanning the entire demo history.
  const predictions = await Prediction.find({ matchId, status: { $in: ['pending', 'locked'] } }).lean();
  const overs = new Map(predictions.map(prediction => [`${prediction.innings}:${prediction.over}`, { innings: prediction.innings, over: prediction.over }]));
  let scoredCount = 0;
  for (const over of overs.values()) {
    const result = await processCompletedOver({ Prediction, Ball, matchId, innings: over.innings, over: over.over });
    scoredCount += result.scoredCount;
  }
  return { scoredCount };
}

export async function getLeaderboard(Prediction, matchId) {
  const predictions = await Prediction.find({ matchId }).populate({ path: 'userId', select: 'name' }).lean();
  const totals = new Map();
  for (const prediction of predictions) {
    const user = prediction.userId;
    if (!user) continue;
    const userId = String(user._id ?? user.id);
    let entry = totals.get(userId);
    if (!entry) {
      entry = { userId, name: user.name, totalPoints: 0, correctPredictions: 0, totalPredictions: 0 };
      totals.set(userId, entry);
    }
    entry.totalPredictions += 1;
    if (prediction.status === 'scored') {
      entry.totalPoints += prediction.points;
      if (prediction.points === 10) entry.correctPredictions += 1;
    }
  }
  return [...totals.values()]
    .sort((a, b) => b.totalPoints - a.totalPoints || b.correctPredictions - a.correctPredictions || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}
