import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import Prediction from '../models/Prediction.js';
import { createPredictionController } from '../controllers/predictionController.js';
import matchRoutes from '../routes/matchRoutes.js';
import { getLeaderboard, processCompletedOver, reconcileCompletedOvers, scoreBucket, submitPrediction } from '../services/predictionService.js';

function fakeStore({ balls = [], users = [] } = {}) {
  const storedBalls = [...balls];
  const predictions = [];
  const Match = { exists: async ({ _id }) => _id === 'demo' ? { _id } : null };
  const Ball = {
    exists: async filter => storedBalls.some(ball => matches(ball, filter)),
    find: filter => ({ sort: () => ({ lean: async () => storedBalls.filter(ball => matches(ball, filter)).sort((a, b) => a.seq - b.seq) }) })
  };
  const Prediction = {
    create: async fields => {
      if (predictions.some(item => String(item.userId) === String(fields.userId) && item.matchId === fields.matchId && item.innings === fields.innings && item.over === fields.over)) {
        const error = new Error('duplicate'); error.code = 11000; throw error;
      }
      const prediction = { _id: `p${predictions.length + 1}`, points: 0, status: 'pending', ...fields };
      predictions.push(prediction);
      return prediction;
    },
    deleteOne: async ({ _id }) => { const index = predictions.findIndex(item => item._id === _id); if (index >= 0) predictions.splice(index, 1); },
    updateMany: async (filter, update) => {
      for (const prediction of predictions) if (matches(prediction, filter)) Object.assign(prediction, update.$set);
      return { modifiedCount: 1 };
    },
    find: filter => ({
      populate: () => ({ lean: async () => predictions.filter(item => matches(item, filter)).map(item => ({ ...item, userId: users.find(user => String(user._id) === String(item.userId)) ?? { _id: item.userId, name: `Fan ${item.userId}` } })) }),
      lean: async () => predictions.filter(item => matches(item, filter)).map(item => ({ ...item }))
    }),
    updateOne: async (filter, update) => {
      const prediction = predictions.find(item => matches(item, filter));
      if (!prediction) return { modifiedCount: 0 };
      Object.assign(prediction, update.$set);
      return { modifiedCount: 1 };
    }
  };
  return { Match, Ball, Prediction, predictions, storedBalls };
}

function matches(item, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === 'status' && value?.$in) return value.$in.includes(item.status);
    if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(item[key]);
    return String(item[key]) === String(value);
  });
}

function legalBalls(innings, over, startSeq, count, runs = 0, extraRuns = 0) {
  return Array.from({ length: count }, (_, index) => ({
    matchId: 'demo', innings, over, seq: startSeq + index, runs: index === count - 1 ? runs : 0,
    extraRuns: index === count - 1 ? extraRuns : 0, deliveryType: 'legal'
  }));
}

test('prediction model validates fields and defines one prediction per user and over', async () => {
  const model = new Prediction({ userId: 'not-an-object-id', matchId: 'demo', innings: 0, over: 0, bucket: 'bad', status: 'other' });
  const error = await model.validate().then(() => null, validationError => validationError);
  assert.ok(error);
  assert.ok(error.errors.innings);
  assert.ok(error.errors.over);
  assert.ok(error.errors.bucket);
  assert.ok(error.errors.status);
  assert.ok(Prediction.schema.indexes().some(([keys, options]) => keys.userId && keys.matchId && keys.innings && keys.over && options.unique));
});

test('valid prediction submission is accepted before an over starts', async () => {
  const db = fakeStore();
  const prediction = await submitPrediction({ ...db, userId: 'fan-1', matchId: 'demo', innings: 1, over: 5, bucket: '6-10' });
  assert.equal(prediction.status, 'pending');
  assert.equal(prediction.bucket, '6-10');
});

test('invalid bucket, innings and over are rejected', async () => {
  const db = fakeStore();
  await assert.rejects(submitPrediction({ ...db, userId: 'u1', matchId: 'demo', innings: 1, over: 1, bucket: '7-9' }), { statusCode: 400 });
  await assert.rejects(submitPrediction({ ...db, userId: 'u1', matchId: 'demo', innings: 0, over: 1, bucket: '0-5' }), { statusCode: 400 });
  await assert.rejects(submitPrediction({ ...db, userId: 'u1', matchId: 'demo', innings: 1, over: 0, bucket: '0-5' }), { statusCode: 400 });
});

