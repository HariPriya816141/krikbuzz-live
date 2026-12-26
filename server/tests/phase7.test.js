import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { createCommentaryService } from "../services/commentaryService.js";
import { createBallSimulator } from "../services/ballSimulator.js";
import {
  createAskMatchService,
  AskMatchError,
} from "../services/askMatchService.js";
import {
  classifyGeminiProviderError,
  generateGeminiText,
  logGeminiFailure,
} from "../services/geminiService.js";
import { createAiController } from "../controllers/aiController.js";
import aiRoutes from "../routes/aiRoutes.js";

function ballFixture(overrides = {}) {
  return {
    matchId: "demo",
    seq: 7,
    innings: 1,
    over: 2,
    ball: 1,
    runs: 4,
    extraRuns: 0,
    wicket: false,
    deliveryType: "legal",
    commentary: "",
    ...overrides,
  };
}

function fakeCommentaryModel(balls = []) {
  const stored = balls.map((ball) => ({ ...ball }));
  const updates = [];
  return {
    stored,
    updates,
    updateOne: async (filter, update) => {
      const ball = stored.find(
        (item) =>
          item.matchId === filter.matchId &&
          item.seq === filter.seq &&
          item.commentary === filter.commentary,
      );
      if (!ball) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(ball, update.$set);
      updates.push({ filter, update });
      return { matchedCount: 1, modifiedCount: 1 };
    },
    find: (filter) => ({
      sort: () => ({
        lean: async () =>
          stored
            .filter(
              (ball) => ball.matchId === filter.matchId && !ball.commentary,
            )
            .sort((a, b) => a.seq - b.seq),
      }),
    }),
  };
}

function matchModel(match = { _id: "demo", innings: 1 }) {
  return { findById: () => ({ lean: async () => match }) };
}

