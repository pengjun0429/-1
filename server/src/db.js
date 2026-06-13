const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const logger = require('./logger');

const DB_PATH = path.join(__dirname, '..', 'delta_automation.json');

function getDefaultData() {
  return {
    users: [],
    game_accounts: [],
    account_credentials: [],
    agents: [],
    task_queue: [],
    stats: { daily_earnings: [], total_matches: 0, total_extractions: 0 },
    groups: [],
  };
}

function load() {
  try {
    if (fs.existsSync(DB_PATH)) {
      const raw = fs.readFileSync(DB_PATH, 'utf-8');
      const data = JSON.parse(raw);
      if (!data.users) data.users = [];
      if (!data.stats) data.stats = { daily_earnings: [], total_matches: 0, total_extractions: 0 };
      if (!data.groups) data.groups = [];
      return data;
    }
  } catch (e) {
    logger.error(`DB load error: ${e.message}`);
  }
  const data = getDefaultData();
  save(data);
  return data;
}

function save(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function now() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function getRaw() { return load(); }

const UserModel = {
  list() { return load().users; },
  getByUsername(username) {
    return load().users.find(u => u.username === username) || null;
  },
  create({ username, password_hash, role = 'admin' }) {
    const data = load();
    const user = { user_id: uuidv4(), username, password_hash, role, created_at: now() };
    data.users.push(user);
    save(data);
    return user;
  },
};

const AccountModel = {
  list(filterByUser = null) {
    let list = load().game_accounts.sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (filterByUser) list = list.filter(a => a.user_id === filterByUser || a.created_by === filterByUser);
    return list;
  },
  getById(accountId) {
    return load().game_accounts.find(a => a.account_id === accountId) || null;
  },
  create({ in_game_name, login_platform = 'Garena', group_id = null, created_by = null, user_id = null, notes = '', tags = [] }) {
    const data = load();
    const account = { account_id: uuidv4(), in_game_name, login_platform, group_id, created_by, user_id,
      current_status: 'READY', assigned_node_id: null, total_matches: 0, total_earnings: 0,
      notes: notes || '', tags: tags || [],
      last_error: null, last_success_at: null, last_error_at: null,
      created_at: now(), updated_at: now() };
    data.game_accounts.push(account);
    save(data);
    return account;
  },
  update(accountId, fields) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (!account) return null;
    const allowed = ['in_game_name', 'login_platform', 'group_id', 'notes', 'tags'];
    for (const key of allowed) {
      if (fields[key] !== undefined) account[key] = fields[key];
    }
    if (fields.current_status !== undefined) account.current_status = fields.current_status;
    account.updated_at = now();
    save(data);
    return { ...account };
  },
  search(query) {
    const q = query.toLowerCase();
    return load().game_accounts.filter(a =>
      a.in_game_name.toLowerCase().includes(q) ||
      (a.notes && a.notes.toLowerCase().includes(q)) ||
      (a.tags && a.tags.some(t => t.toLowerCase().includes(q)))
    );
  },
  getByGroup(groupId) {
    return load().game_accounts.filter(a => a.group_id === groupId);
  },
  getByStatus(status) {
    return load().game_accounts.filter(a => a.current_status === status);
  },
  updateStatus(accountId, status, nodeId = null) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) { account.current_status = status; account.assigned_node_id = nodeId; account.updated_at = now(); save(data); }
  },
  releaseNode(accountId) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) { account.current_status = 'READY'; account.assigned_node_id = null; account.updated_at = now(); save(data); }
  },
  setExpired(accountId) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) { account.current_status = 'EXPIRED'; account.assigned_node_id = null; account.updated_at = now(); save(data); }
  },
  setBanned(accountId) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) { account.current_status = 'BANNED'; account.assigned_node_id = null; account.updated_at = now(); save(data); }
  },
  setSuspended(accountId) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) { account.current_status = 'SUSPENDED'; account.assigned_node_id = null; account.updated_at = now(); save(data); }
  },
  setError(accountId, errorMessage) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) { account.last_error = errorMessage; account.last_error_at = now(); account.updated_at = now(); save(data); }
  },
  setSuccess(accountId) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) { account.last_success_at = now(); account.last_error = null; account.updated_at = now(); save(data); }
  },
  addMatchResult(accountId, earnings = 0) {
    const data = load();
    const account = data.game_accounts.find(a => a.account_id === accountId);
    if (account) {
      account.total_matches = (account.total_matches || 0) + 1;
      account.total_earnings = (account.total_earnings || 0) + earnings;
      account.last_success_at = now();
      account.updated_at = now();
      // Update global stats
      data.stats.total_matches = (data.stats.total_matches || 0) + 1;
      data.stats.total_extractions = (data.stats.total_extractions || 0) + (earnings > 0 ? 1 : 0);
      const today = now().slice(0, 10);
      let de = data.stats.daily_earnings.find(d => d.date === today);
      if (de) { de.earnings += earnings; de.matches += 1; }
      else { data.stats.daily_earnings.push({ date: today, earnings, matches: 1 }); }
      save(data);
    }
  },
  delete(accountId) {
    const data = load();
    data.game_accounts = data.game_accounts.filter(a => a.account_id !== accountId);
    data.account_credentials = data.account_credentials.filter(c => c.account_id !== accountId);
    save(data);
  },
  getStats() {
    const data = load();
    return data.stats || { daily_earnings: [], total_matches: 0, total_extractions: 0 };
  },
};