test('duplicate prediction is rejected by the unique user and over rule', async () => {
  const db = fakeStore();
  const request = { ...db, userId: 'fan-1', matchId: 'demo', innings: 1, over: 2, bucket: '0-5' };
  await submitPrediction(request);
  await assert.rejects(submitPrediction(request), { statusCode: 409 });
});

test('an over locks on any stored delivery, including a wide or no-ball', async () => {
  for (const deliveryType of ['wide', 'no-ball']) {
    const db = fakeStore({ balls: [{ matchId: 'demo', innings: 1, over: 3, seq: 1, deliveryType }] });
    await assert.rejects(submitPrediction({ ...db, userId: 'fan-1', matchId: 'demo', innings: 1, over: 3, bucket: '11+' }), { statusCode: 409 });
  }
});

test('first delivery locks a pending prediction and the previous over remains available before start', async () => {
  const db = fakeStore();
  await submitPrediction({ ...db, userId: 'fan-1', matchId: 'demo', innings: 1, over: 2, bucket: '0-5' });
  db.storedBalls.push({ matchId: 'demo', innings: 1, over: 2, seq: 1, runs: 0, extraRuns: 1, deliveryType: 'wide' });
  const result = await processCompletedOver({ Prediction: db.Prediction, Ball: db.Ball, matchId: 'demo', innings: 1, over: 2 });
  assert.equal(result.completed, false);
  assert.equal(db.predictions[0].status, 'locked');
});

test('bucket scoring awards correct, adjacent and non-adjacent points', () => {
  assert.equal(scoreBucket('0-5', 4), 10);
  assert.equal(scoreBucket('6-10', 4), 3);
  assert.equal(scoreBucket('11+', 4), 0);
  assert.equal(scoreBucket('0-5', 8), 3);
  assert.equal(scoreBucket('6-10', 8), 10);
  assert.equal(scoreBucket('11+', 8), 3);
});

test('over completion counts legal balls, includes extras, and scores each prediction once', async () => {
  const db = fakeStore();
  await submitPrediction({ ...db, userId: 'u1', matchId: 'demo', innings: 1, over: 1, bucket: '0-5' });
  await submitPrediction({ ...db, userId: 'u2', matchId: 'demo', innings: 1, over: 1, bucket: '6-10' });
  db.storedBalls.push(
    ...legalBalls(1, 1, 1, 5),
    { matchId: 'demo', innings: 1, over: 1, seq: 6, runs: 0, extraRuns: 1, deliveryType: 'wide' },
    { matchId: 'demo', innings: 1, over: 1, seq: 7, runs: 0, extraRuns: 1, deliveryType: 'no-ball' }
  );
  const incomplete = await processCompletedOver({ Prediction: db.Prediction, Ball: db.Ball, matchId: 'demo', innings: 1, over: 1 });
  assert.equal(incomplete.completed, false);
  db.storedBalls.push(...legalBalls(1, 1, 8, 1, 4));
  const scored = await processCompletedOver({ Prediction: db.Prediction, Ball: db.Ball, matchId: 'demo', innings: 1, over: 1 });
  assert.equal(scored.completed, true);
  assert.equal(scored.totalRuns, 6);
  assert.equal(scored.scoredCount, 2);
  assert.deepEqual(db.predictions.map(prediction => prediction.points), [3, 10]);
  const duplicate = await processCompletedOver({ Prediction: db.Prediction, Ball: db.Ball, matchId: 'demo', innings: 1, over: 1 });
  assert.equal(duplicate.scoredCount, 0);
});

test('innings are scored independently', async () => {
  const db = fakeStore();
  await submitPrediction({ ...db, userId: 'u1', matchId: 'demo', innings: 1, over: 1, bucket: '0-5' });
  await submitPrediction({ ...db, userId: 'u2', matchId: 'demo', innings: 2, over: 1, bucket: '0-5' });
  db.storedBalls.push(...legalBalls(1, 1, 1, 6, 2), ...legalBalls(2, 1, 7, 5, 5));
  const result = await processCompletedOver({ Prediction: db.Prediction, Ball: db.Ball, matchId: 'demo', innings: 2, over: 1 });
  assert.equal(result.completed, false);
  assert.equal(db.predictions[0].status, 'pending');
  assert.equal(db.predictions[1].status, 'locked');
});