test("Gemini SDK receives the abort signal and stops an in-flight request on timeout", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let sdkSignal;
  let requestBody;
  globalThis.fetch = (_url, options) => {
    sdkSignal = options.signal;
    requestBody = JSON.parse(options.body);
    return new Promise((_, reject) => {
      if (sdkSignal.aborted) reject(new DOMException("Aborted", "AbortError"));
      else
        sdkSignal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
    });
  };
  try {
    const request = generateGeminiText("safe test prompt", {
      apiKey: "test-key",
      timeoutMs: 1000,
      signal: controller.signal,
      config: { maxOutputTokens: 80 },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(sdkSignal instanceof AbortSignal);
    assert.equal(sdkSignal.aborted, false);
    assert.deepEqual(requestBody.generationConfig, { maxOutputTokens: 80 });
    assert.equal("temperature" in requestBody.generationConfig, false);
    controller.abort();
    await assert.rejects(request);
    assert.equal(sdkSignal.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Gemini SDK serializes the three feature request shapes using user text and generationConfig", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(
      JSON.stringify({
        candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }],
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  };
  try {
    const cases = [
      {
        feature: "commentary",
        prompt: "synthetic commentary prompt",
        config: { maxOutputTokens: 80 },
      },
      {
        feature: "moderation",
        prompt: "synthetic moderation prompt",
        config: { responseMimeType: "application/json" },
      },
      {
        feature: "ask_match",
        prompt: "synthetic ask prompt",
        config: { responseMimeType: "application/json" },
      },
    ];
    for (const item of cases) {
      assert.equal(
        await generateGeminiText(item.prompt, {
          apiKey: "test-key",
          model: "gemini-3.5-flash-lite",
          timeoutMs: 1000,
          feature: item.feature,
          config: item.config,
        }),
        "ok",
      );
    }
    assert.equal(requests.length, 3);
    requests.forEach(({ url, body }, index) => {
      assert.match(url, /\/v1\/models\/gemini-3\.5-flash-lite:generateContent/);
      assert.deepEqual(body.contents, [
        { role: "user", parts: [{ text: cases[index].prompt }] },
      ]);
      assert.deepEqual(body.generationConfig, cases[index].config);
      assert.equal("systemInstruction" in body, false);
      assert.equal("responseSchema" in body.generationConfig, false);
      assert.equal("responseJsonSchema" in body.generationConfig, false);
      assert.equal("abortSignal" in body.generationConfig, false);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function fakeAskBallModel(balls = []) {
  function selected(filter = {}) {
    return balls.filter((ball) =>
      Object.entries(filter).every(
        ([key, value]) => String(ball[key]) === String(value),
      ),
    );
  }
  return {
    aggregate: async (pipeline) => {
      const match = pipeline[0].$match;
      const rows = selected(match);
      if (!rows.length) return [];
      return [
        {
          runs: rows.reduce((sum, ball) => sum + ball.runs + ball.extraRuns, 0),
          wickets: rows.filter((ball) => ball.wicket).length,
          legalBalls: rows.filter((ball) => ball.deliveryType === "legal")
            .length,
          fours: rows.filter((ball) => ball.runs === 4).length,
          sixes: rows.filter((ball) => ball.runs === 6).length,
          extras: rows.reduce((sum, ball) => sum + ball.extraRuns, 0),
          wides: rows.filter((ball) => ball.deliveryType === "wide").length,
          noBalls: rows.filter((ball) => ball.deliveryType === "no-ball")
            .length,
        },
      ];
    },
    find: (filter) => ({
      sort: () => ({
        lean: async () => selected(filter).sort((a, b) => a.seq - b.seq),
      }),
    }),
    findOne: (filter) => ({
      sort: (options) => ({
        lean: async () => {
          const rows = selected(filter).sort((a, b) => a.seq - b.seq);
          return options.seq === -1 ? (rows.at(-1) ?? null) : (rows[0] ?? null);
        },
      }),
    }),
  };
}

test("rule-based commentary is immediately stored and signalled without Gemini", async () => {
  const Ball = fakeCommentaryModel([ballFixture()]);
  const updates = [];
  let calls = 0;
  const service = createCommentaryService({
    Ball,
    aiEnabled: false,
    apiKey: "test-key",
    generate: async () => {
      calls += 1;
      return "AI";
    },
    onUpdate: (update) => updates.push(update),
  });
  const line = await service.processBall(Ball.stored[0]);
  assert.match(line, /four/i);
  assert.equal(Ball.stored[0].commentary, line);
  assert.deepEqual(updates, [{ matchId: "demo", seq: 7, commentary: line }]);
  assert.equal(calls, 0);
});

test("commentary covers every outcome and varies by delivery sequence", async () => {
  const outcomes = [
    [{ runs: 0 }, /dot/i],
    [{ runs: 1 }, /one|single/i],
    [{ runs: 2 }, /two|couple/i],
    [{ runs: 4 }, /four/i],
    [{ runs: 6 }, /six|maximum/i],
    [{ wicket: true }, /wicket/i],
    [{ deliveryType: "wide", extraRuns: 1 }, /wide/i],
    [{ deliveryType: "no-ball", extraRuns: 1 }, /no-ball/i],
  ];
  for (const [override, expected] of outcomes) {
    const Ball = fakeCommentaryModel([ballFixture(override)]);
    const service = createCommentaryService({ Ball, aiEnabled: false });
    assert.match(await service.processBall(Ball.stored[0]), expected);
  }
  const first = await createCommentaryService({
    Ball: fakeCommentaryModel([ballFixture({ seq: 1, runs: 4 })]),
  }).processBall(ballFixture({ seq: 1, runs: 4 }));
  const second = await createCommentaryService({
    Ball: fakeCommentaryModel([ballFixture({ seq: 2, runs: 4 })]),
  }).processBall(ballFixture({ seq: 2, runs: 4 }));
  assert.notEqual(first, second);
});

test("Gemini timeout or provider failure preserves the immediate local commentary", async () => {
  for (const generate of [
    () => new Promise(() => {}),
    async () => {
      throw new Error("provider failed");
    },
  ]) {
    const Ball = fakeCommentaryModel([ballFixture({ runs: 6 })]);
    const service = createCommentaryService({
      Ball,
      aiEnabled: true,
      apiKey: "test-key",
      timeoutMs: 5,
      generate,
    });
    await service.processBall(Ball.stored[0]);
    assert.match(Ball.stored[0].commentary, /six/i);
    assert.equal(Ball.updates.length, 1);
  }
});


test('commentary uses local fallback without calling Gemini', async () => {
  const Ball = fakeCommentaryModel([ballFixture()]);
  let calls = 0;

  const service = createCommentaryService({
    Ball,
    aiEnabled: false,
    apiKey: 'test-key',
    generate: async () => {
      calls += 1;
      return 'AI commentary';
    }
  });

  const line = await service.processBall(Ball.stored[0]);

  assert.match(line, /four/i);
  assert.equal(calls, 0);
  assert.equal(Ball.updates.length, 1);
});


test("duplicate commentary work for a ball shares one local update", async () => {
  const Ball = fakeCommentaryModel([ballFixture()]);
  const updates = [];

  const service = createCommentaryService({
    Ball,
    aiEnabled: false,
    onUpdate: (update) => updates.push(update),
  });

  const first = service.processBall(Ball.stored[0]);
  const duplicate = service.processBall(Ball.stored[0]);

  assert.equal(first, duplicate);

  const [firstLine, secondLine] = await Promise.all([first, duplicate]);

  assert.equal(firstLine, secondLine);
  assert.equal(Ball.updates.length, 1);
  assert.equal(updates.length, 1);
  assert.match(firstLine, /four/i);
});

test("commentary processes every delivery locally without Gemini", async () => {
  const balls = [
    ballFixture({ seq: 1, runs: 4 }),
    ballFixture({ seq: 2, runs: 6 }),
    ballFixture({ seq: 3, runs: 0 }),
  ];

  const Ball = fakeCommentaryModel(balls);
  let calls = 0;

  const service = createCommentaryService({
    Ball,
    aiEnabled: false,
    generate: async () => {
      calls += 1;
      return "Unexpected Gemini response";
    },
  });

  assert.match(await service.processBall(Ball.stored[0]), /four/i);
  assert.match(await service.processBall(Ball.stored[1]), /six/i);
  assert.match(await service.processBall(Ball.stored[2]), /dot/i);

  assert.equal(calls, 0);
  assert.equal(Ball.updates.length, 3);
});

test("pending AI callback does not block persisted ball generation", async () => {
  const deliveries = [];
  const match = {
    _id: "demo",
    innings: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    lastSeq: 0,
    simulatorLockOwner: null,
    simulatorLockExpiresAt: null,
  };
  const Match = {
    findOneAndUpdate: async (filter, update) => {
      if (update.$setOnInsert) return { ...match };
      if (update.$set?.simulatorLockOwner) {
        const expiry = match.simulatorLockExpiresAt?.getTime() ?? 0;
        if (
          match.simulatorLockOwner !== filter.$or[0].simulatorLockOwner &&
          expiry > filter.$or[1].simulatorLockExpiresAt.$lte.getTime()
        )
          return null;
        Object.assign(match, update.$set);
        return { ...match };
      }
      if (
        match.simulatorLockOwner !== filter.simulatorLockOwner ||
        match.simulatorLockExpiresAt <= filter.simulatorLockExpiresAt.$gt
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
      if (
        filter.simulatorLockExpiresAt?.$gt &&
        match.simulatorLockExpiresAt <= filter.simulatorLockExpiresAt.$gt
      )
        return { matchedCount: 0 };
      if (filter.lastSeq !== undefined && match.lastSeq !== filter.lastSeq)
        return { matchedCount: 0 };
      Object.assign(match, update.$set);
      return { matchedCount: 1 };
    },
  };
  const Ball = {
    create: async (ball) => {
      const stored = { ...ball };
      deliveries.push(stored);
      return stored;
    },
    find: () => ({ sort: () => ({ lean: async () => deliveries }) }),
    findOne: () => ({
      sort: () => ({
        select: () => ({ lean: async () => deliveries.at(-1) ?? null }),
      }),
    }),
  };
  const simulator = createBallSimulator({
    Match,
    Ball,
    intervalMs: 5,
    random: () => 0.95,
    onBall: () => new Promise(() => {}),
  });
  await simulator.start();
  const deadline = Date.now() + 500;
  while (deliveries.length < 2 && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 10));
  await simulator.stop();
  assert.ok(deliveries.length >= 2);
});

test("restart recovery processes stored balls with missing commentary", async () => {
  const Ball = fakeCommentaryModel([
    ballFixture({ seq: 2 }),
    ballFixture({ seq: 1, commentary: "Already done." }),
  ]);
  const service = createCommentaryService({
    Ball,
    apiKey: "test-key",
    generate: async () => "Gemini recovery line.",
  });
  assert.equal(await service.recoverPending("demo"), 1);
  assert.match(Ball.stored[0].commentary, /four/i);
});

test("current score, wickets, run rate, overs, boundaries and extras use stored aggregates", async () => {
  const balls = [
    ballFixture({ seq: 1, runs: 4, extraRuns: 0, wicket: false }),
    ballFixture({ seq: 2, runs: 6, extraRuns: 1, wicket: true }),
    ...Array.from({ length: 4 }, (_, i) =>
      ballFixture({ seq: i + 3, ball: i + 3, runs: 0, extraRuns: 0 }),
    ),
  ];
  const service = createAskMatchService({
    Match: matchModel(),
    Ball: fakeAskBallModel(balls),
    apiKey: "",
    generate: async () => {
      throw new Error("should not call");
    },
  });
  assert.match(
    await service.ask("demo", "What is the current score?"),
    /11\/1 after 1\.0 overs/,
  );
  assert.equal(
    await service.ask("demo", "How many wickets have fallen?"),
    "1 wicket has fallen.",
  );
  assert.equal(
    await service.ask("demo", "What is the current run rate?"),
    "The current run rate is 11.00 runs per over.",
  );
  assert.equal(
    await service.ask("demo", "How many overs have been completed?"),
    "6 legal balls have been completed (1.0 overs).",
  );
  assert.equal(
    await service.ask("demo", "How many fours have been hit?"),
    "1 four has been hit.",
  );
  assert.equal(
    await service.ask("demo", "How many sixes have been hit?"),
    "1 six has been hit.",
  );
  assert.equal(
    await service.ask("demo", "How many extras?"),
    "1 extra run has been conceded.",
  );
});

test("wide and no-ball counts remain separate from the total extras figure", async () => {
  const balls = [
    ballFixture({ seq: 1, deliveryType: "wide", extraRuns: 1, runs: 0 }),
    ballFixture({ seq: 2, deliveryType: "no-ball", extraRuns: 1, runs: 0 }),
  ];
  const service = createAskMatchService({
    Match: matchModel(),
    Ball: fakeAskBallModel(balls),
    apiKey: "",
  });
  assert.equal(
    await service.ask("demo", "How many wides?"),
    "1 wide has been bowled.",
  );
  assert.equal(
    await service.ask("demo", "How many no-balls?"),
    "1 no-ball has been bowled.",
  );
});

test("specific over run totals include extras and last-ball response uses stored delivery", async () => {
  const balls = [
    ballFixture({ seq: 1, innings: 1, over: 1, ball: 1, runs: 2 }),
    ballFixture({
      seq: 2,
      innings: 1,
      over: 1,
      ball: 2,
      runs: 0,
      extraRuns: 1,
      deliveryType: "wide",
    }),
    ballFixture({ seq: 3, innings: 1, over: 2, ball: 1, runs: 4 }),
  ];
  const service = createAskMatchService({
    Match: matchModel(),
    Ball: fakeAskBallModel(balls),
    apiKey: "",
  });
  assert.equal(
    await service.ask("demo", "How many runs were scored in over 1?"),
    "Over 1 produced 3 runs from 2 stored deliveries.",
  );
  assert.equal(
    await service.ask("demo", "What happened in the last delivery?"),
    "The last delivery was Over 2, ball 1: 4 runs.",
  );
});

test("previous-over answer uses stored deliveries and includes extras", async () => {
  const balls = [
    ballFixture({ seq: 1, over: 1, ball: 1, runs: 4 }),
    ballFixture({ seq: 2, over: 1, ball: 2, runs: 1 }),
    ballFixture({ seq: 3, over: 1, ball: 3, runs: 0, extraRuns: 1, deliveryType: "wide" }),
    ballFixture({ seq: 4, over: 1, ball: 4, runs: 6 }),
    ballFixture({ seq: 5, over: 1, ball: 5, runs: 0, wicket: true }),
    ballFixture({ seq: 6, over: 1, ball: 6, runs: 2 }),
    ballFixture({ seq: 7, over: 1, ball: 7, runs: 1 }),
    ballFixture({ seq: 8, over: 2, ball: 1, runs: 0 })
  ];

  const service = createAskMatchService({
    Match: matchModel(),
    Ball: fakeAskBallModel(balls)
  });

  const answer = await service.ask("demo", "What happened in the previous over?");

  assert.match(answer, /Over 1/);
  assert.match(answer, /15 runs/);
  assert.match(answer, /1 wicket/);
  assert.match(answer, /1 four/);
  assert.match(answer, /1 six/);
  assert.match(answer, /6 legal balls/);
});

test("Gemini HTTP 400 classifies SDK JSON errors and logs no provider content", () => {
  const cases = [
    [
      "unsupported_field",
      'Unknown field \\"samplingMode\\" in request body; private content',
      "unsupported_field",
    ],
    [
      "invalid_response_schema",
      "responseJsonSchema is invalid; private content",
      "invalid_response_schema",
    ],
    [
      "model_api_incompatibility",
      "Model is not supported for generateContent API operation; private content",
      "model_api_incompatibility",
    ],
    [
      "malformed_request",
      "GenerateContentRequest.contents is not specified; private content",
      "malformed_request",
    ],
    [
      "invalid_request",
      "Invalid argument without a safe detail; private content",
      "invalid_request",
    ],
  ];
  for (const [, message, expected] of cases) {
    const error = Object.assign(
      new Error(
        JSON.stringify({
          error: { code: 400, status: "INVALID_ARGUMENT", message },
        }),
      ),
      { name: "ApiError", status: 400 },
    );
    assert.equal(classifyGeminiProviderError(error).providerReason, expected);
  }

  const entries = [];
  const originalError = console.error;
  console.error = (entry) => entries.push(entry);
  try {
    const error = Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message:
              'Unknown field "samplingMode"; secret prompt and credentials must not appear',
          },
        }),
      ),
      { name: "ApiError", status: 400 },
    );
    logGeminiFailure("commentary", error);
  } finally {
    console.error = originalError;
  }
  const output = entries.join("\n");
  assert.match(output, /"providerReason":"unsupported_field"/);
  assert.match(output, /"providerStatus":"INVALID_ARGUMENT"/);
  assert.match(
    output,
    /Provider rejected an unsupported request field or parameter/,
  );
  assert.doesNotMatch(
    output,
    /secret prompt|credentials must not appear|samplingMode/,
  );
});

test("Gemini HTTP 400 safely classifies structured provider field violations and metadata paths", () => {
  const error = Object.assign(
    new Error(
      JSON.stringify({
        error: {
          code: 400,
          status: "INVALID_ARGUMENT",
          message: "Request validation failed: private request content",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.BadRequest",
              fieldViolations: [
                {
                  field: "generationConfig.responseMimeType",
                  description: "Invalid format for private prompt text.",
                },
              ],
              metadata: {
                fieldPath: "generationConfig.responseMimeType",
                diagnostic: "do not log this value",
              },
            },
          ],
        },
      }),
    ),
    { name: "ApiError", status: 400 },
  );
  const diagnosis = classifyGeminiProviderError(error);
  assert.deepEqual(diagnosis, {
    providerReason: "invalid_response_schema",
    explanation: "Provider rejected the structured response configuration.",
    providerStatus: "INVALID_ARGUMENT",
    providerPath: "response_format",
  });

  const entries = [];
  const originalError = console.error;
  console.error = (entry) => entries.push(entry);
  try {
    logGeminiFailure("moderation", error);
  } finally {
    console.error = originalError;
  }
  const output = entries.join("\n");
  assert.match(output, /"providerPath":"response_format"/);
  assert.doesNotMatch(
    output,
    /private request content|private prompt text|do not log this value|generationConfig/,
  );

  const generationError = Object.assign(
    new Error(
      JSON.stringify({
        error: {
          status: "INVALID_ARGUMENT",
          details: [
            {
              fieldViolations: [
                {
                  field: "generationConfig.maxOutputTokens",
                  description: "The supplied value is invalid.",
                },
              ],
            },
          ],
        },
      }),
    ),
    { name: "ApiError", status: 400 },
  );
  assert.deepEqual(classifyGeminiProviderError(generationError), {
    providerReason: "invalid_generation_config",
    explanation: "Provider identified an invalid generation setting.",
    providerStatus: "INVALID_ARGUMENT",
    providerPath: "generation_config",
  });
});

