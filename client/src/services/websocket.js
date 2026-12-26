function getWebsocketBase() {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  const apiUrl = new URL(import.meta.env.VITE_API_URL || '/api', window.location.href);
  apiUrl.protocol = apiUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  apiUrl.pathname = `${apiUrl.pathname.replace(/\/?api\/?$/, '').replace(/\/$/, '')}/ws`;
  apiUrl.search = '';
  return apiUrl.toString();
}

export function connectMatchSocket({ matchId, since, onMessage, onStatus }) {
  let socket;
  let stopped = false;
  let retryCount = 0;
  let retryTimer;
  let pollTimer;

  function connect() {
    if (stopped) return;
    const url = new URL(getWebsocketBase(), window.location.href);
    url.searchParams.set('matchId', matchId);
    url.searchParams.set('since', String(since()));
    onStatus(retryCount ? 'reconnecting' : 'connecting');
    socket = new WebSocket(url);
    socket.onopen = () => { retryCount = 0; onStatus('connected'); };
    socket.onmessage = event => {
      try { onMessage(JSON.parse(event.data)); }
      catch { /* Ignore malformed frames without dropping a healthy connection. */ }
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      if (stopped) return;
      onStatus('reconnecting');
      retryCount += 1;
      retryTimer = setTimeout(connect, Math.min(1000 * 2 ** Math.min(retryCount - 1, 5), 30000));
    };
  }

  // This asks the hook to fill a possible sequence gap while the socket is still connected.
  pollTimer = setInterval(() => {
    if (!stopped && socket?.readyState === WebSocket.OPEN) onMessage({ type: 'catch_up' });
  }, 15000);
  connect();
  return { close() { stopped = true; clearTimeout(retryTimer); clearInterval(pollTimer); socket?.close(); } };
}