const CredentialModel = {
  list() { return load().account_credentials; },
  getByAccount(accountId) { return load().account_credentials.find(c => c.account_id === accountId) || null; },
  getExpired() {
    const now_iso = now();
    return load().account_credentials.filter(c => c.expires_at && c.expires_at < now_iso);
  },
  getExpiringSoon(hours = 24) {
    const future = new Date(Date.now() + hours * 3600000).toISOString().replace('T', ' ').slice(0, 19);
    return load().account_credentials.filter(c => c.expires_at && c.expires_at > now() && c.expires_at <= future);
  },
  upsert({ account_id, storage_type, target_path, credential_blob, expires_at }) {
    const data = load();
    let cred = data.account_credentials.find(c => c.account_id === account_id);
    if (cred) { cred.storage_type = storage_type; cred.target_path = target_path; cred.credential_blob = credential_blob; cred.last_captured_at = now(); cred.expires_at = expires_at || null; }
    else { cred = { account_id, storage_type: storage_type || 'FILE', target_path, credential_blob, last_captured_at: now(), expires_at: expires_at || null }; data.account_credentials.push(cred); }
    save(data);
    return { ...cred };
  },
  updateExpiry(accountId, expiresAt) {
    const data = load();
    const cred = data.account_credentials.find(c => c.account_id === accountId);
    if (cred) { cred.expires_at = expiresAt || null; save(data); }
  },
  delete(accountId) { const data = load(); data.account_credentials = data.account_credentials.filter(c => c.account_id !== accountId); save(data); },
};

const AgentModel = {
  list() { return load().agents.sort((a, b) => b.created_at.localeCompare(a.created_at)); },
  getById(nodeId) { return load().agents.find(a => a.node_id === nodeId) || null; },
  register({ node_id, node_name, ip_address, proxy, static_mode, group_id, platform, platform_version, max_instances }) {
    const data = load();
    let agent = data.agents.find(a => a.node_id === node_id);
    if (agent) {
      agent.node_name = node_name; agent.ip_address = ip_address; agent.status = 'ONLINE'; agent.last_heartbeat = now();
      if (proxy !== undefined) agent.proxy = proxy;
      if (static_mode !== undefined) agent.static_mode = static_mode;
      if (group_id !== undefined) agent.group_id = group_id;
      if (platform !== undefined) agent.platform = platform;
      if (platform_version !== undefined) agent.platform_version = platform_version;
      if (max_instances !== undefined) agent.max_instances = max_instances;
    } else {
      agent = { node_id, node_name, ip_address, proxy: proxy || null, static_mode: static_mode || false,
        group_id: group_id || null, platform: platform || 'unknown', platform_version: platform_version || '',
        max_instances: max_instances || 1,
        status: 'ONLINE', last_heartbeat: now(), cpu_usage: 0, memory_usage: 0, screenshot: null, created_at: now() };
      data.agents.push(agent);
    }
    save(data);
    return { ...agent };
  },
  heartbeat(nodeId, extra = {}) {
    const data = load();
    const agent = data.agents.find(a => a.node_id === nodeId);
    if (agent) {
      agent.last_heartbeat = now(); agent.status = 'ONLINE';
      if (extra.cpu_usage !== undefined) agent.cpu_usage = extra.cpu_usage;
      if (extra.memory_usage !== undefined) agent.memory_usage = extra.memory_usage;
      save(data);
    }
  },
  setScreenshot(nodeId, screenshotBase64) {
    const data = load();
    const agent = data.agents.find(a => a.node_id === nodeId);
    if (agent) { agent.screenshot = screenshotBase64; agent.screenshot_at = now(); save(data); }
  },
  checkHeartbeat() {
    const data = load();
    const threshold = Date.now() - 45000;
    let count = 0;
    for (const agent of data.agents) {
      if (agent.status === 'ONLINE' && agent.last_heartbeat) {
        const t = new Date(agent.last_heartbeat + 'Z').getTime();
        if (t < threshold) { agent.status = 'OFFLINE'; count++; }
      }
    }
    if (count > 0) { save(data); logger.warn(`Auto-offlined ${count} stale agents`); }
  },
  setStatus(nodeId, status) { const data = load(); const a = data.agents.find(x => x.node_id === nodeId); if (a) { a.status = status; save(data); } },
  getActiveInstanceCount(nodeId) {
    const data = load();
    const tasks = data.task_queue.filter(t => t.node_id === nodeId && (t.status === 'IN_PROGRESS' || t.status === 'PENDING'));
    return tasks.length;
  },
  setBusy(nodeId) { const data = load(); const a = data.agents.find(x => x.node_id === nodeId); if (a) { a.status = 'BUSY'; save(data); } },
  releaseBusy(nodeId) { const data = load(); const a = data.agents.find(x => x.node_id === nodeId); if (a) { a.status = 'ONLINE'; save(data); } },
  setOffline(nodeId) { const data = load(); const a = data.agents.find(x => x.node_id === nodeId); if (a) { a.status = 'OFFLINE'; save(data); } },
  delete(nodeId) { const data = load(); data.agents = data.agents.filter(a => a.node_id !== nodeId); save(data); },
};

