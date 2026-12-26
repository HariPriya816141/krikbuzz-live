import { Link, useParams } from 'react-router-dom';
import AskMatch from '../components/AskMatch.jsx';
import BallFeed from '../components/BallFeed.jsx';
import FanChat from '../components/FanChat.jsx';
import Leaderboard from '../components/Leaderboard.jsx';
import Loading from '../components/Loading.jsx';
import PredictionPanel from '../components/PredictionPanel.jsx';
import Scoreboard from '../components/Scoreboard.jsx';
import { useMatchLive } from '../hooks/useMatchLive.js';

export default function MatchCentre() {
  const { id = 'demo' } = useParams();
  const live = useMatchLive(id);

  if (live.loadingMatch && !live.match) return <main className="page-wrap"><Loading label="Opening the match centre" /></main>;
  if (live.error && !live.match) return <main className="page-wrap"><div className="notice error-text" role="alert">Match unavailable: {live.error}<p><Link to="/">Back to matches</Link></p></div></main>;
  return <main className="match-page">
    {live.error && <div className="notice error-text" role="status">Some live data could not be refreshed: {live.error}</div>}
    <div className="match-breadcrumb"><Link to="/">Matches</Link><span>/</span><span>Live centre</span></div>
    <Scoreboard match={live.match} connection={live.connection} />
    <div className="match-layout"><div className="main-column"><BallFeed balls={live.balls} /><AskMatch matchId={id} /></div><aside className="side-column"><PredictionPanel match={live.match} balls={live.balls} /><Leaderboard entries={live.leaderboard} /><FanChat matchId={id} messages={live.chatMessages} addMessage={live.addChatMessage} connection={live.connection} /></aside></div>
  </main>;
}
