import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import { generateToken } from '../utils/generateToken.js';
import { validEmail, validPassword } from '../utils/validators.js';

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

export function createAuthController({ jwtSecret }) {
  async function signup(req, res, next) {
    try {
      const { email, password, name } = req.body ?? {};
      if (!validEmail(email) || !validPassword(password) || typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
        return res.status(400).json({ error: 'Provide a valid name, email, and password of at least 8 characters.' });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (await User.exists({ email: normalizedEmail })) return res.status(409).json({ error: 'An account with this email already exists.' });
      const user = await User.create({ name: name.trim(), email: normalizedEmail, passwordHash: await bcrypt.hash(password, 12), role: 'fan' });
      return res.status(201).json({ token: generateToken(user, jwtSecret), user: publicUser(user) });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ error: 'An account with this email already exists.' });
      return next(error);
    }
  }

  async function login(req, res, next) {
    try {
      const { email, password } = req.body ?? {};
      if (!validEmail(email) || typeof password !== 'string') return res.status(400).json({ error: 'A valid email and password are required.' });
      const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+passwordHash');
      if (!user || !(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ error: 'Email or password is incorrect.' });
      return res.json({ token: generateToken(user, jwtSecret), user: publicUser(user) });
    } catch (error) {
      return next(error);
    }
  }

  return { signup, login };
}