const TaskModel = {
  list() {
    const data = load();
    return data.task_queue.map(t => {
      const account = data.game_accounts.find(a => a.account_id === t.account_id);
      const agent = data.agents.find(a => a.node_id === t.node_id);
      return { ...t, in_game_name: account ? account.in_game_name : null, node_name: agent ? agent.node_name : null };
    }).sort((a, b) => b.created_at.localeCompare(a.created_at));
  },
  getById(taskId) {
    const data = load();
    const task = data.task_queue.find(t => t.task_id === taskId);
    if (!task) return null;
    const account = data.game_accounts.find(a => a.account_id === task.account_id);
    const agent = data.agents.find(a => a.node_id === task.node_id);
    return { ...task, in_game_name: account ? account.in_game_name : null, node_name: agent ? agent.node_name : null };
  },
  create({ account_id, node_id, script_name, map, difficulty, loot_strategy, max_risk }) {
    const data = load();
    const task = { task_id: uuidv4(), account_id, node_id, script_name: script_name || null,
      map: map || null, difficulty: difficulty || null, loot_strategy: loot_strategy || null,
      max_risk: max_risk || null, status: 'PENDING', error_message: null,
      created_at: now(), updated_at: now() };
    data.task_queue.push(task);
    save(data);
    const account = data.game_accounts.find(a => a.account_id === account_id);
    const agent = data.agents.find(a => a.node_id === node_id);
    return { ...task, in_game_name: account ? account.in_game_name : null, node_name: agent ? agent.node_name : null };
  },
  updateStatus(taskId, status, errorMessage = null) {
    const data = load();
    const task = data.task_queue.find(t => t.task_id === taskId);
    if (task) { task.status = status; task.error_message = errorMessage; task.updated_at = now(); save(data); }
  },
  getByNode(nodeId, activeOnly = true) {
    const data = load();
    let tasks = data.task_queue.filter(t => t.node_id === nodeId);
    if (activeOnly) tasks = tasks.filter(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS');
    return tasks.map(t => { const a = data.game_accounts.find(x => x.account_id === t.account_id); return { ...t, in_game_name: a ? a.in_game_name : null }; });
  },
  recoverOrphaned() {
    const data = load();
    let count = 0;
    for (const task of data.task_queue) {
      if (task.status === 'IN_PROGRESS') {
        task.status = 'FAILED';
        task.error_message = 'Server restarted while task was running';
        count++;
        const account = data.game_accounts.find(a => a.account_id === task.account_id);
        if (account) { account.current_status = 'READY'; account.assigned_node_id = null; }
      }
    }
    if (count > 0) { save(data); logger.warn(`Recovered ${count} orphaned IN_PROGRESS tasks`); }
    return count;
  },
};

const GroupModel = {
  list() { return load().groups; },
  create({ name, type }) { const data = load(); const id = uuidv4(); const g = { id, name, type: type || 'custom' }; data.groups.push(g); save(data); return g; },
  delete(groupId) { const data = load(); data.groups = data.groups.filter(g => g.id !== groupId); save(data); },
};

const RotationModel = {
  list() {
    const data = load();
    if (!data.rotations) data.rotations = [];
    return data.rotations;
  },
  getById(rotationId) {
    const data = load();
    if (!data.rotations) data.rotations = [];
    return data.rotations.find(r => r.rotation_id === rotationId) || null;
  },
  getByNode(nodeId) {
    const data = load();
    if (!data.rotations) data.rotations = [];
    return data.rotations.filter(r => r.node_id === nodeId) || [];
  },
  create({ node_id, name, account_ids, max_matches, max_minutes, idle_min_sec, idle_max_sec, schedule_start, schedule_end, schedule_days }) {
    const data = load();
    if (!data.rotations) data.rotations = [];
    const rotation = {
      rotation_id: uuidv4(),
      node_id,
      name: name || '未命名輪替',
      account_ids: account_ids || [],
      current_index: 0,
      max_matches: max_matches || 5,
      max_minutes: max_minutes || 180,
      idle_min_sec: idle_min_sec || 180,
      idle_max_sec: idle_max_sec || 480,
      schedule_start: schedule_start || null,
      schedule_end: schedule_end || null,
      schedule_days: schedule_days || [],
      enabled: true,
      created_at: now(),
      updated_at: now(),
    };
    data.rotations.push(rotation);
    save(data);
    return rotation;
  },
  update(rotationId, fields) {
    const data = load();
    if (!data.rotations) data.rotations = [];
    const r = data.rotations.find(x => x.rotation_id === rotationId);
    if (!r) return null;
    Object.assign(r, fields, { updated_at: now() });
    save(data);
    return { ...r };
  },
  delete(rotationId) {
    const data = load();
    if (!data.rotations) data.rotations = [];
    data.rotations = data.rotations.filter(r => r.rotation_id !== rotationId);
    save(data);
  },
  advanceIndex(rotationId) {
    const data = load();
    if (!data.rotations) data.rotations = [];
    const r = data.rotations.find(x => x.rotation_id === rotationId);
    if (!r || r.account_ids.length === 0) return null;
    r.current_index = (r.current_index + 1) % r.account_ids.length;
    r.updated_at = now();
    save(data);
    return r.account_ids[r.current_index];
  },
  getCurrentAccountId(rotationId) {
    const data = load();
    if (!data.rotations) data.rotations = [];
    const r = data.rotations.find(x => x.rotation_id === rotationId);
    if (!r || r.account_ids.length === 0) return null;
    return r.account_ids[r.current_index];
  },
};

const RotationLogModel = {
  list() {
    const data = load();
    if (!data.rotation_logs) data.rotation_logs = [];
    return data.rotation_logs;
  },
  getByRotation(rotationId) {
    const data = load();
    if (!data.rotation_logs) data.rotation_logs = [];
    return data.rotation_logs.filter(l => l.rotation_id === rotationId);
  },
  getByRotationAndAccount(rotationId, accountId) {
    const data = load();
    if (!data.rotation_logs) data.rotation_logs = [];
    return data.rotation_logs.find(l => l.rotation_id === rotationId && l.account_id === accountId) || null;
  },
  recordMatch(rotationId, nodeId, accountId) {
    const data = load();
    if (!data.rotation_logs) data.rotation_logs = [];
    let log = data.rotation_logs.find(l => l.rotation_id === rotationId && l.account_id === accountId);
    if (log) {
      log.matches = (log.matches || 0) + 1;
      log.last_match_at = now();
    } else {
      log = { rotation_id: rotationId, node_id: nodeId, account_id: accountId, matches: 1, started_at: now(), last_match_at: now() };
      data.rotation_logs.push(log);
    }
    save(data);
    return log;
  },
  getMatchCount(rotationId, accountId) {
    const log = this.getByRotationAndAccount(rotationId, accountId);
    return log ? log.matches : 0;
  },
  deleteByRotation(rotationId) {
    const data = load();
    if (!data.rotation_logs) data.rotation_logs = [];
    data.rotation_logs = data.rotation_logs.filter(l => l.rotation_id !== rotationId);
    save(data);
  },
};

module.exports = { UserModel, AccountModel, CredentialModel, AgentModel, TaskModel, GroupModel, RotationModel, RotationLogModel, getRaw, now };
