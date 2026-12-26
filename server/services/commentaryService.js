import { generateGeminiText, logGeminiFailure } from './geminiService.js';

function ruleBasedCommentary(ball) {
  const outcome = ball.deliveryType === 'wide' ? 'wide'
    : ball.deliveryType === 'no-ball' ? 'no-ball'
      : ball.wicket ? 'wicket'
        : ball.runs === 6 ? 'six'
          : ball.runs === 4 ? 'four'
            : ball.runs === 2 ? 'two'
              : ball.runs === 1 ? 'single' : 'dot';
 
  const lines = {
    dot: ['Dot ball. No run added.', 'A quiet dot ball from the bowler.', 'The batter finds no gap; dot ball.'],
    single: ['One run taken.', 'A quick single keeps the score moving.', 'They rotate the strike with one run.'],
    two: ['Two runs added.', 'They come back for two.', 'A well-placed shot brings a couple of runs.'],
    four: ['Four runs! Cracked away to the boundary.', 'A boundary for four runs!', 'That races away for four.'],
    six: ['Six runs! Launched over the boundary.', 'A maximum! Six runs added.', 'That clears the rope for six.'],
    wicket: ['Wicket! The innings loses a batter.', 'A wicket falls; a breakthrough for the bowler.', 'Wicket! The batter is dismissed.'],
    wide: ['Wide ball; one extra run.', 'A wide delivery adds an extra.', 'Wide called; no legal ball bowled.'],
    'no-ball': ['No-ball called; an extra run.', 'A no-ball adds an extra delivery.', 'No-ball; the batting side gets an extra.']
  };

  const choices = lines[outcome];
  return choices[(Math.max(1, Number(ball.seq) || 1) - 1) % choices.length];
}

function commentaryPrompt(ball) {
  const actualDelivery = {
    innings: ball.innings, over: ball.over, ball: ball.ball, runs: ball.runs,
    extraRuns: ball.extraRuns, wicket: ball.wicket, deliveryType: ball.deliveryType
  };
  return `Improve this short cricket commentary using only these verified delivery facts. Do not invent player names, statistics, teams, or events. Keep it under 140 characters. Delivery JSON: ${JSON.stringify(actualDelivery)}`;
}

export function createCommentaryService({
  Ball,
  onUpdate = () => {},
  generate = generateGeminiText,
  aiEnabled = process.env.AI_ENABLED?.toLowerCase() === 'true',
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  timeoutMs = 5000,
  retryDelayMs = 100
}) {
  const inFlight = new Map();
  const completed = new Set();
  let active = false;

  async function storeCommentary(ball, commentary, expected = '') {
    let result;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        result = await Ball.updateOne(
          { matchId: ball.matchId, seq: ball.seq, commentary: expected },
          { $set: { commentary } }
        );
        break;
      } catch (error) {
        if (attempt === 1) throw error;
        await new Promise(resolve => setTimeout(resolve, retryDelayMs));
      }
    }
    const stored = (result.modifiedCount ?? result.nModified ?? 0) > 0;
    if (stored) onUpdate({ matchId: ball.matchId, seq: ball.seq, commentary });
    return stored;
  }

  async function enhanceCommentary(ball, baseCommentary) {
    let timer;
    let timedOut = false;
    const controller = new AbortController();
    try {
      const result = await Promise.race([
        generate(commentaryPrompt(ball), { apiKey, model, timeoutMs, signal: controller.signal, feature: 'commentary', config: { maxOutputTokens: 80 } }),
        new Promise((_, reject) => { timer = setTimeout(() => { timedOut = true; controller.abort(); const error = new Error('commentary timeout'); error.name = 'TimeoutError'; reject(error); }, timeoutMs); })
      ]);
      const commentary = (typeof result === 'string' ? result : '').trim().replace(/^['"]|['"]$/g, '');
      if (commentary && commentary.length <= 180 && !/[\r\n]/.test(commentary)) {
        await storeCommentary(ball, commentary, baseCommentary);
      }
    } catch (error) {
      logGeminiFailure('commentary', error, { timedOut });
    } finally {
      clearTimeout(timer);
    }
  }

 
function processBall(ball) {
  const key = `${ball.matchId}:${ball.seq}`;

  if (completed.has(key)) {
    return Promise.resolve(ball.commentary ?? null);
  }

  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  if (typeof ball.commentary === 'string' && ball.commentary.trim()) {
    completed.add(key);
    return Promise.resolve(ball.commentary);
  }

  const commentary = ruleBasedCommentary(ball);

  const task = (async () => {
    const stored = await storeCommentary(ball, commentary);

    if (stored) {
      completed.add(key);

      if (completed.size > 2000) {
        completed.delete(completed.values().next().value);
      }
    }

    return commentary;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, task);
  return task;
}


  async function recoverPending(matchId) {
    const balls = await Ball.find({ matchId, $or: [{ commentary: '' }, { commentary: null }] }).sort({ seq: 1 }).lean();
    for (const ball of balls) await processBall(ball);
    return balls.length;
  }

  return { processBall, recoverPending, getConcurrency: () => active ? 1 : 0 };
}
