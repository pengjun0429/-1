const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { UserModel } = require('../db');
const { generateToken } = require('../auth');
const logger = require('../logger');

const router = Router();

const INVITE_CODE = process.env.INVITE_CODE || 'DELTA_INVITE_2026';

router.post('/register', (req, res) => {
  const { username, password, invite_code } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  if (username.length < 3) return res.status(400).json({ error: 'Username must be at least 3 characters' });
  if (password.length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters' });
  if (!invite_code || invite_code !== INVITE_CODE)
    return res.status(403).json({ error: '無效的邀請碼' });

  const existing = UserModel.getByUsername(username);
  if (existing) return res.status(409).json({ error: 'Username already exists' });

  const hash = bcrypt.hashSync(password, 10);
  const user = UserModel.create({ username, password_hash: hash, role: 'user' });
  const token = generateToken(username, 'user', user.user_id);
  logger.info(`New user registered: ${username}`);
  res.json({ token, username, role: user.role, user_id: user.user_id });
});

router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  const user = UserModel.getByUsername(username);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  if (bcrypt.compareSync(password, user.password_hash)) {
    const token = generateToken(username, user.role, user.user_id);
    logger.info(`User ${username} logged in`);
    return res.json({ token, username, role: user.role, user_id: user.user_id });
  }

  res.status(401).json({ error: 'Invalid credentials' });
});

router.post('/setup', (req, res) => {
  const existing = UserModel.list();
  if (existing.length > 0) return res.status(409).json({ error: 'Already initialized' });

  const { username = 'admin', password = 'admin123' } = req.body;
  const hash = bcrypt.hashSync(password, 10);
  const user = UserModel.create({ username, password_hash: hash, role: 'admin' });
  const token = generateToken(username, 'admin', user.user_id);
  logger.info(`First-run setup: user ${username} created`);
  res.json({ token, username, role: user.role, user_id: user.user_id });
});

router.get('/me', (req, res) => {
  const { API_TOKEN } = require('../auth');
  const serverUrl = process.env.SERVER_URL || '';
  res.json({
    username: req.user.username,
    role: req.user.role,
    api_token: API_TOKEN,
    server_url: serverUrl || (req.protocol + '://' + req.get('host')),
  });
});

module.exports = router;
