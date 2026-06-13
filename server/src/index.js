const express = require('express');
const http = require('http');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');
const { setupWebSocket } = require('./ws-handler');
const { authMiddleware, generateFirstRunToken } = require('./auth');
const { UserModel, TaskModel, AgentModel } = require('./db');
const logger = require('./logger');

const accountsRouter = require('./routes/accounts');
const agentsRouter = require('./routes/agents');
const tasksRouter = require('./routes/tasks');
const authRouter = require('./routes/auth');
const rotationsRouter = require('./routes/rotations');
const statsRouter = require('./routes/stats');

const app = express();
const server = http.createServer(app);

app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiter for auth endpoints (5 attempts per minute per IP)
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { error: 'Too many attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Public routes (no auth required) with rate limiting
app.use('/api/auth', authLimiter, authRouter);
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), version: '2.0.0' });
});
app.get('/ws', (req, res) => {
  res.status(400).json({
    error: '需要 WebSocket 協定',
    hint: '請使用 ws:// 或 wss:// 連線，不要用 http://',
  });
});
app.use('/api/web', express.static(path.join(__dirname, '..', '..', 'web')));
app.get('/', (req, res) => res.redirect('/api/web/'));

// Download agent zip (no auth required so anyone can download)
const archiver = require('archiver');
const fs = require('fs');
const os = require('os');
const agentDir = path.join(__dirname, '..', '..', 'agent');
app.get('/api/download-agent', async (req, res) => {
  try {
    const agentExists = fs.existsSync(agentDir);
    if (!agentExists) {
      return res.status(404).json({ error: 'Agent 目錄不存在', path: agentDir });
    }
    const tmpZip = path.join(os.tmpdir(), `agent-${Date.now()}.zip`);
    const output = fs.createWriteStream(tmpZip);
    const archive = new archiver.ZipArchive();
    await new Promise((resolve, reject) => {
      output.on('close', resolve);
      archive.on('error', reject);
      archive.pipe(output);
      archive.directory(agentDir, false);
      archive.finalize().catch(reject);
    });
    res.download(tmpZip, 'delta-agent.zip', () => {
      try { fs.unlinkSync(tmpZip); } catch (e) {}
    });
  } catch (e) {
    res.status(500).json({ error: '打包失敗', detail: e.message });
  }
});

// Auth middleware for API routes
app.use('/api', authMiddleware);

// Protected API routes
app.use('/api/accounts', accountsRouter);
app.use('/api/agents', agentsRouter);
app.use('/api/tasks', tasksRouter);
app.use('/api/rotations', rotationsRouter);
app.use('/api/stats', statsRouter);

// Initialization
const users = UserModel.list();
if (users.length === 0) {
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync('lun3721', 10);
  UserModel.create({ username: 'lun', password_hash: hash });
  logger.info('Default admin user created (lun / lun3721)');
}

const tokens = generateFirstRunToken();

// Crash recovery: mark orphaned IN_PROGRESS tasks as FAILED
const recovered = TaskModel.recoverOrphaned();
if (recovered > 0) logger.info(`Crash recovery: ${recovered} tasks marked FAILED`);

// Setup heartbeat checker
setInterval(() => {
  AgentModel.checkHeartbeat();
}, 15000);

// Setup WebSocket
setupWebSocket(server);

const PORT = process.env.PORT || 3721;
server.listen(PORT, () => {
  logger.info(`========================================`);
  logger.info(` Delta Automation Server v2.0`);
  logger.info(` Port:      ${PORT}`);
  logger.info(` Web UI:    http://localhost:${PORT}/api/web/`);
  logger.info(` WS:        ws://0.0.0.0:${PORT}`);
  logger.info(` JWT Token: ${tokens.jwt}`);
  logger.info(` API Token: ${tokens.api_token}`);
  logger.info(`========================================`);
});
