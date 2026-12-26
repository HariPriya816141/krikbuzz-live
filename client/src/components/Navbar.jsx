import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function Navbar() {
  const { user, logout } = useAuth();
  return <header className="topbar">
    <Link className="brand" to="/" aria-label="Krikbuzz Live home"><span className="brand-mark">K</span><span>KRIKBUZZ <b>LIVE</b></span></Link>
    <nav aria-label="Main navigation" className="main-nav"><NavLink to="/">Matches</NavLink><NavLink to="/match/demo">Live centre</NavLink></nav>
    <div className="account-nav">{user ? <><span className="user-chip">{user.name}</span><button className="quiet-button" onClick={logout}>Sign out</button></> : <><Link className="quiet-button" to="/login">Log in</Link><Link className="button button-small" to="/signup">Join free</Link></>}</div>
  </header>;
}
