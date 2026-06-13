const { WebSocketServer } = require('ws');
const { MessageTypes, AgentStages } = require('../../shared/protocol');
const { AccountModel, CredentialModel, AgentModel, TaskModel, RotationModel, RotationLogModel } = require('./db');
const logger = require('./logger');

const agentClients = new Map();
const webClients = new Set();

function setupWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, 'http://localhost');
    logger.info(`WS upgrade: ${url.pathname} from ${request.socket.remoteAddress}`);

    // Only handle WebSocket upgrades on / or /ws
    if (url.pathname !== '/' && url.pathname !== '/ws') {
      logger.warn(`WS upgrade rejected: bad path ${url.pathname}`);
      socket.destroy();
      return;
    }

    // Handle upgrade failure — destroy socket if no callback within 8s
    let upgraded = false;
    const upgradeTimer = setTimeout(() => {
      if (!upgraded && !socket.destroyed) {
        logger.warn(`WS upgrade timed out for ${url.pathname}`);
        socket.destroy();
      }
    }, 8000);

    wss.handleUpgrade(request, socket, head, (ws) => {
      upgraded = true;
      clearTimeout(upgradeTimer);
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', payload: { message: 'Invalid JSON' } }); }
      handleMessage(ws, msg);
    });

    ws.on('close', () => {
      // Remove from agent clients
      for (const [nodeId, clientWs] of agentClients.entries()) {
        if (clientWs === ws) {
          agentClients.delete(nodeId);
          AgentModel.setOffline(nodeId);
          logger.info(`Agent disconnected: ${nodeId}`);
          broadcastToWeb({ type: 'AGENT_OFFLINE', payload: { node_id: nodeId } });
          return;
        }
      }
      // Remove from web clients
      webClients.delete(ws);
    });

    ws.on('error', () => {});
  });

  const interval = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);

  wss.on('close', () => clearInterval(interval));
}

function handleMessage(ws, msg) {
  switch (msg.type) {
    case MessageTypes.AGENT_REGISTER:
      return handleRegister(ws, msg.payload);
    case MessageTypes.AGENT_HEARTBEAT:
      return handleHeartbeat(ws, msg.payload);
    case MessageTypes.TASK_RESULT:
      return handleTaskResult(ws, msg.payload);
    case MessageTypes.CREDENTIAL_EXPIRED:
      return handleCredentialExpired(ws, msg.payload);
    case MessageTypes.AGENT_SCREENSHOT:
      return handleAgentScreenshot(ws, msg.payload);
    case MessageTypes.ROTATION_NEXT:
      return handleRotationNext(ws, msg.payload);
    case MessageTypes.CLEAR_CACHE:
      return handleClearCache(ws, msg.payload);
    case MessageTypes.STUCK_DETECTED:
      return handleStuckDetected(ws, msg.payload);
    default:
      // Unknown type — might be a web client connecting; just treat as web
      webClients.add(ws);
  }
}

function handleRegister(ws, payload) {
  const { node_id, node_name, ip_address, proxy, static_mode, group_id, platform, platform_version, max_instances } = payload;
  if (!node_id) return send(ws, { type: 'error', payload: { message: 'node_id required' } });
  const agent = AgentModel.register({ node_id, node_name, ip_address, proxy, static_mode, group_id, platform, platform_version, max_instances: max_instances || 1 });
  agentClients.set(node_id, ws);
  ws.nodeId = node_id;
  send(ws, { type: 'registered', payload: { node_id: agent.node_id } });
  processPendingTasks(ws, node_id);
  broadcastToWeb({ type: 'AGENT_ONLINE', payload: { node_id, node_name, ip_address, platform, max_instances: agent.max_instances } });
  logger.info(`Agent registered: ${node_name} (${node_id}) ${platform || ''} instances=${agent.max_instances}`);
}

function handleHeartbeat(ws, payload) {
  const { node_id, cpu_usage, memory_usage } = payload;
  if (!node_id) return;
  AgentModel.heartbeat(node_id, { cpu_usage, memory_usage });
}

