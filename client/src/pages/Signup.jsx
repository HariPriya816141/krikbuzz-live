import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function Signup() {
  const { user, signup } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/match/demo" replace />;
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { await signup(form); navigate('/match/demo', { replace: true }); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <main className="auth-page"><div className="auth-aside"><span className="eyebrow">YOUR SEAT IS OPEN</span><h1>Make the<br />match yours.</h1><p>Predict the next over. Join the conversation.</p></div><section className="auth-card"><span className="eyebrow">JOIN THE CROWD</span><h2>Create account</h2><p>One account gets you into every moment.</p><form onSubmit={submit} className="form-stack"><label>Your name<input autoComplete="name" maxLength={80} required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label><label>Email address<input type="email" autoComplete="email" required value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} /></label><label>Password<input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} /><small>At least 8 characters.</small></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="button full-button" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button></form><p className="auth-switch">Already a member? <Link to="/login">Log in</Link></p></section></main>;
}
