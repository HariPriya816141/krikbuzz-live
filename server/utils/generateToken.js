import jwt from 'jsonwebtoken';

export function generateToken(user, secret) {
  return jwt.sign({ sub: user.id, role: user.role }, secret, { expiresIn: '7d' });
}
