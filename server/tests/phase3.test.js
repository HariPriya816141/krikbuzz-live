import test from "node:test";
import assert from "node:assert/strict";
import Ball from "../models/Ball.js";
import {
  addBall,
  calculateScoreboard,
  emptyScoreboard,
} from "../services/scoreboardService.js";
import {
  acquireSimulatorLock,
  createBallSimulator,
  createDelivery,
  releaseSimulatorLock,
  renewSimulatorLock,
} from "../services/ballSimulator.js";
import { resumeDemoState, saveNextBall } from "../services/matchService.js";

function fakeDatabase(seed = []) {
  const records = [...seed];
  const match = {
    _id: "demo",
    innings: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    lastSeq: seed.at(-1)?.seq ?? 0,
  };
  const Match = {
    findOneAndUpdate: async (filter, update) => {
      if (update.$setOnInsert) return { ...match };
      if (update.$set?.simulatorLockOwner) {
        const expiry = match.simulatorLockExpiresAt?.getTime();
        const eligible =
          match.simulatorLockOwner === filter.$or[0].simulatorLockOwner ||
          !expiry ||
          expiry <= filter.$or[1].simulatorLockExpiresAt.$lte.getTime();
        if (!eligible) return null;
        Object.assign(match, update.$set);
        return { ...match };
      }
      const expiry = match.simulatorLockExpiresAt?.getTime();
      if (
        match.simulatorLockOwner !== filter.simulatorLockOwner ||
        !expiry ||
        expiry <= filter.simulatorLockExpiresAt.$gt.getTime()
      )
        return null;
      match.lastSeq += update.$inc.lastSeq;
      return { ...match };
    },
    findById: async () => ({ ...match }),
    updateOne: async (filter, update) => {
      if (
        filter.simulatorLockOwner &&
        match.simulatorLockOwner !== filter.simulatorLockOwner
      )
        return { matchedCount: 0 };
      if (filter.lastSeq !== undefined && match.lastSeq !== filter.lastSeq)
        return { matchedCount: 0 };
      if (
        filter.simulatorLockExpiresAt?.$gt &&
        (!match.simulatorLockExpiresAt ||
          match.simulatorLockExpiresAt <= filter.simulatorLockExpiresAt.$gt)
      )
        return { matchedCount: 0 };
      Object.assign(match, update.$set);
      return { matchedCount: 1 };
    },
  };
  const Ball = {
    create: async (ball) => {
      if (
        records.some(
          (item) => item.matchId === ball.matchId && item.seq === ball.seq,
        )
      )
        throw new Error("duplicate sequence");
      const document = { timestamp: new Date(), ...ball };
      records.push(document);
      return document;
    },
    find: () => ({
      sort: () => ({
        lean: async () => [...records].sort((a, b) => a.seq - b.seq),
      }),
    }),
    findOne: () => ({
      sort: () => ({
        select: () => ({
          lean: async () =>
            records.length
              ? { seq: Math.max(...records.map((ball) => ball.seq)) }
              : null,
        }),
      }),
    }),
  };
  return { Match, Ball, records, match };
}

test("scoreboard counts only legal balls and formats overs correctly", () => {
  let score = emptyScoreboard();
  score = addBall(score, {
    innings: 1,
    runs: 0,
    extraRuns: 1,
    deliveryType: "wide",
    wicket: false,
  });
  score = addBall(score, {
    innings: 1,
    runs: 0,
    extraRuns: 1,
    deliveryType: "no-ball",
    wicket: false,
  });
  assert.equal(score.runs, 2);
  assert.equal(score.legalBalls, 0);
  assert.equal(score.overs, "0.0");

  for (let index = 0; index < 6; index += 1) {
    score = addBall(score, {
      innings: 1,
      runs: 1,
      extraRuns: 0,
      deliveryType: "legal",
      wicket: index === 5,
    });
  }
  assert.equal(score.runs, 8);
  assert.equal(score.wickets, 1);
  assert.equal(score.legalBalls, 6);
  assert.equal(score.overs, "1.0");
  assert.equal(score.runRate, 8);
});

