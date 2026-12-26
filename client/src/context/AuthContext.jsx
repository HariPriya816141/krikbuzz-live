import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../services/api.js';

const AuthContext = createContext(null);
const storageKey = 'krikbuzz-session';

function readSession() {
  try { return JSON.parse(localStorage.getItem(storageKey)) ?? null; }
  catch { return null; }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(readSession);

  useEffect(() => {
    const clearExpiredSession = () => {
      localStorage.removeItem(storageKey);
      setSession(null);
    };
    window.addEventListener('krikbuzz:unauthorized', clearExpiredSession);
    return () => window.removeEventListener('krikbuzz:unauthorized', clearExpiredSession);
  }, []);

  async function authenticate(path, details) {
    const result = await apiRequest(path, { method: 'POST', body: details });
    const nextSession = { token: result.token, user: result.user };
    localStorage.setItem(storageKey, JSON.stringify(nextSession));
    setSession(nextSession);
    return result.user;
  }

  const value = useMemo(() => ({
    user: session?.user ?? null,
    token: session?.token ?? null,
    login: details => authenticate('/auth/login', details),
    signup: details => authenticate('/auth/signup', details),
    logout() { localStorage.removeItem(storageKey); setSession(null); }
  }), [session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