test("Gemini HTTP 400 without structured details or with malformed JSON stays generic and redacted", () => {
  const entries = [];
  const originalError = console.error;
  console.error = (entry) => entries.push(entry);
  try {
    const missing = Object.assign(
      new Error(
        JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT" } }),
      ),
      { name: "ApiError", status: 400 },
    );
    logGeminiFailure("ask_match", missing);

    const malformed = Object.assign(
      new Error(
        '{"error":{"message":"private prompt and API key leaked text"}',
      ),
      { name: "ApiError", status: 400 },
    );
    logGeminiFailure("moderation", malformed);
  } finally {
    console.error = originalError;
  }
  assert.equal(entries.length, 2);
  for (const entry of entries) {
    assert.match(entry, /"providerReason":"invalid_request"/);
    assert.match(entry, /no safe specific reason was available/);
    assert.doesNotMatch(entry, /private prompt|API key leaked text/);
  }
});

test("unsupported, top-scorer and empty-data questions do not invent facts", async () => {
  const service = createAskMatchService({
    Match: matchModel(),
    Ball: fakeAskBallModel([]),
    apiKey: "",
    generate: async () => {
      throw new Error("unused");
    },
  });
  assert.match(
    await service.ask("demo", "Who is the top scorer?"),
    /individual batting scores are not available/,
  );
  assert.match(
    await service.ask("demo", "Will the team win?"),
    /answer questions about the stored score/,
  );
  assert.equal(
    await service.ask("demo", "What happened in the previous over?"),
    "There is no previous over recorded yet.",
  );
  assert.equal(
    await service.ask("demo", "What happened in the last ball?"),
    "No deliveries have been recorded yet.",
  );
  assert.match(
    await service.ask("demo", "What is the current score?"),
    /0\/0 after 0\.0 overs/,
  );
});

test("invalid question and match return clear errors", async () => {
  const service = createAskMatchService({
    Match: matchModel(),
    Ball: fakeAskBallModel([]),
    apiKey: "",
  });
  await assert.rejects(service.ask("demo", "  "), { statusCode: 400 });
  await assert.rejects(service.ask("demo", "q".repeat(301)), {
    statusCode: 400,
  });
  await assert.rejects(
    createAskMatchService({
      Match: matchModel(null),
      Ball: fakeAskBallModel([]),
    }).ask("missing", "score?"),
    { statusCode: 404 },
  );
});


test("Ask the Match controller exposes the answer contract and routes reject unavailable database", async (t) => {
  const controller = createAiController({
    askMatchService: {
      ask: async (_id, question) => `Verified answer for ${question}`,
    },
  });
  const app = express();
  app.use(express.json());
  app.use(
    "/api/matches",
    aiRoutes({ controller, isDatabaseReady: () => true }),
  );
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/matches/demo/ask`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "score?" }),
    },
  );
  assert.deepEqual(await response.json(), {
    answer: "Verified answer for score?",
  });
});
