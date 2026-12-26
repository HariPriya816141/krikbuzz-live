import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';

function timeLabel(timestamp) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(timestamp));
}

export default function FanChat({ matchId, messages, addMessage, connection }) {
  const { user, token } = useAuth();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }); }, [messages.length]);

  async function submit(event) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const result = await apiRequest(`/matches/${matchId}/chat`, { method: 'POST', token, body: { text } });
      addMessage(result.message);
      setText('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <section className="panel chat-panel">
    <div className="section-heading"><div><span className="eyebrow">FAN ZONE</span><h2>Match chat</h2></div><span className={`chat-live ${connection === 'connected' ? '' : 'chat-offline'}`}><i />{connection === 'connected' ? 'LIVE' : 'OFFLINE'}</span></div>
    <div className="chat-messages" ref={listRef} aria-live="polite">{messages.length ? messages.slice(-50).map((message, index) => <article className="chat-message" key={`${message.timestamp}-${index}`}><span className="avatar">{message.user?.slice(0, 1)?.toUpperCase() || 'F'}</span><div><div className="chat-byline"><b>{message.user || 'Fan'}</b><time>{timeLabel(message.timestamp)}</time></div><p>{message.text}</p></div></article>) : <div className="compact-empty">The conversation starts here. Keep it spirited and respectful.</div>}</div>
    {!user ? <div className="chat-signin">Log in to join the conversation.</div> : user.role !== 'fan' ? <div className="chat-signin">Chat is available to fan accounts.</div> : <form className="chat-form" onSubmit={submit}><label className="sr-only" htmlFor="chat-text">Write a message</label><input id="chat-text" value={text} onChange={event => setText(event.target.value)} maxLength={500} placeholder="Say something about the match…" disabled={busy} /><button className="send-button" disabled={busy || !text.trim()} aria-label="Send message">{busy ? '…' : '↑'}</button></form>}
    {error && <p className="feedback error-text" role="alert">{error}</p>}
    <p className="chat-footnote">Messages are moderated · 5 messages per 10 seconds</p>
  </section>;
}
