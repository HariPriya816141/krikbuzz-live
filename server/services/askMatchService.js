import { scoreboardFromTotals } from './scoreboardService.js';

export class AskMatchError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

function classifyQuestion(question) {
  const text = question.toLowerCase();
  if (/\b(top|leading) scorer\b|\bwho scored the most\b/.test(text)) return { type: 'topScorer' };
  if (/\bprevious over\b|\blast over\b/.test(text)) return { type: 'previousOver' };
  if (/\blast (delivery|ball)\b|\bprevious delivery\b/.test(text)) return { type: 'lastBall' };
  if (/\brecent deliveries\b|\blast (three|six|few) deliveries\b/.test(text)) return { type: 'recentDeliveries' };
  if (/\bwides?\b/.test(text)) return { type: 'wides' };
  if (/\bno[- ]balls?\b/.test(text)) return { type: 'noBalls' };
  const overNumber = text.match(/\bover\s*(\d+)\b/);
  if (overNumber && /\bruns?\b|\bscore\b/.test(text)) return { type: 'overRuns', over: Number(overNumber[1]) };
  if (/\bcurrent score\b|\bscore now\b|\bwhat is the score\b/.test(text)) return { type: 'score' };
  if (/\bwickets?\b/.test(text)) return { type: 'wickets' };
  if (/\brun rate\b|\bscoring rate\b/.test(text)) return { type: 'runRate' };
  if (/\bovers? completed\b|\bhow many overs\b/.test(text)) return { type: 'overs' };
  if (/\bfours?\b|\bboundaries\b/.test(text)) return { type: 'fours' };
  if (/\bsixes?\b/.test(text)) return { type: 'sixes' };
  if (/\bextras?\b|\bwides?\b|\bno[- ]balls?\b/.test(text)) return { type: 'extras' };
  return { type: 'unsupported' };
}

function factForBall(ball) {
  const total = ball.runs + ball.extraRuns;
  const detail = ball.deliveryType === 'wide' ? `wide, ${ball.extraRuns} extra ${ball.extraRuns === 1 ? 'run' : 'runs'}`
    : ball.deliveryType === 'no-ball' ? `no-ball, ${ball.extraRuns} extra ${ball.extraRuns === 1 ? 'run' : 'runs'}`
      : `${total} ${total === 1 ? 'run' : 'runs'}`;
  return `Over ${ball.over}, ball ${ball.ball}: ${detail}${ball.wicket ? ', wicket' : ''}.`;
}

function summarizeOver(balls, over) {
  const runs = balls.reduce((total, ball) => total + ball.runs + ball.extraRuns, 0);
  const wickets = balls.filter(ball => ball.wicket).length;
  const boundaries = balls.filter(ball => ball.runs === 4).length;
  const sixes = balls.filter(ball => ball.runs === 6).length;
  const legalBalls = balls.filter(ball => ball.deliveryType === 'legal').length;
  return `Over ${over}: ${runs} run${runs === 1 ? '' : 's'}, ${wickets} wicket${wickets === 1 ? '' : 's'}, ${boundaries} four${boundaries === 1 ? '' : 's'}, ${sixes} six${sixes === 1 ? '' : 'es'} from ${legalBalls} legal ball${legalBalls === 1 ? '' : 's'}.`;
}

