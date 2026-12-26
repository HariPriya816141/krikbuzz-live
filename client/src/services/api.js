const apiBase = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

export async function apiRequest(path, { method = 'GET', body, token, signal } = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    signal,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && token) window.dispatchEvent(new Event('krikbuzz:unauthorized'));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

export { apiBase };