test("run rate uses legal balls and supports partial overs", () => {
  const score = calculateScoreboard([
    { innings: 1, runs: 4, extraRuns: 0, deliveryType: "legal", wicket: false },
    { innings: 1, runs: 0, extraRuns: 1, deliveryType: "wide", wicket: false },
    { innings: 1, runs: 2, extraRuns: 0, deliveryType: "legal", wicket: false },
  ]);
  assert.equal(score.overs, "0.2");
  assert.equal(score.runs, 7);
  assert.equal(score.runRate, 21);
});

test("delivery generation includes wides, no-balls, wickets, boundaries, and sixes", () => {
  const outcomes = [0.01, 0.06, 0.12, 0.8, 0.95].map((value) =>
    createDelivery(() => value),
  );
  assert.deepEqual(
    outcomes.map((ball) => ball.deliveryType),
    ["wide", "no-ball", "legal", "legal", "legal"],
  );
  assert.equal(outcomes[2].wicket, true);
  assert.equal(outcomes[3].runs, 4);
  assert.equal(outcomes[4].runs, 6);
});

test("ball schema rejects invalid sequence, delivery type, and ball number", async () => {
  const ball = new Ball({
    matchId: "demo",
    seq: 0,
    innings: 1,
    over: 1,
    ball: 7,
    runs: 9,
    deliveryType: "unknown",
  });
  const error = await ball.validate().then(
    () => null,
    (validationError) => validationError,
  );
  assert.ok(error);
  assert.ok(error.errors.seq);
  assert.ok(error.errors.ball);
  assert.ok(error.errors.runs);
  assert.ok(error.errors.deliveryType);
});

test("saveNextBall reserves an increasing sequence and persists the delivery", async () => {
  const db = fakeDatabase();
  await acquireSimulatorLock(db.Match, "test-owner");
  const state = emptyScoreboard();
  const first = await saveNextBall({
    Match: db.Match,
    Ball: db.Ball,
    state,
    simulatorOwner: "test-owner",
    delivery: {
      over: 1,
      ball: 1,
      runs: 4,
      extraRuns: 0,
      wicket: false,
      deliveryType: "legal",
    },
  });
  const second = await saveNextBall({
    Match: db.Match,
    Ball: db.Ball,
    state,
    simulatorOwner: "test-owner",
    delivery: {
      over: 1,
      ball: 2,
      runs: 0,
      extraRuns: 0,
      wicket: true,
      deliveryType: "legal",
    },
  });
  assert.deepEqual([first.seq, second.seq], [1, 2]);
  assert.equal(db.records.length, 2);
  assert.equal(state.runs, 4);
  assert.equal(state.wickets, 1);
  assert.equal(db.match.lastSeq, 2);
});

test("simulator restart resumes stored scoreboard and sequence", async () => {
  const db = fakeDatabase([
    {
      matchId: "demo",
      seq: 7,
      innings: 1,
      over: 2,
      ball: 1,
      runs: 3,
      extraRuns: 0,
      wicket: false,
      deliveryType: "legal",
    },
  ]);
  await acquireSimulatorLock(db.Match, "restart-owner");
  const resumed = await resumeDemoState(db.Match, db.Ball, {
    simulatorOwner: "restart-owner",
  });
  assert.equal(resumed.lastSeq, 7);
  assert.equal(resumed.runs, 3);
  assert.equal(resumed.legalBalls, 1);
  const next = await saveNextBall({
    Match: db.Match,
    Ball: db.Ball,
    state: resumed,
    simulatorOwner: "restart-owner",
    delivery: {
      over: 1,
      ball: 2,
      runs: 1,
      extraRuns: 0,
      wicket: false,
      deliveryType: "legal",
    },
  });
  assert.equal(next.seq, 8);
});

