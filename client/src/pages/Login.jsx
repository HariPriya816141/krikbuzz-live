import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/match/demo" replace />;
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { await login(form); navigate(location.state?.from || '/match/demo', { replace: true }); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <main className="auth-page"><div className="auth-aside"><span className="eyebrow">BACK IN THE GAME</span><h1>Stay close<br />to every ball.</h1><p>Your match centre is waiting.</p></div><section className="auth-card"><span className="eyebrow">WELCOME BACK</span><h2>Log in</h2><p>Pick up where the match is.</p><form onSubmit={submit} className="form-stack"><label>Email address<input type="email" autoComplete="email" required value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} /></label><label>Password<input type="password" autoComplete="current-password" required value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} /></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="button full-button" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button></form><p className="auth-switch">New to Krikbuzz? <Link to="/signup">Create an account</Link></p></section></main>;
}
