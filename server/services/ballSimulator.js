import { randomUUID } from 'node:crypto';
import { emptyScoreboard } from './scoreboardService.js';
import { ensureDemoMatch, resumeDemoState, saveNextBall } from './matchService.js';

let activeSimulator;
const DEFAULT_LEASE_MS = 30000;

export async function acquireSimulatorLock(Match, ownerId, { leaseMs = DEFAULT_LEASE_MS, now = Date.now } = {}) {
  const currentTime = now();
  return Match.findOneAndUpdate({
    _id: 'demo',
    $or: [
      { simulatorLockOwner: ownerId },
      { simulatorLockExpiresAt: { $lte: new Date(currentTime) } },
      { simulatorLockExpiresAt: { $exists: false } },
      { simulatorLockExpiresAt: null }
    ]
  }, {
    $set: { simulatorLockOwner: ownerId, simulatorLockExpiresAt: new Date(currentTime + leaseMs) }
  }, { new: true });
}

export async function renewSimulatorLock(Match, ownerId, { leaseMs = DEFAULT_LEASE_MS, now = Date.now } = {}) {
  const currentTime = now();
  const result = await Match.updateOne({
    _id: 'demo', simulatorLockOwner: ownerId, simulatorLockExpiresAt: { $gt: new Date(currentTime) }
  }, { $set: { simulatorLockExpiresAt: new Date(currentTime + leaseMs) } });
  return result.matchedCount > 0;
}

export async function releaseSimulatorLock(Match, ownerId) {
  return Match.updateOne({ _id: 'demo', simulatorLockOwner: ownerId }, {
    $set: { simulatorLockOwner: null, simulatorLockExpiresAt: null }
  });
}

export function createDelivery(random = Math.random) {
  const roll = random();
  if (roll < 0.05) return { runs: 0, extraRuns: 1, wicket: false, deliveryType: 'wide' };
  if (roll < 0.09) return { runs: 0, extraRuns: 1, wicket: false, deliveryType: 'no-ball' };
  if (roll < 0.16) return { runs: 0, extraRuns: 0, wicket: true, deliveryType: 'legal' };
  if (roll < 0.38) return { runs: 0, extraRuns: 0, wicket: false, deliveryType: 'legal' };
  if (roll < 0.62) return { runs: 1, extraRuns: 0, wicket: false, deliveryType: 'legal' };
  if (roll < 0.75) return { runs: 2, extraRuns: 0, wicket: false, deliveryType: 'legal' };
  if (roll < 0.90) return { runs: 4, extraRuns: 0, wicket: false, deliveryType: 'legal' };
  return { runs: 6, extraRuns: 0, wicket: false, deliveryType: 'legal' };
}

export function createBallSimulator({ Match, Ball, onBall = () => {}, intervalMs = 3000, maxOvers = Number(process.env.MATCH_MAX_OVERS) || 20, random = Math.random, ownerId = randomUUID(), leaseMs = DEFAULT_LEASE_MS, now = Date.now }) {
  const simulatorId = {};
  let timer;
  let leaseTimer;
  let retryTimer;
  let running = false;
  let busy = false;
  let renewing = false;
  let activeTick;
  let state = emptyScoreboard();
  let lastSeq = 0;
  const inningsBallLimit = Math.max(1, Math.floor(Number(maxOvers) || 20)) * 6;

  function inningsComplete(score) {
    return score.wickets >= 10 || score.legalBalls >= inningsBallLimit;
  }

  async function finishInnings() {
    if (!running) return;
    running = false;
    clearTimers();
    if (activeSimulator === simulatorId) activeSimulator = undefined;
    await releaseSimulatorLock(Match, ownerId).catch(error => console.error('Simulator lock release failed:', error.message));
  }

  function clearTimers() {
    clearInterval(timer);
    clearInterval(leaseTimer);
    clearTimeout(retryTimer);
    timer = undefined;
    leaseTimer = undefined;
    retryTimer = undefined;
  }

  function loseLease() {
    running = false;
    clearTimers();
    if (activeSimulator === simulatorId) activeSimulator = undefined;
  }

  async function renewLease() {
    if (!running || renewing) return;
    renewing = true;
    try {
      if (!await renewSimulatorLock(Match, ownerId, { leaseMs, now })) loseLease();
    } catch (error) {
      console.error('Simulator lease renewal failed:', error.message);
      loseLease();
    } finally {
      renewing = false;
    }
  }

  async function tick() {
    if (!running || busy) return;
    busy = true;
    try {
      if (inningsComplete(state)) {
        await finishInnings();
        return;
      }
      const delivery = createDelivery(random);
      const legalBefore = state.legalBalls;
      const ball = await saveNextBall({
        Match,
        Ball,
        state,
        simulatorOwner: ownerId,
        delivery: { ...delivery, over: Math.floor(legalBefore / 6) + 1, ball: (legalBefore % 6) + 1 }
      });
      lastSeq = ball.seq;
      // Realtime and AI work starts after persistence but never holds up the next delivery.
      Promise.resolve().then(() => onBall(ball)).catch(error => console.error('Post-delivery processing failed:', error.message));
      if (inningsComplete(state)) await finishInnings();
    } finally {
      busy = false;
    }
  }

  async function start() {
    if (running || (activeSimulator && activeSimulator !== simulatorId)) return false;
    activeSimulator = simulatorId;
    running = true;
    try {
      await ensureDemoMatch(Match);
      const lock = await acquireSimulatorLock(Match, ownerId, { leaseMs, now });
      if (!lock) {
        running = false;
        if (activeSimulator === simulatorId) activeSimulator = undefined;
        // During a rolling deployment the old process may still own the lease briefly.
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          void start().catch(() => console.error('Simulator could not acquire its lease.'));
        }, Math.min(leaseMs / 3, 5000));
        retryTimer.unref?.();
        return false;
      }
      const resumed = await resumeDemoState(Match, Ball, { simulatorOwner: ownerId });
      state = { innings: resumed.innings, runs: resumed.runs, wickets: resumed.wickets, legalBalls: resumed.legalBalls, overs: resumed.overs, runRate: resumed.runRate, lastSeq: resumed.lastSeq };
      lastSeq = resumed.lastSeq;
      if (inningsComplete(state)) {
        running = false;
        if (activeSimulator === simulatorId) activeSimulator = undefined;
        await releaseSimulatorLock(Match, ownerId);
        return false;
      }
      leaseTimer = setInterval(() => { void renewLease(); }, Math.max(1, Math.floor(leaseMs / 3)));
      leaseTimer.unref?.();
      // One guarded timer and a database lease prevent overlapping simulator owners.
      timer = setInterval(() => {
        if (!activeTick) activeTick = tick().catch(error => console.error('Ball simulation failed:', error)).finally(() => { activeTick = undefined; });
      }, Math.min(intervalMs, 3000));
      return true;
    } catch (error) {
      clearTimers();
      await releaseSimulatorLock(Match, ownerId).catch(() => {});
      running = false;
      if (activeSimulator === simulatorId) activeSimulator = undefined;
      throw error;
    }
  }

  async function stop() {
    clearTimers();
    running = false;
    await activeTick?.catch(() => {});
    if (activeSimulator === simulatorId) activeSimulator = undefined;
    await releaseSimulatorLock(Match, ownerId).catch(error => console.error('Simulator lock release failed:', error.message));
  }

  return { start, stop, getState: () => ({ ...state, lastSeq, running }) };
}
