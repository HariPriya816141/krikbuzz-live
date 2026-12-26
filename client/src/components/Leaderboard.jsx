export default function Leaderboard({ entries }) {
  return <section className="panel leaderboard-panel">
    <div className="section-heading"><div><span className="eyebrow">THE CROWD</span><h2>Leaderboard</h2></div><span className="leader-icon">♛</span></div>
    {entries.length ? <div className="leader-list">{entries.slice(0, 8).map(entry => <div className="leader-row" key={entry.userId}><span className="leader-rank">{String(entry.rank).padStart(2, '0')}</span><span className="leader-name">{entry.name}<small>{entry.correctPredictions} correct · {entry.totalPredictions} picks</small></span><b>{entry.totalPoints}<small>PTS</small></b></div>)}</div> : <div className="compact-empty">No predictions scored yet. Make a pick and climb the table.</div>}
  </section>;
}
