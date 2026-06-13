const { WebSocket } = require('ws');
const os = require('os');
const { v4: uuidv4 } = require('uuid');
const { MessageTypes, AgentStages } = require('../../shared/protocol');
const { killProcesses } = require('./process');
const { inject, clearGameCache } = require('./injector');
const { launch } = require('./launcher');
const { runScript, setSendCallback: setScriptSend } = require('./scripts/runner');
const monitor = require('./monitor');
const screenshot = require('./screenshot');
const { getPlatform } = require('./platform');

const SERVER_URL = process.env.SERVER_URL || 'ws://localhost:3721';
const WS_PATH = process.env.WS_PATH || '/ws';
const WS_URL = SERVER_URL.replace(/\/+$/, '') + (WS_PATH.startsWith('/') ? WS_PATH : '/' + WS_PATH);
const NODE_NAME = process.env.NODE_NAME || os.hostname();
const NODE_ID = process.env.NODE_ID || `agent-${uuidv4().slice(0, 8)}`;
const PROXY = process.env.AGENT_PROXY || null;
const STATIC_MODE = process.env.STATIC_MODE === 'true';
const AGENT_GROUP_ID = process.env.AGENT_GROUP_ID || null;
const RECONNECT_DELAY = 5000;
const SCREENSHOT_INTERVAL = 30000;
const MONITOR_INTERVAL = 10000;
const CRASH_DIALOG_CHECK_INTERVAL = 5000;

const MAX_INSTANCES = parseInt(process.env.MAX_INSTANCES || '1', 10);

let ws = null;
let reconnectTimer = null;
let instances = [];
let monitorInterval = null;
let screenshotInterval = null;
let crashDialogInterval = null;
let pendingRotation = null;

function getInstance(index) {
  if (!instances[index]) instances[index] = { taskId: null, rotation: null, scriptAborter: null };
  return instances[index];
}

function findFreeInstance() {
  for (let i = 0; i < MAX_INSTANCES; i++) {
    if (!getInstance(i).taskId) return i;
  }
  return -1;
}

function instanceCount() { return instances.filter(i => i && i.taskId).length; }

function getIpAddress() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return '127.0.0.1';
}

function connect() {
  if (ws) ws.close();
  console.log(`[Agent ${NODE_ID}] Connecting to ${WS_URL}...`);
  ws = new WebSocket(WS_URL);

  ws.on('open', () => {
    console.log(`[Agent ${NODE_ID}] Connected`);
    register();
    startHeartbeat();
    startMonitoring();
    if (!STATIC_MODE) startScreenshots();
    startCrashDialogWatcher();
  });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    handleCommand(msg);
  });

  ws.on('close', () => {
    console.log(`[Agent ${NODE_ID}] Disconnected, reconnecting in ${RECONNECT_DELAY / 1000}s...`);
    stopHeartbeat();
    stopMonitoring();
    stopCrashDialogWatcher();
    reconnectTimer = setTimeout(connect, RECONNECT_DELAY);
  });

  ws.on('error', (err) => {
    console.error(`[Agent ${NODE_ID}] WS Error: ${err.message}`);
  });
}

function register() {
  const platform = getPlatform();
  send({
    type: MessageTypes.AGENT_REGISTER,
    payload: {
      node_id: NODE_ID,
      node_name: NODE_NAME,
      ip_address: getIpAddress(),
      proxy: PROXY,
      static_mode: STATIC_MODE,
      group_id: AGENT_GROUP_ID,
      platform: platform.name,
      platform_version: platform.version,
      max_instances: MAX_INSTANCES,
    },
  });
  console.log(`[Agent ${NODE_ID}] Registered as "${NODE_NAME}" (${platform.name})`);
  if (PROXY) console.log(`[Agent ${NODE_ID}] Proxy: ${PROXY}`);
  if (STATIC_MODE) console.log(`[Agent ${NODE_ID}] Static binding mode: ON`);
  if (MAX_INSTANCES > 1) console.log(`[Agent ${NODE_ID}] Multi-instance: ${MAX_INSTANCES} slots`);
}

let heartbeatInterval = null;

