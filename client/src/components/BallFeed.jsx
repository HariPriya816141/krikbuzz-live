function deliveryLabel(ball) {
  if (ball.wicket) return 'WICKET';
  if (ball.deliveryType === 'wide') return `WD +${ball.extraRuns}`;
  if (ball.deliveryType === 'no-ball') return `NB +${ball.extraRuns}`;
  return ball.runs === 0 ? 'DOT' : `${ball.runs} RUN${ball.runs === 1 ? '' : 'S'}`;
}

export default function BallFeed({ balls }) {
  const latest = [...balls].reverse();
  return <section className="panel feed-panel">
    <div className="section-heading"><div><span className="eyebrow">THE ACTION</span><h2>Ball by ball</h2></div><span className="feed-count">{balls.length} deliveries</span></div>
    {latest.length ? <div className="ball-list" aria-live="polite">{latest.map(ball => <article className="ball-row" key={ball.seq}>
      <div className={`ball-chip ${ball.wicket ? 'chip-wicket' : ball.runs === 4 || ball.runs === 6 ? 'chip-boundary' : ''}`}>{deliveryLabel(ball)}</div>
      <div className="ball-copy"><div className="ball-meta">OVER {ball.over} · BALL {ball.ball} <span>SEQ {ball.seq}</span></div><p>{ball.commentary || 'Delivery recorded. Commentary is on the way.'}</p></div>
    </article>)}</div> : <div className="empty-state"><span className="empty-ball">○</span><b>Waiting for the first delivery</b><p>The live feed will appear here as the match unfolds.</p></div>}
  </section>;
}