test('startup reconciliation scores a completed over left pending by a restart', async () => {
  const db = fakeStore();
  await submitPrediction({ ...db, userId: 'u1', matchId: 'demo', innings: 1, over: 4, bucket: '0-5' });
  db.storedBalls.push(...legalBalls(1, 4, 1, 6, 4));
  const result = await reconcileCompletedOvers({ Prediction: db.Prediction, Ball: db.Ball, matchId: 'demo' });
  assert.equal(result.scoredCount, 1);
  assert.equal(db.predictions[0].status, 'scored');
  assert.equal(db.predictions[0].points, 10);
});

test('leaderboard sorts points, correct predictions and stable names, and is empty initially', async () => {
  const users = [{ _id: 'u1', name: 'Zed' }, { _id: 'u2', name: 'Amy' }, { _id: 'u3', name: 'Bea' }];
  const db = fakeStore({ users });
  assert.deepEqual(await getLeaderboard(db.Prediction, 'demo'), []);
  db.predictions.push(
    { userId: 'u1', matchId: 'demo', status: 'scored', points: 10 },
    { userId: 'u1', matchId: 'demo', status: 'scored', points: 3 },
    { userId: 'u2', matchId: 'demo', status: 'scored', points: 10 },
    { userId: 'u3', matchId: 'demo', status: 'scored', points: 10 }
  );
  const leaderboard = await getLeaderboard(db.Prediction, 'demo');
  assert.deepEqual(leaderboard.map(entry => entry.name), ['Zed', 'Amy', 'Bea']);
  assert.deepEqual(leaderboard.map(entry => entry.rank), [1, 2, 3]);
  assert.equal(leaderboard[0].totalPoints, 13);
  assert.equal(leaderboard[0].correctPredictions, 1);
  assert.equal(leaderboard[0].totalPredictions, 2);
});

test('prediction endpoint rejects missing authentication', async t => {
  const db = fakeStore();
  const controller = createPredictionController({ ...db, webSocketHub: { broadcastMessage() {} } });
  const app = express();
  app.use(express.json());
  app.use('/api/matches', matchRoutes({ ...db, isDatabaseReady: () => true, predictionController: controller, jwtSecret: 'test-secret' }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/matches/demo/predictions`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' })
  });
  assert.equal(response.status, 401);
});

test('match endpoints provide backend run rate, overs and live status', async t => {
  const Match = {
    find: () => ({ sort: () => ({ lean: async () => [{ _id: 'demo', homeTeam: 'A', awayTeam: 'B', innings: 1, runs: 15, wickets: 1, legalBalls: 8 }] }) }),
    findById: () => ({ lean: async () => ({ _id: 'demo', homeTeam: 'A', awayTeam: 'B', innings: 1, runs: 15, wickets: 1, legalBalls: 8 }) })
  };
  const app = express();
  app.use('/api/matches', matchRoutes({ Match, Ball: {}, isDatabaseReady: () => true }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/matches`;
  const detailResponse = await fetch(`${base}/demo`);
  const { match } = await detailResponse.json();
  assert.equal(match.overs, '1.2');
  assert.equal(match.runRate, 11.25);
  assert.equal(match.status, 'live');
  const listResponse = await fetch(base);
  const { matches } = await listResponse.json();
  assert.equal(matches[0].runRate, 11.25);
});

test('submission handles a delivery starting between its checks', async () => {
  const db = fakeStore();
  const originalCreate = db.Prediction.create;
  db.Prediction.create = async fields => {
    db.storedBalls.push({ matchId: 'demo', innings: fields.innings, over: fields.over, seq: 1 });
    return originalCreate(fields);
  };
  await assert.rejects(submitPrediction({ ...db, userId: 'u1', matchId: 'demo', innings: 1, over: 1, bucket: '0-5' }), { statusCode: 409 });
  assert.equal(db.predictions.length, 0);
});
