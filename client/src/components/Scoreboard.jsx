import ConnectionStatus from './ConnectionStatus.jsx';

export default function Scoreboard({ match, connection }) {
  return <section className="score-hero" aria-label="Live scoreboard">
    <div className="score-top"><div className="live-label"><i /> {String(match?.status ?? 'loading').toUpperCase()} MATCH <span>·</span> INNINGS {match?.innings ?? 1}</div><ConnectionStatus status={connection} /></div>
    <div className="score-main"><div className="score-team">{match?.homeTeam ?? 'Home'}</div><div className="score-total" aria-live="polite"><strong>{match?.runs ?? 0}<small>/</small>{match?.wickets ?? 0}</strong><span>{match?.overs ?? '0.0'} overs</span></div><div className="score-team away">{match?.awayTeam ?? 'Away'}</div></div>
    <div className="score-stats"><div><span>RUN RATE</span><b>{Number(match?.runRate ?? 0).toFixed(2)}</b></div><div><span>LEGAL BALLS</span><b>{match?.legalBalls ?? 0}</b></div><div><span>INNINGS</span><b>{match?.innings ?? 1}</b></div></div>
  </section>;
}
