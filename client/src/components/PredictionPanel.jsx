import { useEffect, useState } from 'react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';

const buckets = ['0-5', '6-10', '11+'];

export default function PredictionPanel({ match, balls }) {
  const { user, token } = useAuth();
  const [bucket, setBucket] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState(null);
  const innings = match?.innings ?? 1;
  const legalBalls = match?.legalBalls ?? 0;
  const nextOver = Math.floor(legalBalls / 6) + 1;
  const overStarted = balls.some(ball => ball.innings === innings && ball.over === nextOver);

  useEffect(() => {
    setStatus(''); setBucket(''); setExisting(null);
    if (!user || !match?._id) return;
    const controller = new AbortController();
    apiRequest(`/matches/${match._id}/predictions?innings=${innings}&over=${nextOver}`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setExisting(result.prediction); })
      .catch(error => { if (!controller.signal.aborted) setStatus(`Could not check your existing prediction: ${error.message}`); });
    return () => controller.abort();
  }, [innings, nextOver, match?._id, token, user]);

  async function submit(event) {
    event.preventDefault();
    if (!bucket) return setStatus('Choose a run range first.');
    setBusy(true);
    setStatus('');
    try {
      const result = await apiRequest(`/matches/${match._id}/predictions`, { method: 'POST', token, body: { innings, over: nextOver, bucket } });
      setExisting(result.prediction);
      setStatus(`Pick saved: ${bucket} runs for over ${nextOver}.`);
      setBucket('');
    } catch (error) { setStatus(error.message); }
    finally { setBusy(false); }
  }

  return <section className="panel prediction-panel">
    <div className="section-heading"><div><span className="eyebrow">MAKE YOUR CALL</span><h2>Next over</h2></div><span className="prediction-over">OV {String(nextOver).padStart(2, '0')}</span></div>
    {!user ? <div className="compact-empty">Log in as a fan to predict the next over.</div> : user.role !== 'fan' ? <div className="compact-empty">Predictions are available to fan accounts.</div> : existing ? <div className="locked-note"><span>{existing.status === 'scored' ? '✓' : '🔒'}</span><div><b>Your pick: {existing.bucket} runs</b><small>{existing.status === 'scored' ? `Scored · ${existing.points} points` : `Over ${existing.over} · ${existing.status}`}</small></div></div> : overStarted ? <div className="locked-note"><span>🔒</span><div><b>Predictions locked</b><small>This over has already started.</small></div></div> : <form onSubmit={submit}>
      <p className="panel-hint">How many runs will be scored in over {nextOver}?</p>
      <div className="bucket-options">{buckets.map(option => <button type="button" key={option} className={`bucket ${bucket === option ? 'selected' : ''}`} aria-pressed={bucket === option} onClick={() => setBucket(option)}>{option}<small>runs</small></button>)}</div>
      <button className="button full-button" disabled={busy || !bucket}>{busy ? 'Saving pick…' : 'Lock in prediction'}</button>
    </form>}
    {status && <p className="feedback" role="status">{status}</p>}
  </section>;
}