function startHeartbeat() {
  heartbeatInterval = setInterval(async () => {
    const sys = await monitor.getSystemInfo().catch(() => ({}));
    send({
      type: MessageTypes.AGENT_HEARTBEAT,
      payload: { node_id: NODE_ID, cpu_usage: sys.cpu || 0, memory_usage: sys.memory || 0 },
    });
  }, 15000);
}

function stopHeartbeat() {
  if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
}

function startMonitoring() {
  monitorInterval = setInterval(async () => {
    const sys = await monitor.getSystemInfo().catch(() => ({}));
    if (sys.cpu !== undefined) process.title = `DeltaAgent ${sys.cpu}%CPU ${sys.memory}%MEM`;
  }, MONITOR_INTERVAL);
}

function stopMonitoring() {
  if (monitorInterval) { clearInterval(monitorInterval); monitorInterval = null; }
}

function startScreenshots() {
  screenshotInterval = setInterval(async () => {
    try {
      const img = await screenshot.captureGameWindow();
      if (img && ws && ws.readyState === WebSocket.OPEN) {
        send({
          type: 'AGENT_SCREENSHOT',
          payload: { node_id: NODE_ID, screenshot: img, timestamp: new Date().toISOString() },
        });
      }
    } catch (e) {}
  }, SCREENSHOT_INTERVAL);
}

function stopScreenshots() {
  if (screenshotInterval) { clearInterval(screenshotInterval); screenshotInterval = null; }
}

function startCrashDialogWatcher() {
  crashDialogInterval = setInterval(async () => {
    try {
      const crashedInstances = [];
      for (let i = 0; i < MAX_INSTANCES; i++) {
        if (getInstance(i).taskId) crashedInstances.push(i);
      }

      const dialogs = await screenshot.findCrashDialogs();
      if (dialogs && dialogs.length > 0) {
        console.log(`[Agent ${NODE_ID}] ${dialogs.length} crash dialog(s) detected, dismissing...`);
        const dismissed = await screenshot.dismissCrashDialogs();
        if (dismissed > 0) console.log(`[Agent ${NODE_ID}] Dismissed ${dismissed} crash dialog(s)`);
        await new Promise(r => setTimeout(r, 2000));

        const health = await screenshot.detectGameHealth();
        if (!health.process_alive || health.dialogs > 0) {
          console.log(`[Agent ${NODE_ID}] Game process dead or dialogs remain, force killing...`);
          killProcesses();
        }

        for (const i of crashedInstances) {
          if (getInstance(i).taskId) {
            send({
              type: MessageTypes.TASK_RESULT,
              payload: { task_id: getInstance(i).taskId, stage: AgentStages.STAGE_CRASH_RECOVERY, success: false, error_message: 'Game crashed, initiating recovery', instance_index: i },
            });
            getInstance(i).taskId = null;
          }
        }
        startFullRotationCycle();
        return;
      }

      const health = await screenshot.detectGameHealth();
      if (health.crash || (!health.process_alive && crashedInstances.length > 0)) {
        console.log(`[Agent ${NODE_ID}] Process health check: crash=${health.crash} alive=${health.process_alive} dialogs=${health.dialogs}`);
        if (!health.process_alive) {
          for (const i of crashedInstances) {
            if (getInstance(i).taskId) {
              send({
                type: MessageTypes.TASK_RESULT,
                payload: { task_id: getInstance(i).taskId, stage: AgentStages.STAGE_CRASH_RECOVERY, success: false, error_message: 'Game process died', instance_index: i },
              });
              getInstance(i).taskId = null;
            }
          }
          startFullRotationCycle();
        }
      }
    } catch (e) {
      console.error(`[Agent ${NODE_ID}] Crash watcher error: ${e.message}`);
    }
  }, CRASH_DIALOG_CHECK_INTERVAL);
}

function stopCrashDialogWatcher() {
  if (crashDialogInterval) { clearInterval(crashDialogInterval); crashDialogInterval = null; }
}

