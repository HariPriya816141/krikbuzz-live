import { useEffect, useState } from 'react';
import MatchCard from '../components/MatchCard.jsx';
import Loading from '../components/Loading.jsx';
import { apiRequest } from '../services/api.js';

export default function Home() {
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    apiRequest('/matches').then(result => { if (active) setMatches(result.matches ?? []); })
      .catch(failure => { if (active) setError(failure.message); })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  return <main>
    <section className="home-hero"><div className="hero-copy"><span className="eyebrow"><i className="green-dot" /> THE GAME, IN THE MOMENT</span><h1>Every ball has<br /><em>a story.</em></h1><p>Follow the match as it happens. Make your call. Be part of the crowd.</p><a className="button hero-button" href="#live-matches">Follow the live match <span>↓</span></a></div><div className="hero-art" aria-hidden="true"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="pitch-line" /><div className="cricket-ball"><span /></div><div className="art-caption">LIVE<br />CRICKET</div></div><div className="hero-index">01 <span>/</span> LIVE NOW</div></section>
    <section className="match-discovery" id="live-matches"><div className="section-heading discovery-heading"><div><span className="eyebrow">ON THE FIELD</span><h2>Live match</h2></div><span className="live-tag"><i /> UPDATING LIVE</span></div>
      {loading ? <Loading label="Finding the live match" /> : error ? <div className="notice error-text" role="alert">Could not load matches: {error}</div> : matches.length ? <div className="match-grid">{matches.map(match => <MatchCard key={match._id} match={match} />)}</div> : <div className="empty-state panel"><b>No matches are available</b><p>The match centre will appear here when the backend has a match ready.</p></div>}
    </section>
  </main>;
}
