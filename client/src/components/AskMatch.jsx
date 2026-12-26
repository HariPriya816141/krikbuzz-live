import { useState } from 'react';
import { apiRequest } from '../services/api.js';

const suggestions = ['What is the current score?', 'How many wickets have fallen?', 'What is the current run rate?', 'What happened in the last over?', 'How many sixes have been hit?'];

export default function AskMatch({ matchId }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function ask(nextQuestion = question) {
    if (!nextQuestion.trim() || busy) return;
    setQuestion(nextQuestion); setBusy(true); setAnswer(''); setError('');
    try {
      const result = await apiRequest(`/matches/${matchId}/ask`, { method: 'POST', body: { question: nextQuestion } });
      setAnswer(result.answer);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <section className="panel ask-panel">
    <div className="section-heading"><div><span className="eyebrow">MATCH INTELLIGENCE</span><h2>Ask the Match</h2></div><span className="ask-mark">✳</span></div>
    <p className="panel-hint">Get an answer grounded in the deliveries recorded so far.</p>
    <form className="ask-form" onSubmit={event => { event.preventDefault(); void ask(); }}><label className="sr-only" htmlFor="match-question">Ask a match question</label><input id="match-question" value={question} maxLength={300} onChange={event => setQuestion(event.target.value)} placeholder="Ask about the score, overs, or a delivery…" /><button className="button" disabled={busy || !question.trim()}>{busy ? 'Thinking…' : 'Ask'}</button></form>
    <div className="suggestions" aria-label="Suggested questions">{suggestions.map(item => <button key={item} onClick={() => void ask(item)} disabled={busy}>{item}</button>)}</div>
    {answer && <div className="answer-box" role="status"><span>ANSWER</span><p>{answer}</p></div>}
    {error && <p className="feedback error-text" role="alert">{error}</p>}
  </section>;
}
