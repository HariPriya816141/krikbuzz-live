import { Link } from 'react-router-dom';

export default function MatchCard({ match }) {
  return <article className="match-card">
    <div className="card-topline"><span className="eyebrow">MATCH CENTRE</span><span className="live-tag"><i /> {String(match.status ?? 'unknown').toUpperCase()}</span></div>
    <div className="match-teams"><div><span>{match.homeTeam}</span><b>{match.runs ?? 0}/{match.wickets ?? 0}</b></div><div><span>{match.awayTeam}</span><b className="waiting-score">—</b></div></div>
    <div className="match-meta"><span>Innings {match.innings ?? 1}</span><span>{match.overs ?? '0.0'} overs</span><span>RR {Number(match.runRate ?? 0).toFixed(2)}</span></div>
    <Link className="button card-cta" to={`/match/${match._id}`}>Open live match <span aria-hidden="true">↗</span></Link>
  </article>;
}
