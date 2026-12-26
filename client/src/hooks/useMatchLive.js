import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../services/api.js';
import { connectMatchSocket } from '../services/websocket.js';

function mergeBalls(current, incoming) {
  const bySequence = new Map(current.map(ball => [ball.seq, ball]));
  for (const ball of incoming) bySequence.set(ball.seq, { ...bySequence.get(ball.seq), ...ball });
  return [...bySequence.values()].sort((a, b) => a.seq - b.seq);
}

function mergeMessages(current, incoming) {
  const byMessage = new Map();
  for (const message of [...current, ...incoming]) {
    byMessage.set(`${message.timestamp}-${message.user}-${message.text}`, message);
  }
  return [...byMessage.values()].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)).slice(-50);
}

export function useMatchLive(matchId) {
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [connection, setConnection] = useState('connecting');
  const [match, setMatch] = useState(null);
  const [loadingMatch, setLoadingMatch] = useState(true);
  const [error, setError] = useState('');
  const lastSequence = useRef(0);
  const hasLiveLeaderboard = useRef(false);
  const generation = useRef(0);

  const refreshMatch = useCallback(async requestGeneration => {
    try {
      const result = await apiRequest(`/matches/${matchId}`);
      if (generation.current === requestGeneration) {
        setMatch(result.match);
        setError('');
      }
    } catch (failure) {
      if (generation.current === requestGeneration) setError(failure.message);
    } finally {
      if (generation.current === requestGeneration) setLoadingMatch(false);
    }
  }, [matchId]);

  const catchUp = useCallback(async requestGeneration => {
    const result = await apiRequest(`/matches/${matchId}/balls?since=${lastSequence.current}`);
    if (generation.current !== requestGeneration) return;
    if (result.balls?.length) {
      setBalls(current => mergeBalls(current, result.balls));
      lastSequence.current = Math.max(lastSequence.current, ...result.balls.map(ball => ball.seq));
    }
  }, [matchId]);

  const reportError = useCallback((failure, requestGeneration) => {
    if (generation.current === requestGeneration && failure?.message) setError(failure.message);
  }, []);

  useEffect(() => {
    const requestGeneration = ++generation.current;
    let active = true;
    lastSequence.current = 0;
    setBalls([]);
    setLeaderboard([]);
    setChatMessages([]);
    setMatch(null);
    setLoadingMatch(true);
    setError('');
    hasLiveLeaderboard.current = false;
    void refreshMatch(requestGeneration);
    apiRequest(`/matches/${matchId}/balls?since=0`).then(result => {
      if (!active) return;
      const ordered = [...(result.balls ?? [])].sort((a, b) => a.seq - b.seq);
      setBalls(current => mergeBalls(current, ordered));
      lastSequence.current = Math.max(lastSequence.current, ...ordered.map(ball => ball.seq));
    }).catch(error => reportError(error, requestGeneration));
    apiRequest(`/matches/${matchId}/leaderboard`).then(result => {
      if (active && !hasLiveLeaderboard.current) setLeaderboard(result.leaderboard ?? []);
    }).catch(error => reportError(error, requestGeneration));
    apiRequest(`/matches/${matchId}/chat`).then(result => active && setChatMessages(current => mergeMessages(current, result.messages ?? []))).catch(error => reportError(error, requestGeneration));

    const connectionHandle = connectMatchSocket({
      matchId,
      since: () => lastSequence.current,
      onStatus: status => active && setConnection(status),
      onMessage: message => {
        if (!active) return;
        if (message.type === 'catch_up') { void catchUp(requestGeneration).catch(error => reportError(error, requestGeneration)); return; }
        if (message.type === 'ball' && message.ball) {
          setBalls(current => mergeBalls(current, [message.ball]));
          const sequence = message.seq ?? message.ball.seq;
          if (sequence === lastSequence.current + 1) lastSequence.current = sequence;
          else if (sequence > lastSequence.current + 1) void catchUp(requestGeneration).catch(error => reportError(error, requestGeneration));
          void refreshMatch(requestGeneration);
        } else if (message.type === 'commentary_update') {
          setBalls(current => current.map(ball => ball.seq === message.seq ? { ...ball, commentary: message.commentary } : ball));
        } else if (message.type === 'leaderboard_update') {
          hasLiveLeaderboard.current = true;
          setLeaderboard(message.leaderboard ?? []);
        } else if (message.type === 'chat_message') setChatMessages(current => mergeMessages(current, [message.message]));
      }
    });
    return () => { active = false; connectionHandle.close(); };
  }, [matchId, catchUp, refreshMatch, reportError]);

  const addChatMessage = useCallback(message => setChatMessages(current => mergeMessages(current, [message])), []);
  return { match, balls, leaderboard, chatMessages, addChatMessage, connection, loadingMatch, error };
}