function handleTaskResult(ws, payload) {
  const { task_id, stage, success, error_message } = payload;
  const task = TaskModel.getById(task_id);
  if (!task) return;

  // Broadcast progress to all web clients
  broadcastToWeb({
    type: MessageTypes.TASK_PROGRESS,
    payload: { task_id, account_id: task.account_id, stage, success, error_message, earnings: payload.earnings || 0, timestamp: new Date().toISOString() },
  });

  if (stage === AgentStages.STAGE_4_SUCCESS) {
    TaskModel.updateStatus(task_id, 'SUCCESS');
    AccountModel.releaseNode(task.account_id);
    AgentModel.setStatus(task.node_id, 'ONLINE');
    AccountModel.addMatchResult(task.account_id, payload.earnings || 0);
    logger.info(`Task SUCCESS: ${task_id.slice(0,8)} account=${task.account_id.slice(0,8)}`);

    // Check for rotation auto-dispatch
    tryAutoRotate(task.node_id, task.account_id, task_id, ws);
  } else if (stage === AgentStages.STAGE_4_FAILED) {
    TaskModel.updateStatus(task_id, 'FAILED', error_message);
    AccountModel.releaseNode(task.account_id);
    AgentModel.setStatus(task.node_id, 'ONLINE');
    logger.warn(`Task FAILED: ${task_id.slice(0,8)} reason=${error_message}`);
  } else if (stage === AgentStages.SCRIPT_LOG) {
    logger.info(`[Script ${task_id.slice(0,8)}] ${payload.message || error_message || ''}`);
  } else {
    TaskModel.updateStatus(task_id, 'IN_PROGRESS');
  }
}

function handleCredentialExpired(ws, payload) {
  const { account_id, error_message } = payload;
  AccountModel.setExpired(account_id);
  const tasks = TaskModel.getByNode(ws.nodeId);
  for (const task of tasks) {
    if (task.account_id === account_id) {
      TaskModel.updateStatus(task.task_id, 'FAILED', error_message || 'Credentials expired');
    }
  }
  logger.warn(`Credential expired: ${account_id.slice(0,8)}`);
}

function isWithinSchedule(rotation) {
  const d = new Date();
  const day = d.getDay();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const timeStr = `${String(hours).padStart(2,'0')}:${String(minutes).padStart(2,'0')}`;
  if (rotation.schedule_days && rotation.schedule_days.length > 0) {
    if (!rotation.schedule_days.includes(day)) return false;
  }
  if (rotation.schedule_start && rotation.schedule_end) {
    if (timeStr < rotation.schedule_start || timeStr >= rotation.schedule_end) return false;
  }
  return true;
}

function tryAutoRotate(nodeId, completedAccountId, completedTaskId, agentWs) {
  const rotations = RotationModel.getByNode(nodeId);
  for (const rotation of rotations) {
    if (!rotation.enabled) continue;
    if (!isWithinSchedule(rotation)) {
      logger.info(`Rotation ${rotation.name}: outside schedule, pausing`);
      RotationModel.update(rotation.rotation_id, { enabled: false });
      broadcastToWeb({ type: 'ROTATION_PAUSED', payload: { rotation_id: rotation.rotation_id, reason: 'outside_schedule' } });
      continue;
    }
    if (rotation.account_ids.length < 2) continue;

    RotationLogModel.recordMatch(rotation.rotation_id, nodeId, completedAccountId);
    const matchCount = RotationLogModel.getMatchCount(rotation.rotation_id, completedAccountId);

    if (matchCount >= rotation.max_matches) {
      // Advance to next account
      const nextAccountId = RotationModel.advanceIndex(rotation.rotation_id);
      if (!nextAccountId) return;

      const nextAccount = AccountModel.getById(nextAccountId);
      if (!nextAccount) return;

      const cred = CredentialModel.getByAccount(nextAccountId);
      if (!cred) {
        logger.warn(`Rotation ${rotation.rotation_id.slice(0,8)}: no credentials for ${nextAccountId.slice(0,8)}`);
        return;
      }

      // Generate random idle seconds
      const idleSec = rotation.idle_min_sec + Math.floor(Math.random() * (rotation.idle_max_sec - rotation.idle_min_sec + 1));

      logger.info(`Rotation: advance ${completedAccountId.slice(0,8)} -> ${nextAccountId.slice(0,8)} on ${nodeId} (idle ${idleSec}s)`);

      // Send rotation command to agent instead of dispatching immediately
      const platform = nextAccount.login_platform || 'Garena';
      const command = {
        type: MessageTypes.ROTATION_NEXT,
        payload: {
          task_id: require('uuid').v4(),
          account_id: nextAccountId,
          in_game_name: nextAccount.in_game_name,
          script_name: 'farm.js',
          map: 'zero_dam',
          difficulty: '普通模式',
          mission: null,
          loot_strategy: null,
          max_risk: null,
          credential: {
            storage_type: cred.storage_type,
            target_path: cred.target_path,
            credential_blob: cred.credential_blob,
          },
          launcher: {
            path: getLauncherPath(platform),
            args: ['--silent'],
          },
          login_platform: platform,
          timeout_ms: 120000,
          idle_before_ms: idleSec * 1000,
          clear_cache: true,
          rotation_id: rotation.rotation_id,
        },
      };

      if (agentWs && agentWs.readyState === 1) {
        agentWs.send(JSON.stringify(command));
      } else {
        const ws = agentClients.get(nodeId);
        if (ws) send(ws, command);
      }

      broadcastToWeb({
        type: 'ROTATION_ADVANCE',
        payload: { rotation_id: rotation.rotation_id, node_id: nodeId, from_account: completedAccountId, to_account: nextAccountId, idle_seconds: idleSec },
      });

      RotationModel.update(rotation.rotation_id, { enabled: true });
      logger.info(`Rotation ${rotation.rotation_id.slice(0,8)}: advanced to ${nextAccount.in_game_name} (${nextAccountId.slice(0,8)})`);
    }
  }
}