test("simulator lease prevents duplicate owners, renews, expires, and releases only for its owner", async () => {
  const db = fakeDatabase();
  let now = 1000;
  const clock = () => now;
  assert.ok(
    await acquireSimulatorLock(db.Match, "owner-one", {
      leaseMs: 1000,
      now: clock,
    }),
  );
  assert.equal(
    await acquireSimulatorLock(db.Match, "owner-two", {
      leaseMs: 1000,
      now: clock,
    }),
    null,
  );
  assert.equal(
    (await releaseSimulatorLock(db.Match, "owner-two")).matchedCount,
    0,
  );
  assert.equal(
    await renewSimulatorLock(db.Match, "owner-one", {
      leaseMs: 1000,
      now: clock,
    }),
    true,
  );
  now += 900;
  assert.equal(
    await acquireSimulatorLock(db.Match, "owner-two", {
      leaseMs: 1000,
      now: clock,
    }),
    null,
  );
  now += 1100;
  assert.ok(
    await acquireSimulatorLock(db.Match, "owner-two", {
      leaseMs: 1000,
      now: clock,
    }),
  );
  assert.equal(
    (await releaseSimulatorLock(db.Match, "owner-one")).matchedCount,
    0,
  );
  assert.equal(db.match.simulatorLockOwner, "owner-two");
});

test("stale simulator owners cannot reserve colliding delivery sequences", async () => {
  const db = fakeDatabase();
  await acquireSimulatorLock(db.Match, "current-owner");
  const state = emptyScoreboard();
  await assert.rejects(
    saveNextBall({
      Match: db.Match,
      Ball: db.Ball,
      state,
      simulatorOwner: "stale-owner",
      delivery: {
        over: 1,
        ball: 1,
        runs: 1,
        extraRuns: 0,
        wicket: false,
        deliveryType: "legal",
      },
    }),
    /lease was lost/,
  );
  const saved = await saveNextBall({
    Match: db.Match,
    Ball: db.Ball,
    state,
    simulatorOwner: "current-owner",
    delivery: {
      over: 1,
      ball: 1,
      runs: 1,
      extraRuns: 0,
      wicket: false,
      deliveryType: "legal",
    },
  });
  assert.equal(saved.seq, 1);
  assert.deepEqual(
    db.records.map((ball) => ball.seq),
    [1],
  );
});

test("only one simulator instance can run in the process", async () => {
  const db = fakeDatabase();
  const first = createBallSimulator(db);
  const second = createBallSimulator(db);
  assert.equal(await first.start(), true);
  assert.equal(await second.start(), false);
  await first.stop();
  assert.equal(await second.start(), true);
  await second.stop();
});

test("simulator stops after 10 wickets without generating extra deliveries", async () => {
  const db = fakeDatabase();

  const simulator = createBallSimulator({
    ...db,
    intervalMs: 2,
    random: () => 0.12,
  });

  assert.equal(await simulator.start(), true);

  const deadline = Date.now() + 3000;

  while (db.records.length < 10 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.equal(db.records.length, 10);
  assert.equal(simulator.getState().wickets, 10);
  assert.equal(simulator.getState().running, false);

  await simulator.stop();
});

test("simulator stops at configured overs and wides and no-balls do not count as legal balls", async () => {
  const db = fakeDatabase();

  const outcomes = [0.01, 0.06, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8];
  let index = 0;

  const simulator = createBallSimulator({
    ...db,
    intervalMs: 2,
    maxOvers: 1,
    random: () => outcomes[index++] ?? 0.8,
  });

  assert.equal(await simulator.start(), true);

  const deadline = Date.now() + 3000;

  while (db.records.length < 8 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.equal(db.records.length, 8);
  assert.equal(
    db.records.filter((ball) => ball.deliveryType === "wide").length,
    1,
  );
  assert.equal(
    db.records.filter((ball) => ball.deliveryType === "no-ball").length,
    1,
  );
  assert.equal(simulator.getState().legalBalls, 6);
  assert.equal(simulator.getState().overs, "1.0");
  assert.equal(simulator.getState().running, false);

  await simulator.stop();
});