function send(data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function reportStage(taskId, stage, success = true, errorMessage = null, instanceIndex = 0) {
  send({
    type: MessageTypes.TASK_RESULT,
    payload: { task_id: taskId, stage, success, error_message: errorMessage, instance_index: instanceIndex },
  });
  console.log(`  [Stage] ${stage} ${success ? '✓' : '✗'}${errorMessage ? ' - ' + errorMessage : ''}`);
}

async function handleCommand(msg) {
  if (msg.type === MessageTypes.INJECT_AND_LAUNCH) {
    const instanceIndex = msg.payload.instance_index != null ? msg.payload.instance_index : findFreeInstance();
    if (instanceIndex < 0 || instanceIndex >= MAX_INSTANCES) {
      console.log(`[Agent ${NODE_ID}] No free instance slot, rejecting task`);
      send({ type: MessageTypes.TASK_RESULT, payload: { task_id: msg.payload.task_id, stage: AgentStages.STAGE_4_FAILED, success: false, error_message: 'No free instance slot', instance_index: -1 } });
      return;
    }
    if (getInstance(instanceIndex).taskId) {
      console.log(`[Agent ${NODE_ID}] Instance ${instanceIndex} busy with ${getInstance(instanceIndex).taskId}, ignoring`);
      return;
    }
    executeTask(msg.payload, instanceIndex);
  }
  if (msg.type === MessageTypes.ROTATION_NEXT) {
    console.log(`[Agent ${NODE_ID}] Rotation: next account queued (idle ${Math.round((msg.payload.idle_before_ms || 0) / 1000)}s)`);
    pendingRotation = msg.payload;
    if (findFreeInstance() >= 0) {
      executeRotationCycle();
    }
  }
}

function startFullRotationCycle() {
  console.log(`[Agent ${NODE_ID}] Starting full rotation cycle (kill + clear cache + launch)`);
  killProcesses();
  clearGameCache();
  setTimeout(() => {
    if (pendingRotation) {
      executeRotationCycle();
    }
  }, 3000);
}

async function executeRotationCycle() {
  if (!pendingRotation) {
    console.log(`[Agent ${NODE_ID}] No pending rotation, exiting`);
    return;
  }

  const payload = pendingRotation;
  pendingRotation = null;

  const instanceIndex = findFreeInstance();
  if (instanceIndex < 0) {
    console.log(`[Agent ${NODE_ID}] No free instance for rotation`);
    return;
  }

  const idleMs = payload.idle_before_ms || 0;
  if (idleMs > 0) {
    const fakeTaskId = payload.task_id || `rotate-${Date.now()}`;
    reportStage(fakeTaskId, AgentStages.STAGE_IDLE_WAIT, true, `等待 ${Math.round(idleMs / 1000)} 秒後換號`, instanceIndex);
    console.log(`[Agent ${NODE_ID}] Instance ${instanceIndex}: idle waiting ${Math.round(idleMs / 1000)}s...`);
    await sleep(idleMs);
  }

  await executeTask(payload, instanceIndex);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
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

async function executeTask(payload, instanceIndex = 0) {
  const { task_id, account_id, credential, launcher, script_name, login_platform } = payload;
  const inst = getInstance(instanceIndex);
  inst.taskId = task_id;

  console.log(`\n[Agent ${NODE_ID}] Instance ${instanceIndex}: executing task ${task_id}`);
  console.log(`  Account: ${account_id}`);
  console.log(`  Platform: ${login_platform || 'Garena'}`);
  console.log(`  Script:  ${script_name || 'default'}`);

  try {
    reportStage(task_id, AgentStages.STAGE_1_KILL_PROCESS, true, null, instanceIndex);
    const killResults = killProcesses();
    console.log(`  Process cleanup: ${killResults.some(r => r.killed) ? 'killed' : 'none found'}`);

    if (payload.clear_cache) {
      reportStage(task_id, AgentStages.STAGE_CLEAR_CACHE, true, null, instanceIndex);
      const cacheResult = clearGameCache();
      console.log(`  Cache cleared: ${JSON.stringify(cacheResult)}`);
      send({
        type: MessageTypes.CLEAR_CACHE,
        payload: { node_id: NODE_ID, instance_index: instanceIndex, result: cacheResult.cleared ? 'ok' : 'none' },
      });
    }

    reportStage(task_id, AgentStages.STAGE_ROTATING, true, payload.in_game_name ? `換號至 ${payload.in_game_name}` : null, instanceIndex);

    if (!STATIC_MODE && credential) {
      reportStage(task_id, AgentStages.STAGE_2_INJECTING, true, null, instanceIndex);
      const result = inject(credential.storage_type, credential.target_path, credential.credential_blob);
      console.log(`  Injected: ${JSON.stringify(result)}`);
    } else if (STATIC_MODE) {
      console.log('  Static mode: using local credentials, skipping inject');
    } else {
      console.log('  No credential data, skipping injection');
    }

    reportStage(task_id, AgentStages.STAGE_3_LAUNCHING, true, null, instanceIndex);
    const launchPath = launcher && launcher.path
      ? launcher.path
      : getLauncherPath(login_platform);
    const launchArgs = (launcher && launcher.args) || [];
    const timeout = payload.timeout_ms || 30000;

    const result = await launch(launchPath, launchArgs, timeout);
    console.log(`  Launched: PID ${result.pid}`);

    try {
      screenshot.foregroundWindow('DeltaForce');
    } catch (e) {}

    if (script_name) {
      reportStage(task_id, AgentStages.STAGE_3_SCRIPT, true, null, instanceIndex);
      console.log(`  Running script: ${script_name}`);
      const scriptConfig = {
        map: payload.map || 'zero_dam',
        difficulty: payload.difficulty || '普通模式',
        loot_strategy: payload.loot_strategy || null,
        max_risk: payload.max_risk || null,
        static_mode: STATIC_MODE,
        local_account_index: payload.local_account_index || 0,
        anti_stuck_enabled: payload.anti_stuck_enabled !== false,
        random_idle_enabled: payload.random_idle_enabled !== false,
        idle_min_sec: payload.idle_min_sec || 180,
        idle_max_sec: payload.idle_max_sec || 480,
        launcher_path: launchPath,
        launcher_args: launchArgs,
      };
      const scriptResult = await runScript(script_name, scriptConfig, (stage, success, message) => {
        reportStage(task_id, stage, success, message, instanceIndex);
      });
      if (scriptResult && scriptResult.earnings !== undefined) {
        payload.earnings = scriptResult.earnings;
      }
      console.log(`  Script completed`);
    } else {
      console.log('  No script specified, skipping');
    }

    reportStage(task_id, AgentStages.STAGE_4_SUCCESS, true, null, payload.earnings || 0, instanceIndex);

  } catch (err) {
    console.error(`[Agent ${NODE_ID}] Instance ${instanceIndex}: task failed: ${err.message}`);
    reportStage(task_id, AgentStages.STAGE_4_FAILED, false, err.message, instanceIndex);
  } finally {
    inst.taskId = null;
  }
}

setScriptSend((stage, success, message) => {
  for (let i = 0; i < MAX_INSTANCES; i++) {
    if (getInstance(i).taskId) {
      reportStage(getInstance(i).taskId, stage, success, message, i);
    }
  }
});

console.log(`========================================`);
 console.log(` Delta Automation Agent v2.0`);
 console.log(` Node ID:    ${NODE_ID}`);
 console.log(` Node Name:  ${NODE_NAME}`);
 console.log(` Server:     ${WS_URL}`);
 console.log(` Platform:   ${getPlatform().name} ${getPlatform().version}`);
 console.log(` Proxy:      ${PROXY || 'none'}`);
 console.log(` StaticMode: ${STATIC_MODE ? 'ON' : 'OFF'}`);
 console.log(` Instances:  ${MAX_INSTANCES}`);
 console.log(`========================================`);

connect();

process.on('SIGINT', () => {
  console.log('\n[Agent] Shutting down...');
  stopHeartbeat(); stopMonitoring(); stopScreenshots(); stopCrashDialogWatcher();
  if (ws) ws.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopHeartbeat(); stopMonitoring(); stopScreenshots(); stopCrashDialogWatcher();
  if (ws) ws.close();
  process.exit(0);
});