function handleRotationNext(ws, payload) {
  const { rotation_id, node_id, account_id, stage } = payload;
  logger.info(`Rotation ${rotation_id ? rotation_id.slice(0,8) : '?'} stage=${stage} account=${account_id ? account_id.slice(0,8) : '?'}`);
  broadcastToWeb({ type: 'ROTATION_PROGRESS', payload });
}

function handleClearCache(ws, payload) {
  const { node_id, result } = payload;
  logger.info(`Cache cleared on ${node_id}: ${result || 'ok'}`);
  broadcastToWeb({ type: 'CLEAR_CACHE_RESULT', payload: { node_id, result } });
}

function handleStuckDetected(ws, payload) {
  const { node_id, task_id, action } = payload;
  logger.warn(`Stuck detected on ${node_id} task=${task_id ? task_id.slice(0,8) : '?'} action=${action}`);
  broadcastToWeb({ type: 'STUCK_DETECTED', payload: { node_id, task_id, action } });
}

function handleAgentScreenshot(ws, payload) {
  const { node_id, screenshot, timestamp } = payload;
  if (node_id && screenshot) {
    AgentModel.setScreenshot(node_id, screenshot);
    broadcastToWeb({ type: MessageTypes.AGENT_SCREENSHOT, payload: { node_id, screenshot, timestamp } });
  }
}

function processPendingTasks(ws, nodeId) {
  const pending = TaskModel.getByNode(nodeId);
  for (const task of pending) {
    if (task.status === 'PENDING' || task.status === 'IN_PROGRESS') {
      dispatchTask(ws, task);
    }
  }
}

function getLauncherPath(platform) {
  const map = {
    'Garena': 'C:\\Program Files\\Garena\\Games\\DeltaForce\\launcher.exe',
    'Level Infinite': 'C:\\Program Files\\Level Infinite\\DeltaForce\\launcher.exe',
    'Steam': 'C:\\Program Files (x86)\\Steam\\steam.exe',
    'Epic Games': 'C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win32\\EpicGamesLauncher.exe',
  };
  return map[platform] || map['Garena'];
}

function dispatchTask(ws, task) {
  const cred = CredentialModel.getByAccount(task.account_id);
  const account = AccountModel.getById(task.account_id);
  const platform = (account && account.login_platform) || 'Garena';

  const scriptConfig = task.script_name ? {
    map: task.map || 'zero_dam',
    difficulty: task.difficulty || '普通模式',
    mission: task.mission || null,
    loot_strategy: task.loot_strategy || null,
    max_risk: task.max_risk || null,
  } : {};

  const command = {
    type: MessageTypes.INJECT_AND_LAUNCH,
    payload: {
      task_id: task.task_id,
      account_id: task.account_id,
      script_name: task.script_name,
      ...scriptConfig,
      credential: cred ? {
        storage_type: cred.storage_type,
        target_path: cred.target_path,
        credential_blob: cred.credential_blob,
      } : null,
      launcher: {
        path: getLauncherPath(platform),
        args: ['--silent'],
      },
      login_platform: platform,
      timeout_ms: 120000,
      anti_stuck_enabled: true,
      random_idle_enabled: true,
      idle_min_sec: 180,
      idle_max_sec: 480,
    },
  };

  send(ws, command);
  TaskModel.updateStatus(task.task_id, 'IN_PROGRESS');
  broadcastToWeb({ type: MessageTypes.TASK_PROGRESS, payload: { task_id: task.task_id, stage: 'DISPATCHED', success: true } });
  logger.info(`Dispatched task ${task.task_id.slice(0,8)} to ${task.node_id}`);
}

function send(ws, data) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(data));
  }
}

function sendToAgent(nodeId, data) {
  const ws = agentClients.get(nodeId);
  if (ws) send(ws, data);
}

function dispatchTaskToAgent(task) {
  const ws = agentClients.get(task.node_id);
  if (ws) {
    dispatchTask(ws, task);
    return true;
  }
  return false;
}

function broadcastToWeb(data) {
  const msg = JSON.stringify(data);
  for (const ws of webClients) {
    if (ws.readyState === 1) {
      ws.send(msg);
    }
  }
}

module.exports = { setupWebSocket, sendToAgent, dispatchTaskToAgent, broadcastToWeb };