export function createAskMatchService({ Match, Ball }) {
  async function getScoreFacts(matchId, innings) {
    const [aggregate] = await Ball.aggregate([
      { $match: { matchId, innings } },
      { $group: {
        _id: null,
        runs: { $sum: { $add: ['$runs', '$extraRuns'] } },
        wickets: { $sum: { $cond: ['$wicket', 1, 0] } },
        legalBalls: { $sum: { $cond: [{ $eq: ['$deliveryType', 'legal'] }, 1, 0] } },
        fours: { $sum: { $cond: [{ $eq: ['$runs', 4] }, 1, 0] } },
        sixes: { $sum: { $cond: [{ $eq: ['$runs', 6] }, 1, 0] } },
        extras: { $sum: '$extraRuns' },
        wides: { $sum: { $cond: [{ $eq: ['$deliveryType', 'wide'] }, 1, 0] } },
        noBalls: { $sum: { $cond: [{ $eq: ['$deliveryType', 'no-ball'] }, 1, 0] } }
      } }
    ]);
    return {
      ...scoreboardFromTotals({ innings, runs: aggregate?.runs ?? 0, wickets: aggregate?.wickets ?? 0, legalBalls: aggregate?.legalBalls ?? 0 }),
      fours: aggregate?.fours ?? 0,
      sixes: aggregate?.sixes ?? 0,
      extras: aggregate?.extras ?? 0,
      wides: aggregate?.wides ?? 0,
      noBalls: aggregate?.noBalls ?? 0
    };
  }

  return {
    async ask(matchId, question) {
      if (typeof question !== 'string' || !question.trim()) throw new AskMatchError('Question text is required.', 400);
      const cleanQuestion = question.trim();
      if (cleanQuestion.length > 300) throw new AskMatchError('Question must be 300 characters or fewer.', 400);
      const matchQuery = Match.findById(matchId);
      const match = typeof matchQuery.lean === 'function' ? await matchQuery.lean() : await matchQuery;
      if (!match) throw new AskMatchError('Match not found.', 404);

      const intent = classifyQuestion(cleanQuestion);
      if (intent.type === 'topScorer') return 'Player names and individual batting scores are not available in the stored match data.';
      if (intent.type === 'unsupported') return 'I can answer questions about the stored score, wickets, run rate, overs, boundaries, extras, and recorded deliveries.';
      const innings = match.innings ?? 1;
      if (['score', 'wickets', 'runRate', 'overs', 'fours', 'sixes', 'extras', 'wides', 'noBalls'].includes(intent.type)) {
        const facts = await getScoreFacts(matchId, innings);
        const answers = {
          score: `Current score: ${facts.runs}/${facts.wickets} after ${facts.overs} overs.`,
          wickets: `${facts.wickets} wicket${facts.wickets === 1 ? '' : 's'} ${facts.wickets === 1 ? 'has' : 'have'} fallen.`,
          runRate: `The current run rate is ${facts.runRate.toFixed(2)} runs per over.`,
          overs: `${facts.legalBalls} legal balls have been completed (${facts.overs} overs).`,
          fours: `${facts.fours} four${facts.fours === 1 ? '' : 's'} ${facts.fours === 1 ? 'has' : 'have'} been hit.`,
          sixes: `${facts.sixes} six${facts.sixes === 1 ? '' : 'es'} ${facts.sixes === 1 ? 'has' : 'have'} been hit.`,
          extras: `${facts.extras} extra run${facts.extras === 1 ? '' : 's'} ${facts.extras === 1 ? 'has' : 'have'} been conceded.`,
          wides: `${facts.wides} wide${facts.wides === 1 ? '' : 's'} ${facts.wides === 1 ? 'has' : 'have'} been bowled.`,
          noBalls: `${facts.noBalls} no-ball${facts.noBalls === 1 ? '' : 's'} ${facts.noBalls === 1 ? 'has' : 'have'} been bowled.`
        };
        return answers[intent.type];
      }

      if (intent.type === 'lastBall') {
        const ball = await Ball.findOne({ matchId }).sort({ seq: -1 }).lean();
        return ball ? `The last delivery was ${factForBall(ball)}` : 'No deliveries have been recorded yet.';
      }

      if (intent.type === 'previousOver') {
        const latest = await Ball.findOne({ matchId, innings }).sort({ seq: -1 }).lean();
        if (!latest || latest.over <= 1) return 'There is no previous over recorded yet.';
        const latestOverBalls = await Ball.find({ matchId, innings, over: latest.over }).sort({ seq: 1 }).lean();
        const latestOverComplete = latestOverBalls.filter(ball => ball.deliveryType === 'legal').length >= 6;
        const previousOverNumber = latestOverComplete ? latest.over : latest.over - 1;
        if (previousOverNumber < 1) return 'There is no previous over recorded yet.';
        const balls = previousOverNumber === latest.over ? latestOverBalls : await Ball.find({ matchId, innings, over: previousOverNumber }).sort({ seq: 1 }).lean();
        return balls.length ? summarizeOver(balls, previousOverNumber) : `There are no stored deliveries for over ${previousOverNumber}.`;
      }

      if (intent.type === 'recentDeliveries') {
        const balls = await Ball.find({ matchId, innings }).sort({ seq: -1 }).lean();
        return balls.length ? balls.slice(0, 6).reverse().map(factForBall).join(' ') : 'No deliveries have been recorded yet.';
      }

      if (intent.type === 'overRuns') {
        if (!Number.isSafeInteger(intent.over) || intent.over < 1) throw new AskMatchError('Over number must be a positive integer.', 400);
        const balls = await Ball.find({ matchId, innings, over: intent.over }).sort({ seq: 1 }).lean();
        const runs = balls.reduce((total, ball) => total + ball.runs + ball.extraRuns, 0);
        return balls.length ? `Over ${intent.over} produced ${runs} run${runs === 1 ? '' : 's'} from ${balls.length} stored deliveries.` : `There are no stored deliveries for over ${intent.over}.`;
      }
      return 'I could not answer that from the stored match data.';
    }
  };
}
