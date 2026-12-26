import jwt from 'jsonwebtoken';
import User from '../models/User.js';

export function requireAuth(jwtSecret) {
  return async (req, res, next) => {
    try {
      const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
      if (!match) return res.status(401).json({ error: 'Authentication required.' });
      const claims = jwt.verify(match[1], jwtSecret);
      const user = await User.findById(claims.sub);
      if (!user) return res.status(401).json({ error: 'Authentication required.' });
      req.user = user;
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }
  };
}

export function requireRole(role) {
  return (req, res, next) => req.user?.role === role ? next() : res.status(403).json({ error: 'Forbidden.' });
}
