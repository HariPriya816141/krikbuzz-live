import { addBall, calculateScoreboard } from './scoreboardService.js';

export async function ensureDemoMatch(Match) {
  return Match.findOneAndUpdate(
    { _id: 'demo' },
    { $setOnInsert: { homeTeam: 'Harbour Hawks', awayTeam: 'Valley Kings', innings: 1, runs: 0, wickets: 0, legalBalls: 0, lastSeq: 0 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

export async function resumeDemoState(Match, Ball, { simulatorOwner } = {}) {
  await ensureDemoMatch(Match);
  const [match, balls, latest] = await Promise.all([
    Match.findById('demo'),
    Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean(),
    Ball.findOne({ matchId: 'demo' }).sort({ seq: -1 }).select('seq innings').lean()
  ]);
  const innings = latest?.innings ?? match.innings ?? 1;
  const scoreboard = calculateScoreboard(balls, innings);
  const lastSeq = latest?.seq ?? 0;
  const filter = simulatorOwner
    ? { _id: 'demo', simulatorLockOwner: simulatorOwner, simulatorLockExpiresAt: { $gt: new Date() } }
    : { _id: 'demo' };
  const result = await Match.updateOne(filter, { $set: { ...scoreboard, lastSeq } });
  if (simulatorOwner && result.matchedCount === 0) throw new Error('Simulator lease was lost while resuming match state.');
  return { ...scoreboard, lastSeq };
}

export async function saveNextBall({ Match, Ball, state, delivery, simulatorOwner }) {
  if (!simulatorOwner) throw new Error('A simulator lease is required to save a delivery.');
  const now = new Date();
  // Reserve the sequence atomically while the caller still owns a live lease.
  const reservedMatch = await Match.findOneAndUpdate(
    { _id: 'demo', simulatorLockOwner: simulatorOwner, simulatorLockExpiresAt: { $gt: now } },
    { $inc: { lastSeq: 1 } },
    { new: true }
  );
  if (!reservedMatch) throw new Error('Simulator lease was lost before saving a delivery.');
  const seq = reservedMatch.lastSeq;
  let ball;
  try {
    ball = await Ball.create({ ...delivery, matchId: 'demo', seq, innings: state.innings });
  } catch (error) {
    // The simulator is single-flight, so it can safely return an unpersisted reservation.
    await Match.updateOne(
      { _id: 'demo', simulatorLockOwner: simulatorOwner, lastSeq: seq },
      { $set: { lastSeq: seq - 1 } }
    ).catch(() => {});
    throw error;
  }
  Object.assign(state, addBall(state, ball));
  state.lastSeq = seq;
  try {
    await Match.updateOne(
      { _id: 'demo', simulatorLockOwner: simulatorOwner },
      { $set: { innings: state.innings, runs: state.runs, wickets: state.wickets, legalBalls: state.legalBalls } }
    );
  } catch (error) {
    // The ball is already safely stored; startup rebuilds this scoreboard snapshot from balls.
    console.error('Could not update the demo scoreboard snapshot:', error.message);
  }
  return ball;
}
