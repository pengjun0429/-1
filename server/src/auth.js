const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const logger = require('./logger');

const JWT_SECRET = process.env.JWT_SECRET || (() => {
  logger.warn('[Auth] JWT_SECRET not set — using random secret. Tokens will be invalidated on server restart. Set JWT_SECRET in .env for stable tokens.');
  return crypto.randomBytes(32).toString('hex');
})();
const JWT_EXPIRES = process.env.JWT_EXPIRES || '24h';

const API_TOKEN = process.env.API_TOKEN || (() => {
  logger.info('[Auth] API_TOKEN not set — generated random token');
  return crypto.randomBytes(16).toString('hex');
})();

function generateToken(username, role = 'user', user_id = null) {
  return jwt.sign({ username, role, user_id }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

function authMiddleware(req, res, next) {
  const publicPaths = ['/api/auth/login', '/api/auth/register', '/api/auth/setup', '/api/health'];
  if (publicPaths.includes(req.path)) return next();

  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({ error: 'Missing authorization header' });
  }

  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    const decoded = verifyToken(token);
    if (decoded) {
      req.user = decoded;
      return next();
    }
  }

  if (authHeader === `Bearer ${API_TOKEN}`) {
    req.user = { username: 'api-token', role: 'admin', user_id: null };
    return next();
  }

  return res.status(403).json({ error: 'Invalid or expired token' });
}

function requireAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') return next();
  return res.status(403).json({ error: '管理員專用功能' });
}

function generateFirstRunToken() {
  const token = generateToken('admin');
  logger.info(`[Auth] Default admin token: ${token}`);
  logger.info(`[Auth] API token: ${API_TOKEN}`);
  return { jwt: token, api_token: API_TOKEN };
}

module.exports = { generateToken, verifyToken, authMiddleware, requireAdmin, generateFirstRunToken, JWT_SECRET, API_TOKEN };
