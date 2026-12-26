export function emptyScoreboard(innings = 1) {
  return { innings, runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0 };
}

export function addBall(scoreboard, ball) {
  const legal = ball.deliveryType === 'legal';
  const legalBalls = scoreboard.legalBalls + (legal ? 1 : 0);
  const runs = scoreboard.runs + ball.runs + ball.extraRuns;
  const wickets = scoreboard.wickets + (ball.wicket ? 1 : 0);
  return scoreboardFromTotals({ innings: ball.innings, runs, wickets, legalBalls });
}

export function scoreboardFromTotals({ innings = 1, runs = 0, wickets = 0, legalBalls = 0 }) {
  return {
    innings,
    runs,
    wickets,
    legalBalls,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls ? Number((runs / (legalBalls / 6)).toFixed(2)) : 0
  };
}

export function calculateScoreboard(balls, innings = 1) {
  return balls
    .filter(ball => ball.innings === innings)
    .reduce(addBall, emptyScoreboard(innings));
}
