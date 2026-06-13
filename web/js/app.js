const API = BACKEND_URL ? BACKEND_URL + '/api' : '/api';
const WS_PATH = '/ws';
const WS_URL = (BACKEND_URL ? BACKEND_URL.replace(/^http/, 'ws') : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`) + WS_PATH;

let nodes = [];
let accounts = [];
let tasks = [];
let groups = [];
let matrixPairs = {};
let selectedNodes = new Set();
let selectedAccounts = new Set();
let ws = null;
let authToken = null;

// === AUTH ===
function getToken() { return localStorage.getItem('delta_token'); }
function setToken(t) { authToken = t; localStorage.setItem('delta_token', t); }
function clearToken() { authToken = null; localStorage.removeItem('delta_token'); }

document.addEventListener('DOMContentLoaded', async () => {
  const saved = getToken();
  if (saved) {
    authToken = saved;
    try {
      const me = await api('GET', '/auth/me');
      document.getElementById('userLabel').textContent = me.username || 'lun';
      showApp();
      return;
    } catch (e) { clearToken(); }
  }
  checkSetup();
});

async function checkSetup() {
  try {
    const r = await fetch(API + '/auth/setup');
    const data = await r.json();
    if (data.needs_setup) {
      document.getElementById('setupField').style.display = 'block';
      document.getElementById('loginUser').value = 'lun';
      document.getElementById('loginPass').placeholder = '設定管理員密碼';
      document.getElementById('toggleAuthLink').style.display = 'none';
      document.getElementById('toggleAuthText').style.display = 'none';
    }
  } catch (e) {}
}

let isRegisterMode = false;

function toggleAuthMode() {
  isRegisterMode = !isRegisterMode;
  const link = document.getElementById('toggleAuthLink');
  const text = document.getElementById('toggleAuthText');
  const btn = document.getElementById('loginBtn');
  const regBtn = document.getElementById('registerBtn');
  const regUser = document.getElementById('regUserField');
  const regPass = document.getElementById('regPassField');
  const regInvite = document.getElementById('regInviteField');
  const loginUser = document.getElementById('loginUserField');
  const loginPass = document.getElementById('loginPassField');

  if (isRegisterMode) {
    link.textContent = '登入';
    text.textContent = '已經有帳號？';
    btn.style.display = 'none';
    regBtn.style.display = 'block';
    regUser.style.display = 'block';
    regPass.style.display = 'block';
    regInvite.style.display = 'block';
    loginUser.style.display = 'none';
    loginPass.style.display = 'none';
  } else {
    link.textContent = '註冊';
    text.textContent = '還沒有帳號？';
    btn.style.display = 'block';
    regBtn.style.display = 'none';
    regUser.style.display = 'none';
    regPass.style.display = 'none';
    regInvite.style.display = 'none';
    loginUser.style.display = 'block';
    loginPass.style.display = 'block';
  }
  document.getElementById('loginError').textContent = '';
}

async function handleRegister() {
  const username = document.getElementById('regUser').value.trim();
  const password = document.getElementById('regPass').value.trim();
  const inviteCode = document.getElementById('regInvite').value.trim();
  const errEl = document.getElementById('loginError');
  const btn = document.getElementById('registerBtn');

  if (!username || !password) { errEl.textContent = '請填寫帳號密碼'; return; }
  if (username.length < 3) { errEl.textContent = '帳號至少 3 個字'; return; }
  if (password.length < 4) { errEl.textContent = '密碼至少 4 個字'; return; }


  btn.disabled = true; btn.textContent = '註冊中...';
  try {
    const r = await fetch(API + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, invite_code: inviteCode }) });
    const d = await r.json();
    if (!r.ok) { errEl.textContent = d.error || '註冊失敗'; btn.disabled = false; btn.textContent = '註冊'; return; }
    setToken(d.token);
    document.getElementById('userLabel').textContent = username;
    showApp();
  } catch (e) {
    errEl.textContent = '連線失敗'; btn.disabled = false; btn.textContent = '註冊';
  }
}

async function handleLogin() {
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value.trim();
  const setupPass = document.getElementById('setupPass').value.trim();
  const setupField = document.getElementById('setupField');
  const btn = document.getElementById('loginBtn');
  const errEl = document.getElementById('loginError');

  if (setupField.style.display === 'block' && setupPass) {
    try {
      const r = await fetch(API + '/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: setupPass }) });
      const d = await r.json();
      if (d.token) { setToken(d.token); showApp(); return; }
    } catch (e) { errEl.textContent = '設定失敗'; return; }
  }

  if (!username || !password) { errEl.textContent = '請輸入帳號密碼'; return; }
  btn.disabled = true; btn.textContent = '驗證中...';
  try {
    const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const d = await r.json();
    if (!r.ok) { errEl.textContent = d.error || '登入失敗'; btn.disabled = false; btn.textContent = '登入'; return; }
    setToken(d.token);
    document.getElementById('userLabel').textContent = username;
    showApp();
  } catch (e) {
    errEl.textContent = '連線失敗'; btn.disabled = false; btn.textContent = '登入';
  }
}

function handleLogout() {
  clearToken();
  document.getElementById('app').style.display = 'none';
  document.getElementById('subViews').style.display = 'none';
  document.getElementById('loginPage').style.display = 'flex';
  document.getElementById('loginError').textContent = '';
  if (isRegisterMode) toggleAuthMode();
}

function showApp() {
  document.getElementById('loginPage').style.display = 'none';
  document.getElementById('app').style.display = 'flex';
  const userLabel = document.getElementById('userLabel');
  if (userLabel) {
    document.getElementById('sidebarUser').textContent = userLabel.textContent || 'lun';
  }
  initNav();
  connectWS();
  refresh();
  setInterval(refresh, 3000);
  loadEarningsChart();
  setInterval(loadEarningsChart, 30000);
}

// Expose globally for sidebar buttons
window.refresh = refresh;
window.emergencyStopAll = emergencyStopAll;

// === NAVIGATION ===
let activeView = 'dashboard';

function initNav() {
  document.querySelectorAll('.sidebar-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      document.querySelectorAll('.sidebar-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      const sv = document.getElementById('subViews');
      if (view === 'dashboard') {
        sv.style.display = 'none';
        document.getElementById('devicePanel').style.display = 'flex';
        document.getElementById('batchPanel').style.display = 'flex';
      } else {
        sv.style.display = 'block';
        document.getElementById('devicePanel').style.display = 'none';
        document.getElementById('batchPanel').style.display = 'none';
        document.querySelectorAll('.sub-view').forEach(v => v.classList.remove('active'));
        const target = document.getElementById('view-' + view);
        if (target) target.classList.add('active');
        if (view === 'accounts') renderAccounts();
        else if (view === 'tasks') renderTasks();
        else if (view === 'rotations') renderRotations();
        else if (view === 'groups') renderGroups();
      }
      activeView = view;
    });
  });
  // Show dashboard by default
  document.getElementById('subViews').style.display = 'none';
}

// === WEBSOCKET ===
function connectWS() {
  const dotEl = document.getElementById('wsDot');
  const labelEl = document.getElementById('wsLabel');
  if (ws) try { ws.close(); } catch(e) {}
  ws = new WebSocket(WS_URL);
  ws.onopen = () => { dotEl.className = 'status-dot dot-online'; labelEl.textContent = '已連線'; };
  ws.onclose = () => { dotEl.className = 'status-dot dot-offline'; labelEl.textContent = '離線'; setTimeout(connectWS, 5000); };
  ws.onerror = () => {};
  ws.onmessage = (e) => {
    try { const msg = JSON.parse(e.data); onWSMessage(msg); } catch(_) {}
  };
}

let activeLoginTaskId = null;

function onWSMessage(msg) {
  if (msg.type === 'INJECT_AND_LAUNCH') {
    addBatchLog(`任務下發: ${msg.payload.task_id.slice(0,8)}`); refresh();
  } else if (msg.type === 'error') {
    addBatchLog(`錯誤: ${msg.payload.message}`);
  } else if (msg.type === 'AGENT_SCREENSHOT' && msg.payload) {
    const agent = nodes.find(n => n.node_id === msg.payload.node_id);
    if (agent) { agent._screenshot = msg.payload.screenshot; agent._screenshot_ts = msg.payload.timestamp; renderNodes(); }
  } else if (msg.type === 'TASK_PROGRESS' && msg.payload) {
    if (msg.payload.task_id === activeLoginTaskId) {
      updateLoginProgress(msg.payload.stage, msg.payload.success, msg.payload.error_message, msg.payload.earnings);
    }
  }
}

// === API ===
async function api(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken) headers['Authorization'] = 'Bearer ' + authToken;
  const opt = { method, headers };
  if (body) opt.body = JSON.stringify(body);
  const r = await fetch(API + path, opt);
  if (r.status === 401 || r.status === 403) {
    handleLogout();
    throw new Error('未授權，請重新登入');
  }
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// === REFRESH ===
async function refresh() {
  try {
    const [agentsData, accountsData, tasksData, grpData, statsData] = await Promise.all([
      api('GET', '/agents'), api('GET', '/accounts'), api('GET', '/tasks'), api('GET', '/accounts/groups').catch(() => []),
      api('GET', '/stats/overview').catch(() => null),
    ]);
    const agentsAry = Array.isArray(agentsData) ? agentsData : (agentsData.agents || []);
    const accountsAry = Array.isArray(accountsData) ? accountsData : (accountsData.accounts || []);
    const groupsAry = Array.isArray(grpData) ? grpData : [];
    nodes = agentsAry; accounts = accountsAry; tasks = tasksData || []; groups = groupsAry;
    renderSummary(); renderNodes(); renderAccounts(); renderTasks(); renderBatchSelect();
    if (statsData) renderDashboardStats(statsData);
  document.getElementById('refreshTime').textContent = new Date().toLocaleTimeString();
  } catch(e) { console.error('Refresh:', e); }
}

function renderDashboardStats(s) {
  document.getElementById('dsAccounts').textContent = s.accounts.total;
  document.getElementById('dsAccountsSub').textContent = `就緒 ${s.accounts.ready} / 遊戲中 ${s.accounts.in_game}`;
  document.getElementById('dsAgents').textContent = s.agents.online;
  document.getElementById('dsAgentsSub').textContent = `忙碌 ${s.agents.busy} / 離線 ${s.agents.total - s.agents.online - s.agents.busy}`;
  document.getElementById('dsTasks').textContent = s.tasks.today;
  document.getElementById('dsTasksSub').textContent = `成功 ${s.tasks.succeeded} / 失敗 ${s.tasks.failed}`;
  document.getElementById('dsEarnings').textContent = `$${s.earnings.total}`;
  document.getElementById('dsEarningsSub').textContent = `提取率 ${s.earnings.extraction_rate}%`;
  document.getElementById('dsMatches').textContent = s.earnings.total_matches;
  document.getElementById('dsMatchesSub').textContent = `輪替中 ${s.rotations.active} / 共 ${s.rotations.total}`;
}

// === EARNINGS CHART ===
async function loadEarningsChart() {
  try {
    const data = await api('GET', '/stats/earnings?days=14');
    renderEarningsChart(data.daily_earnings || []);
    renderHealthChart(data.per_account || []);
  } catch(e) {}
}

function renderEarningsChart(daily) {
  const el = document.getElementById('earningsChart');
  if (!daily.length) { el.innerHTML = '<div class="dash-bars-empty">尚無收益資料</div>'; return; }
  const max = Math.max(...daily.map(d => d.earnings), 1);
  el.innerHTML = daily.map(d => {
    const pct = Math.max((d.earnings / max) * 100, 4);
    const dateStr = d.date ? d.date.slice(5) : '';
    return `<div class="dash-bar"><div class="dash-bar-fill" style="height:${pct}%"></div><div class="dash-bar-label">${dateStr}</div></div>`;
  }).join('');
}

function renderHealthChart(perAccount) {
  const el = document.getElementById('healthChart');
  const ready = perAccount.filter(a => a.current_status === 'READY').length;
  const inGame = perAccount.filter(a => a.current_status === 'IN_GAME').length;
  const expired = perAccount.filter(a => a.current_status === 'EXPIRED' || a.current_status === 'BANNED').length;
  const other = perAccount.length - ready - inGame - expired;
  const total = perAccount.length || 1;
  const segs = [
    { label: '就緒', pct: (ready / total) * 100, cls: 'green' },
    { label: '遊戲中', pct: (inGame / total) * 100, cls: 'yellow' },
    { label: '異常', pct: (expired / total) * 100, cls: 'red' },
    { label: '其他', pct: (other / total) * 100, cls: 'gray' },
  ].filter(s => s.pct > 0);
  el.innerHTML = segs.map(s => `<div class="dash-health-seg ${s.cls}" style="width:${s.pct}%">${s.pct >= 15 ? s.label : ''}</div>`).join('');
}

// === SUMMARY BAR ===
function renderSummary() {
  const online = nodes.filter(n => n.status === 'ONLINE').length;
  const busy = nodes.filter(n => n.status === 'BUSY').length;
  const offline = nodes.filter(n => n.status !== 'ONLINE' && n.status !== 'BUSY').length;
  const expired = accounts.filter(a => a.current_status === 'EXPIRED' || a.current_status === 'BANNED').length;
  document.getElementById('sumOnline').textContent = `在線設備: ${online} 台`;
  document.getElementById('sumBusy').textContent = `遊戲中: ${busy} 帳`;
  const errEl = document.getElementById('sumError');
  errEl.textContent = `異常數: ${offline + expired} 處`;
  errEl.className = 'summary-block ' + ((offline + expired) === 0 ? 'block-gray' : 'block-red');
  document.getElementById('nodeCount').textContent = `${nodes.length} 台`;
}

// === NODES (compact rows) ===
function renderNodes() {
  const grid = document.getElementById('nodeGrid');
  const filterReady = document.getElementById('filterReadyOnlyGrid')?.checked;

  let displayNodes = nodes;
  if (filterReady) displayNodes = nodes.filter(n => n.status === 'ONLINE');

  if (displayNodes.length === 0) {
    grid.innerHTML = '<div class="empty-state">等待設備連線...</div>';
    return;
  }

  grid.innerHTML = displayNodes.map(n => {
    const account = accounts.find(a => a.assigned_node_id === n.node_id);
    const accountName = account ? account.in_game_name : '-';
    const isSelected = selectedNodes.has(n.node_id);
    const cpu = n.cpu_usage != null ? n.cpu_usage : null;
    const isBusy = n.status === 'BUSY';
    const isOffline = n.status !== 'ONLINE' && n.status !== 'BUSY';
    const selClass = isSelected ? ' selected' : '';
    const busyClass = isBusy ? ' busy' : '';

    return `<div class="node-row${selClass}${busyClass}" onclick="${isBusy ? '' : "toggleNode('" + n.node_id + "')"}" ondblclick="showNodeDetail('${n.node_id}')">
      <div class="cell cell-check">${isBusy ? '' : `<input type="checkbox" ${isSelected ? 'checked' : ''} onchange="event.stopPropagation();toggleNode('${n.node_id}')">`}</div>
      <div class="cell cell-status"><span class="status-dot dot-${isBusy ? 'busy' : isOffline ? 'offline' : 'online'}"></span></div>
      <div class="cell cell-name">${esc(n.node_name)}</div>
      <div class="cell cell-account">${esc(accountName)}</div>
      <div class="cell cell-script">${isBusy ? 'farm.js' : '-'}</div>
      <div class="cell cell-cpu">${cpu != null ? `<span class="cpu-bar"><span class="cpu-bar-fill" style="display:block;width:${Math.min(cpu,100)}%;background:${cpu > 80 ? '#ef4444' : cpu > 50 ? '#eab308' : '#48BB78'}"></span></span> ${cpu}%` : '-'}</div>
      <div class="cell cell-platform">${esc(n.platform || '')}</div>
      <div class="cell cell-action">${isBusy ? `<span style="color:#ECC94B;font-size:9px">🔒 忙碌中</span>` : n.max_instances > 1 ? `<span style="color:#6b7280;font-size:9px">${n.max_instances} 實例</span>` : `<span style="color:#4b5563;font-size:9px">${n.status === 'ONLINE' ? '線上' : '離線'}</span>`}</div>
    </div>`;
  }).join('');
}

function statusLabel(s) {
  const m = { ONLINE: '在線', BUSY: '忙碌', OFFLINE: '離線' };
  return m[s] || s;
}

function toggleNode(nodeId) {
  const node = nodes.find(n => n.node_id === nodeId);
  if (!node || node.status === 'BUSY') return;
  if (selectedNodes.has(nodeId)) selectedNodes.delete(nodeId);
  else selectedNodes.add(nodeId);
  document.getElementById('selectedCount').textContent = `${selectedNodes.size}`;
  renderNodes();
}

function selectAll() { nodes.filter(n => n.status !== 'BUSY').forEach(n => selectedNodes.add(n.node_id)); document.getElementById('selectedCount').textContent = `${selectedNodes.size}`; renderNodes(); }
function deselectAll() { selectedNodes.clear(); document.getElementById('selectedCount').textContent = '0'; renderNodes(); }
function selectReady() { nodes.filter(n => n.status === 'ONLINE').forEach(n => selectedNodes.add(n.node_id)); document.getElementById('selectedCount').textContent = `${selectedNodes.size}`; renderNodes(); }

// === ACCOUNTS ===
function renderAccounts() {
  const body = document.getElementById('accountsBody');
  const filterReady = document.getElementById('filterReadyOnly')?.checked;
  const searchQ = (document.getElementById('accountSearch')?.value || '').trim().toLowerCase();
  let list = accounts;
  if (filterReady) list = list.filter(a => a.current_status === 'READY');
  if (searchQ) list = list.filter(a =>
    a.in_game_name.toLowerCase().includes(searchQ) ||
    (a.notes && a.notes.toLowerCase().includes(searchQ)) ||
    (a.tags && a.tags.some(t => t.toLowerCase().includes(searchQ)))
  );

  const btnBatchDel = document.getElementById('btnBatchDelAcc');
  btnBatchDel.style.display = selectedAccounts.size > 0 ? 'inline-flex' : 'none';
  document.getElementById('accountSelectAll').checked = selectedAccounts.size > 0 && selectedAccounts.size === list.length;

  body.innerHTML = list.map(a => {
    const agent = a.assigned_node_id ? nodes.find(n => n.node_id === a.assigned_node_id) : null;
    const g = groups.find(gr => gr.id === a.group_id);
    const canLogin = a.current_status === 'READY' || a.current_status === 'IN_GAME';
    const isSelected = selectedAccounts.has(a.account_id);
    const statusClass = (a.current_status || '').toLowerCase();
    const hasNotes = a.notes && a.notes.length > 0;
    const hasError = a.last_error && a.last_error.length > 0;
    const tags = a.tags && a.tags.length > 0 ? a.tags : [];
    return `<tr class="${isSelected ? 'selected-row' : ''}">
      <td><input type="checkbox" ${isSelected ? 'checked' : ''} onchange="toggleAccountSelect('${a.account_id}')"></td>
      <td><strong style="cursor:pointer" onclick="showAccountDetail('${a.account_id}')">${esc(a.in_game_name)}</strong>
        ${hasNotes ? `<span class="account-notes-tag" title="${esc(a.notes)}">📝</span>` : ''}
        ${hasError ? `<span class="account-notes-tag account-error-tip" title="${esc(a.last_error)}">⚠ ${esc(a.last_error.slice(0, 30))}</span>` : ''}
        ${tags.map(t => `<span class="account-notes-tag">${esc(t)}</span>`).join('')}
      </td>
      <td>${esc(a.login_platform || '-')}</td>
      <td><span class="status-tag tag-${statusClass}">${esc(a.current_status || 'UNKNOWN')}</span></td>
      <td class="muted">${g ? esc(g.name) : '-'}</td>
      <td class="muted">${agent ? esc(agent.node_name) : '-'}</td>
      <td class="muted">${a.total_matches || 0} / ${a.total_earnings ? '$' + a.total_earnings : '-'}</td>
      <td><button class="btn btn-sm" onclick="showCredentialModal('${a.account_id}')">管理</button></td>
      <td>
        <button class="btn btn-sm btn-login" onclick="showLoginFlow('${a.account_id}')" ${!canLogin ? 'disabled style="opacity:0.5"' : ''}>登入</button>
        <button class="btn btn-sm" onclick="showEditAccount('${a.account_id}')">編輯</button>
        <button class="btn btn-sm" onclick="showAccountStatus('${a.account_id}')">狀態</button>
        <button class="btn btn-sm btn-delete" onclick="deleteAccount('${a.account_id}','${esc(a.in_game_name)}')">刪除</button>
      </td>
    </tr>`;
  }).join('');
  document.getElementById('accountStatusBar').textContent = `共 ${list.length} 筆${searchQ ? ` (篩選自 ${accounts.length})` : ''}`;
}

function toggleAccountSelect(accountId) {
  if (selectedAccounts.has(accountId)) selectedAccounts.delete(accountId);
  else selectedAccounts.add(accountId);
  renderAccounts();
}

function toggleSelectAllAccounts(checked) {
  const list = getFilteredAccountList();
  if (checked) list.forEach(a => selectedAccounts.add(a.account_id));
  else selectedAccounts.clear();
  renderAccounts();
}

function getFilteredAccountList() {
  const filterReady = document.getElementById('filterReadyOnly')?.checked;
  const searchQ = (document.getElementById('accountSearch')?.value || '').trim().toLowerCase();
  let list = accounts;
  if (filterReady) list = list.filter(a => a.current_status === 'READY');
  if (searchQ) list = list.filter(a =>
    a.in_game_name.toLowerCase().includes(searchQ) ||
    (a.notes && a.notes.toLowerCase().includes(searchQ)) ||
    (a.tags && a.tags.some(t => t.toLowerCase().includes(searchQ)))
  );
  return list;
}

async function batchDeleteAccounts() {
  const ids = [...selectedAccounts];
  if (ids.length === 0) return;
  if (!confirm(`確定刪除 ${ids.length} 個帳號？遊戲中的帳號將被跳過。`)) return;
  try {
    const result = await api('POST', '/accounts/batch-delete', { account_ids: ids });
    selectedAccounts.clear();
    addBatchLog(`批量刪除: ${result.deleted} 成功, ${result.skipped} 跳過`);
    refresh();
  } catch(e) { addBatchLog(`批量刪除失敗: ${e.message}`); }
}

function showEditAccount(accountId) {
  const a = accounts.find(x => x.account_id === accountId);
  if (!a) return;
  const groupOpts = groups.map(g => `<option value="${g.id}" ${g.id === a.group_id ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
  showModal('編輯帳號', `
    <input type="hidden" id="ef-id" value="${accountId}">
    <div class="form-group"><label>角色暱稱</label><input id="ef-name" value="${esc(a.in_game_name)}"></div>
    <div class="form-group"><label>登入平台</label>
      <select id="ef-platform">
        <option value="Garena" ${a.login_platform === 'Garena' ? 'selected' : ''}>Garena</option>
        <option value="Level Infinite" ${a.login_platform === 'Level Infinite' ? 'selected' : ''}>Level Infinite</option>
        <option value="Steam" ${a.login_platform === 'Steam' ? 'selected' : ''}>Steam</option>
        <option value="Epic Games" ${a.login_platform === 'Epic Games' ? 'selected' : ''}>Epic Games</option>
      </select>
    </div>
    <div class="form-group"><label>帳號群組</label><select id="ef-group"><option value="">未分組</option>${groupOpts}</select></div>
    <div class="form-group"><label>備註</label><textarea id="ef-notes" rows="2" placeholder="備註資訊...">${esc(a.notes || '')}</textarea></div>
    <div class="form-group"><label>標籤（逗號分隔）</label><input id="ef-tags" value="${esc((a.tags || []).join(','))}" placeholder="tag1,tag2"></div>
    <div class="form-actions">
      <button class="btn" onclick="closeModal()">取消</button>
      <button class="btn btn-primary" onclick="submitEditAccount()">儲存</button>
    </div>
  `);
}

async function submitEditAccount() {
  const id = document.getElementById('ef-id').value;
  const name = document.getElementById('ef-name').value.trim();
  if (!name) return;
  const tagsStr = document.getElementById('ef-tags').value.trim();
  const tags = tagsStr ? tagsStr.split(',').map(t => t.trim()).filter(Boolean) : [];
  try {
    await api('PUT', `/accounts/${id}`, {
      in_game_name: name,
      login_platform: document.getElementById('ef-platform').value,
      group_id: document.getElementById('ef-group').value || undefined,
      notes: document.getElementById('ef-notes').value.trim(),
      tags,
    });
    closeModal(); addBatchLog(`帳號 ${name} 已更新`); refresh();
  } catch(e) { addBatchLog(`更新失敗: ${e.message}`); }
}

function showAccountDetail(accountId) {
  const a = accounts.find(x => x.account_id === accountId);
  if (!a) return;
  api('GET', `/accounts/${accountId}`).then(full => {
    const agent = a.assigned_node_id ? nodes.find(n => n.node_id === a.assigned_node_id) : null;
    const g = groups.find(gr => gr.id === a.group_id);
    const accountTasks = tasks.filter(t => t.account_id === accountId).slice(-20);
    const lastTasks = accountTasks.length > 0 ? accountTasks.sort((x, y) => y.created_at.localeCompare(x.created_at)).slice(0, 10) : [];
    const tagHtml = (a.tags && a.tags.length) ? a.tags.map(t => `<span class="account-notes-tag">${esc(t)}</span>`).join(' ') : '-';
    showModal(`📋 ${esc(a.in_game_name)} - 詳細資訊`, `
      <div class="acc-detail-grid">
        <div class="acc-detail-item"><label>角色</label><span>${esc(a.in_game_name)}</span></div>
        <div class="acc-detail-item"><label>平台</label><span>${esc(a.login_platform || '-')}</span></div>
        <div class="acc-detail-item"><label>狀態</label><span><span class="status-tag tag-${(a.current_status||'').toLowerCase()}">${esc(a.current_status)}</span></span></div>
        <div class="acc-detail-item"><label>群組</label><span>${g ? esc(g.name) : '-'}</span></div>
        <div class="acc-detail-item"><label>設備</label><span>${agent ? esc(agent.node_name) : '-'}</span></div>
        <div class="acc-detail-item"><label>對局 / 收益</label><span>${a.total_matches || 0} / ${a.total_earnings ? '$' + a.total_earnings : '-'}</span></div>
        <div class="acc-detail-item"><label>憑證</label><span>${full.has_credential ? '✅ 已設定' : '❌ 未設定'}</span></div>
        <div class="acc-detail-item"><label>標籤</label><span>${tagHtml}</span></div>
        <div class="acc-detail-item"><label>建立者</label><span>${esc(a.created_by || '-')}</span></div>
        <div class="acc-detail-item"><label>建立時間</label><span style="font-size:11px;color:#6b7280">${a.created_at || '-'}</span></div>
      </div>
      ${a.last_error ? `<div class="acc-detail-section"><h4>⚠ 近期錯誤</h4><div class="detail-log"><div class="log-line error">${esc(a.last_error)} (${a.last_error_at || ''})</div></div></div>` : ''}
      ${a.notes ? `<div class="acc-detail-section"><h4>📝 備註</h4><div style="font-size:13px;color:#374151;background:#f8f9fa;padding:8px;border-radius:4px">${esc(a.notes)}</div></div>` : ''}
      ${lastTasks.length > 0 ? `<div class="acc-detail-section"><h4>近期任務</h4><div class="detail-log">${lastTasks.map(t =>
        `<div class="log-line ${t.status === 'FAILED' || t.status === 'EXPIRED' ? 'error' : t.status === 'SUCCESS' ? 'success' : 'info'}">[${t.created_at ? t.created_at.slice(5,16) : '--'}] ${t.status} ${t.script_name || ''}${t.error_message ? ': ' + esc(t.error_message) : ''}</div>`
      ).join('')}</div></div>` : ''}
      <div class="form-actions" style="margin-top:12px">
        <button class="btn" onclick="closeModal()">關閉</button>
        <button class="btn" onclick="closeModal();showEditAccount('${accountId}')">編輯</button>
      </div>
    `);
  }).catch(() => {
    showModal(`📋 ${esc(a.in_game_name)}`, `<p>無法載入詳細資訊</p><div class="form-actions"><button class="btn" onclick="closeModal()">關閉</button></div>`);
  });
}

function showAccountStatus(accountId) {
  const a = accounts.find(x => x.account_id === accountId);
  if (!a) return;
  const current = a.current_status;
  const statuses = [
    { value: 'READY', label: '就緒 (READY)' },
    { value: 'SUSPENDED', label: '暫停 (SUSPENDED)' },
    { value: 'EXPIRED', label: '過期 (EXPIRED)' },
    { value: 'BANNED', label: '停用 (BANNED)' },
    { value: 'MAINTENANCE', label: '維護 (MAINTENANCE)' },
  ];
  showModal('變更狀態', `
    <p style="margin-bottom:12px;color:#5f6368;font-size:13px">目前狀態：<span class="status-tag tag-${current.toLowerCase()}">${esc(current)}</span></p>
    <div style="display:flex;flex-direction:column;gap:8px">
      ${statuses.filter(s => s.value !== current).map(s =>
        `<button class="btn btn-block" onclick="changeAccountStatus('${accountId}','${s.value}')">${s.label}</button>`
      ).join('')}
    </div>
    <div class="form-actions"><button class="btn" onclick="closeModal()">取消</button></div>
  `);
}

async function changeAccountStatus(accountId, status) {
  try {
    await api('PATCH', `/accounts/${accountId}/status`, { status });
    closeModal(); addBatchLog(`✅ 帳號狀態已變更為 ${status}`); refresh();
  } catch(e) { addBatchLog(`❌ 狀態變更失敗: ${e.message}`); }
}

function showAddAccount() {
  const groupOpts = groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
  showModal('新增帳號', `
    <div class="form-group"><label>角色暱稱</label><input id="f-name" placeholder="遊戲內名稱"></div>
    <div class="form-group"><label>登入平台</label>
      <select id="f-platform"><option value="Garena">Garena</option><option value="Level Infinite">Level Infinite</option><option value="Steam">Steam</option><option value="Epic Games">Epic Games</option></select>
    </div>
    <div class="form-group"><label>帳號群組</label><select id="f-group"><option value="">未分組</option>${groupOpts}</select></div>
    <div class="form-actions">
      <button class="btn" onclick="closeModal()">取消</button>
      <button class="btn btn-primary" onclick="submitAccount()">建立</button>
    </div>
  `);
}

async function submitAccount() {
  const name = document.getElementById('f-name').value.trim();
  if (!name) return;
  try {
    await api('POST', '/accounts', {
      in_game_name: name,
      login_platform: document.getElementById('f-platform').value,
      group_id: document.getElementById('f-group').value || undefined,
    });
    closeModal(); addBatchLog(`帳號 ${name} 已建立`); refresh();
  } catch(e) { addBatchLog(`建立失敗: ${e.message}`); }
}

async function deleteAccount(id, name) {
  if (!confirm(`刪除帳號 ${name}？`)) return;
  try { await api('DELETE', `/accounts/${id}`); addBatchLog(`帳號 ${name} 已刪除`); refresh(); }
  catch(e) { addBatchLog(`刪除失敗: ${e.message}`); }
}

function showCredentialModal(accountId) {
  api('GET', `/accounts/${accountId}/credential`).then(async cred => {
    const has = cred.has_credential;
    const account = accounts.find(a => a.account_id === accountId);
    const name = account ? account.in_game_name : '';

    let apiToken = '', serverUrl = '';
    try {
      const me = await api('GET', '/auth/me');
      apiToken = me.api_token || 'YOUR_TOKEN';
      serverUrl = me.server_url || location.origin;
    } catch(e) { serverUrl = location.origin; }

    const psCmd = `.\\capture-credential.ps1 -ServerUrl "${serverUrl}" -AccountName "${name}" -ApiToken "${apiToken}"`;

    showModal(has ? `✅ ${name} - 憑證已設定` : `設定 ${name} 的憑證`, `
      <div class="cred-section">
        <div class="cred-section-title">📋 方法一：一鍵上傳（推薦）</div>
        <p class="cred-section-desc">在遊戲 PC 上開啟 PowerShell，貼上執行：</p>
        <div class="cred-code">${psCmd}</div>
        <button class="btn btn-sm" onclick="navigator.clipboard.writeText('${psCmd.replace(/\\/g,'\\\\').replace(/'/g,"\\'")}').then(()=>addBatchLog('✅ 指令已複製'))">📋 複製指令</button>
      </div>
      <div class="cred-section">
        <div class="cred-section-title">🔧 方法二：手動設定</div>
        <div class="form-group"><label>儲存類型</label>
          <select id="f-stype"><option value="FILE" ${has && cred.storage_type === 'FILE' ? 'selected' : ''}>FILE (檔案)</option>
          <option value="REGISTRY" ${has && cred.storage_type === 'REGISTRY' ? 'selected' : ''}>REGISTRY (註冊表)</option></select>
        </div>
        <div class="form-group"><label>檔案路徑</label>
          <input id="f-tpath" value="${has ? esc(cred.target_path) : '%APPDATA%\\DeltaForce\\token.dat'}" placeholder="ex: %APPDATA%\\DeltaForce\\token.dat">
        </div>
        <div class="form-group"><label>Base64 憑證內容</label>
          <textarea id="f-blob" rows="3" placeholder="貼上 Base64 字串">${has ? esc(cred.credential_blob || '') : ''}</textarea>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn" onclick="saveCredential('${accountId}')">儲存</button>
          ${has ? `<button class="btn" style="border-color:#3b1a1a;color:#ef4444" onclick="if(confirm('清除憑證？'))deleteCredential('${accountId}')">清除</button>` : ''}
        </div>
      </div>
      ${has ? `<p class="cred-has-cred">✅ 已設有憑證 (${cred.last_captured_at ? '更新: '+cred.last_captured_at : ''})</p>` : ''}
    `);
  });
}

async function saveCredential(accountId) {
  const fStype = document.getElementById('f-stype');
  const fTpath = document.getElementById('f-tpath');
  const fBlob = document.getElementById('f-blob');
  if (!fTpath || !fBlob) return;
  const body = {
    storage_type: fStype ? fStype.value : 'FILE',
    target_path: fTpath.value.trim(),
    credential_blob: fBlob.value.trim(),
    expires_at: null,
  };
  if (!body.target_path || !body.credential_blob) return;
  try { await api('PUT', `/accounts/${accountId}/credential`, body); closeModal(); addBatchLog('✅ 憑證已儲存'); refresh(); }
  catch(e) { addBatchLog(`❌ 儲存失敗: ${e.message}`); }
}

async function deleteCredential(accountId) {
  if (!confirm('清除憑證？')) return;
  try { await api('DELETE', `/accounts/${accountId}/credential`); closeModal(); addBatchLog('憑證已清除'); refresh(); }
  catch(e) { addBatchLog(`清除失敗: ${e.message}`); }
}

// === TASKS ===
function renderTasks() {
  const body = document.getElementById('tasksBody');
  const filter = document.getElementById('taskFilter')?.value;
  let list = tasks;
  if (filter) list = tasks.filter(t => t.status === filter);
  const recent = list.slice(0, 100);
  body.innerHTML = recent.map(t => `<tr>
    <td class="task-id">${t.task_id.slice(0,8)}</td>
    <td>${esc(t.in_game_name || t.account_id ? t.account_id.slice(0,8) : '-')}</td>
    <td>${esc(t.node_name || '-')}</td>
    <td class="muted">${esc(t.script_name || '-')}</td>
    <td class="muted-sm">${esc(t.map || '-')}</td>
    <td><span class="status-tag tag-${(t.status||'').toLowerCase()}">${esc(t.status)}</span></td>
    <td class="col-earnings">${t.earnings != null ? '$' + t.earnings : ''}</td>
    <td class="col-error">${esc(t.error_message || '')}</td>
    <td class="col-time">${t.created_at ? t.created_at.slice(5,16) : '-'}</td>
  </tr>`).join('');
  document.getElementById('taskCount').textContent = tasks.length;
}

// === BATCH ===
function renderBatchSelect() {
  const sel = document.getElementById('batchAccount');
  const current = sel.value;
  sel.innerHTML = '<option value="">— 帳號 —</option>' +
    accounts.filter(a => a.current_status === 'READY').map(a =>
      `<option value="${a.account_id}" ${a.account_id === current ? 'selected' : ''}>${esc(a.in_game_name)}</option>`
    ).join('');
}

function getSelectedNodeIds() {
  if (selectedNodes.size === 0) { addBatchLog('請先選取設備'); return []; }
  const ids = [...selectedNodes];
  const busyIds = ids.filter(id => {
    const n = nodes.find(x => x.node_id === id);
    return n && n.status === 'BUSY';
  });
  if (busyIds.length > 0) { addBatchLog(`⚠ ${busyIds.length} 台設備忙碌中，已跳過`); }
  return ids.filter(id => {
    const n = nodes.find(x => x.node_id === id);
    return n && n.status !== 'BUSY';
  });
}

async function batchAssignAccount() {
  const nodeIds = getSelectedNodeIds();
  if (nodeIds.length === 0) return;
  const accountId = document.getElementById('batchAccount').value;
  if (!accountId) { addBatchLog('請選擇帳號'); return; }
  const map = document.getElementById('batchMap')?.value || 'zero_dam';
  const diff = document.getElementById('batchDifficulty')?.value || '普通模式';
  const mission = document.getElementById('batchMission')?.value || null;
  const loot_strategy = document.getElementById('batchLootStrategy')?.value || null;
  const max_risk = document.getElementById('batchMaxRisk')?.value || null;
  let success = 0, fail = 0;
  for (const nodeId of nodeIds) {
    try { await api('POST', '/tasks', { account_id: accountId, node_id: nodeId, script_name: 'farm.js', map, difficulty: diff, mission, loot_strategy, max_risk }); success++; }
    catch(e) { fail++; }
  }
  addBatchLog(`指派完成: ${success} 成功, ${fail} 失敗`);
  selectedNodes.clear(); document.getElementById('selectedCount').textContent = '0';
  refresh();
}

async function batchLaunch() {
  const nodeIds = getSelectedNodeIds();
  if (nodeIds.length === 0) return;
  const script = document.getElementById('batchScript').value.trim() || 'farm.js';
  const map = document.getElementById('batchMap')?.value || 'zero_dam';
  const diff = document.getElementById('batchDifficulty')?.value || '普通模式';
  const mission = document.getElementById('batchMission')?.value || null;
  const loot_strategy = document.getElementById('batchLootStrategy')?.value || null;
  const max_risk = document.getElementById('batchMaxRisk')?.value || null;
  let success = 0, fail = 0;
  for (const nodeId of nodeIds) {
    try {
      const acct = accounts.find(a => a.assigned_node_id === nodeId);
      if (!acct) { fail++; continue; }
      await api('POST', '/tasks', { account_id: acct.account_id, node_id: nodeId, script_name: script, map, difficulty: diff, mission, loot_strategy, max_risk });
      success++;
    } catch(e) { fail++; }
  }
  addBatchLog(`啟動: ${success} 成功, ${fail} 失敗`);
  refresh();
}

async function batchStop() {
  const nodeIds = getSelectedNodeIds();
  if (nodeIds.length === 0) {
    if (confirm('未選取設備，是否停止全部任務？')) {
      // stop all
      const activeTasks = tasks.filter(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS');
      let count = 0;
      for (const t of activeTasks) {
        try { await api('POST', `/tasks/${t.task_id}/cancel`); count++; } catch(_) {}
      }
      addBatchLog(`已停止 ${count} 個任務`);
    }
    return;
  }
  const activeTasks = tasks.filter(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS');
  let count = 0;
  for (const t of activeTasks) {
    if (nodeIds.includes(t.node_id)) {
      try { await api('POST', `/tasks/${t.task_id}/cancel`); count++; } catch(_) {}
    }
  }
  addBatchLog(`已停止 ${count} 個任務`);
  selectedNodes.clear(); document.getElementById('selectedCount').textContent = '0';
  refresh();
}

async function emergencyStopAll() {
  if (!confirm('確定緊急停止全部任務？')) return;
  const activeTasks = tasks.filter(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS');
  let count = 0;
  for (const t of activeTasks) {
    try { await api('POST', `/tasks/${t.task_id}/cancel`); count++; } catch(_) {}
  }
  addBatchLog(`緊急停止: ${count} 個任務已取消`);
  refresh();
}

function addBatchLog(msg) {
  const el = document.getElementById('batchLog');
  const empty = el.querySelector('.log-empty');
  if (empty) empty.remove();
  const t = new Date().toLocaleTimeString();
  const div = document.createElement('div');
  div.className = 'log-line';
  div.textContent = `[${t}] ${msg}`;
  el.appendChild(div); el.scrollTop = el.scrollHeight;
}

// === NODE DETAIL MODAL ===
function showNodeDetail(nodeId) {
  const n = nodes.find(x => x.node_id === nodeId);
  if (!n) return;
  const account = accounts.find(a => a.assigned_node_id === nodeId);
  const nodeTasks = tasks.filter(t => t.node_id === nodeId).slice(-15);
  const screenshot = n._screenshot || null;
  const logLines = nodeTasks.map(t =>
    `<div class="log-line ${t.status === 'FAILED' || t.status === 'EXPIRED' ? 'error' : t.status === 'SUCCESS' ? 'success' : 'info'}">[${t.created_at ? t.created_at.slice(5,16) : '--'}] ${t.status} ${t.script_name || ''}${t.error_message ? ': ' + t.error_message : ''}</div>`
  ).join('') || '<div class="log-line">尚無任務記錄</div>';

  showModal('設備詳細', `
    ${screenshot ? `<img src="${esc(screenshot)}" class="screenshot-view screenshot-clickable" onclick="window.open(this.src)">` : ''}
    <div class="detail-grid">
      <div class="detail-item"><div class="detail-label">設備</div><div class="detail-value">${esc(n.node_name)}</div></div>
      <div class="detail-item"><div class="detail-label">狀態</div><div class="detail-value"><span class="status-tag tag-${(n.status||'').toLowerCase()}">${esc(n.status)}</span></div></div>
      <div class="detail-item"><div class="detail-label">IP</div><div class="detail-value">${esc(n.ip_address || '-')}</div></div>
      <div class="detail-item"><div class="detail-label">平台</div><div class="detail-value">${esc(n.platform || '-')}</div></div>
      <div class="detail-item"><div class="detail-label">帳號</div><div class="detail-value">${account ? esc(account.in_game_name) : '-'}</div></div>
      <div class="detail-item"><div class="detail-label">CPU</div><div class="detail-value">${n.cpu_usage != null ? n.cpu_usage + '%' : '-'}</div></div>
      <div class="detail-item"><div class="detail-label">記憶體</div><div class="detail-value">${n.memory_usage != null ? n.memory_usage + '%' : '-'}</div></div>
      <div class="detail-item"><div class="detail-label">最後心跳</div><div class="detail-value" style="font-size:10px;color:#6b7280">${n.last_heartbeat || '-'}</div></div>
    </div>
    <div class="detail-section"><h4>近期任務</h4><div class="detail-log">${logLines}</div></div>
  `);
}

function showScreenshot(url) {
  showModal('即時截圖', `<img src="${decodeURI(url)}" class="screenshot-view" style="cursor:pointer;max-width:100%" onclick="window.open(this.src)">`);
}

// === ROTATIONS ===
function renderRotations() {
  api('GET', '/rotations').then(data => {
    const rotations = data.rotations || [];
    const logs = data.logs || [];
    const el = document.getElementById('rotationList');

    if (rotations.length === 0) {
      el.innerHTML = '<div class="empty-state">尚無排程輪替，點擊「+ 新增輪替」建立</div>';
      return;
    }

    el.innerHTML = rotations.map(r => {
      const rLogs = logs.filter(l => l.rotation_id === r.rotation_id);
      const currentAId = r.account_ids[r.current_index];
      const currentAcct = accounts.find(a => a.account_id === currentAId);
      const agent = nodes.find(n => n.node_id === r.node_id);

      const scheduleStr = r.schedule_start && r.schedule_end ? `${r.schedule_start}-${r.schedule_end}` : '全天';
      const dayNames = ['日','一','二','三','四','五','六'];
      const dayStr = r.schedule_days && r.schedule_days.length > 0 ? r.schedule_days.map(d => dayNames[d]).join('') : '每天';

      return `<div class="rotation-card">
        <div class="rotation-header">
          <span class="rotation-name">${esc(r.name)}</span>
          <span class="rotation-status ${r.enabled ? 'on' : 'off'}">${r.enabled ? '執行中' : '已暫停'}</span>
        </div>
        <div class="rotation-body">
          <div><div class="rb-label">設備</div><div class="rb-value">${agent ? esc(agent.node_name) : esc(r.node_id.slice(0,8))}</div></div>
          <div><div class="rb-label">帳號數</div><div class="rb-value">${r.account_ids.length} 個</div></div>
          <div><div class="rb-label">每帳號局數</div><div class="rb-value">${r.max_matches} 局</div></div>
          <div><div class="rb-label">當前帳號</div><div class="rb-value">${currentAcct ? esc(currentAcct.in_game_name) : '-'}</div></div>
          <div><div class="rb-label">休息間隔</div><div class="rb-value">${r.idle_min_sec}-${r.idle_max_sec} 秒</div></div>
          <div><div class="rb-label">已運行</div><div class="rb-value">${rLogs.reduce((s, l) => s + (l.matches || 0), 0)} 局</div></div>
          <div><div class="rb-label">排程</div><div class="rb-value">${scheduleStr} ${dayStr}</div></div>
        </div>
        <div class="rotation-accounts">
          ${r.account_ids.map((aid, i) => {
            const acct = accounts.find(a => a.account_id === aid);
            const log = rLogs.find(l => l.account_id === aid);
            const isActive = i === r.current_index;
            return `<span class="rotation-account-tag ${isActive ? 'active' : ''}">${acct ? esc(acct.in_game_name) : aid.slice(0,8)}${log ? ` (${log.matches}局)` : ''}${isActive ? ' ◀' : ''}</span>`;
          }).join('')}
        </div>
        ${rLogs.length > 0 ? `<div class="rotation-log-list">${rLogs.slice(-5).map(l => `<div class="rotation-log-entry">${esc(l.account_id.slice(0,8))}: ${l.matches} 局 (${l.last_match_at || l.started_at})</div>`).join('')}</div>` : ''}
        <div class="rotation-actions">
          <button class="btn btn-sm" onclick="toggleRotation('${r.rotation_id}')">${r.enabled ? '⏸ 暫停' : '▶ 啟用'}</button>
          <button class="btn btn-sm" onclick="editRotation('${r.rotation_id}')">編輯</button>
          <button class="btn btn-sm btn-delete" onclick="deleteRotation('${r.rotation_id}')">刪除</button>
        </div>
      </div>`;
    }).join('');
  }).catch(() => {});
}

function showAddRotation() {
  const nodeOpts = nodes.map(n => `<option value="${n.node_id}">${esc(n.node_name)} [${n.status}]</option>`).join('');
  const dayOpts = ['日','一','二','三','四','五','六'].map((d, i) => `<label style="font-size:10px;color:#9ca3af;display:flex;align-items:center;gap:2px"><input type="checkbox" value="${i}" checked> ${d}</label>`).join('');
  showModal('新增輪替排程', `
    <div class="form-group"><label>輪替名稱</label><input id="rf-name" value="自動輪替" placeholder="名稱"></div>
    <div class="form-group"><label>目標設備</label><select id="rf-node">${nodeOpts}</select></div>
    <div class="form-group"><label>輪替帳號 (Ctrl+點選多個)</label><select id="rf-accounts" multiple style="height:120px">${accounts.filter(a => a.current_status === 'READY').map(a => `<option value="${a.account_id}">${esc(a.in_game_name)}</option>`).join('')}</select></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <div class="form-group"><label>每帳號最大局數</label><input id="rf-matches" type="number" value="5" min="1"></div>
      <div class="form-group"><label>最大分鐘數</label><input id="rf-minutes" type="number" value="180" min="1"></div>
      <div class="form-group"><label>最少休息(秒)</label><input id="rf-idle-min" type="number" value="180" min="0"></div>
      <div class="form-group"><label>最多休息(秒)</label><input id="rf-idle-max" type="number" value="480" min="0"></div>
    </div>
    <div class="form-group"><label>排程時段（選填）</label>
      <div class="time-range">
        <input id="rf-sched-start" type="time" class="time-input"> 至
        <input id="rf-sched-end" type="time" class="time-input">
      </div>
    </div>
    <div class="form-group"><label>執行日</label><div class="day-options">${dayOpts}</div></div>
    <div class="form-actions">
      <button class="btn" onclick="closeModal()">取消</button>
      <button class="btn btn-primary" onclick="submitRotation()">建立</button>
    </div>
  `);
}

async function submitRotation() {
  const name = document.getElementById('rf-name').value.trim();
  const nodeId = document.getElementById('rf-node').value;
  const sel = document.getElementById('rf-accounts');
  const accountIds = Array.from(sel.selectedOptions).map(o => o.value);
  const maxMatches = parseInt(document.getElementById('rf-matches').value) || 5;
  const maxMinutes = parseInt(document.getElementById('rf-minutes').value) || 180;
  const idleMin = parseInt(document.getElementById('rf-idle-min').value) || 180;
  const idleMax = parseInt(document.getElementById('rf-idle-max').value) || 480;
  const schedStart = document.getElementById('rf-sched-start')?.value || null;
  const schedEnd = document.getElementById('rf-sched-end')?.value || null;
  const dayCbs = document.querySelectorAll('#modalBody input[type=checkbox]');
  const schedDays = Array.from(dayCbs).filter(cb => cb.checked).map(cb => parseInt(cb.value));

  if (!name || !nodeId || accountIds.length === 0) { addBatchLog('請填寫完整資訊'); return; }
  if (accountIds.length < 2) { addBatchLog('輪替至少需要 2 個帳號'); return; }

  try {
    await api('POST', '/rotations', { node_id: nodeId, name, account_ids: accountIds, max_matches: maxMatches, max_minutes: maxMinutes, idle_min_sec: idleMin, idle_max_sec: idleMax, schedule_start: schedStart, schedule_end: schedEnd, schedule_days: schedDays.length === 7 ? [] : schedDays });
    closeModal(); addBatchLog('✅ 輪替已建立'); if (activeView === 'rotations') renderRotations();
  } catch(e) { addBatchLog(`❌ 建立失敗: ${e.message}`); }
}

async function toggleRotation(rotationId) {
  try {
    const r = await api('POST', `/rotations/${rotationId}/toggle`);
    addBatchLog(r.enabled ? '▶ 輪替已啟用' : '⏸ 輪替已暫停');
    renderRotations();
  } catch(e) { addBatchLog(`操作失敗: ${e.message}`); }
}

async function deleteRotation(id) {
  if (!confirm('刪除此輪替？')) return;
  try { await api('DELETE', `/rotations/${id}`); addBatchLog('已刪除'); renderRotations(); }
  catch(e) { addBatchLog(`刪除失敗: ${e.message}`); }
}

function editRotation(rotationId) {
  api('GET', `/rotations/${rotationId}`).then(data => {
    const r = data.rotation;
    const nodeOpts = nodes.map(n => `<option value="${n.node_id}" ${n.node_id === r.node_id ? 'selected' : ''}>${esc(n.node_name)}</option>`).join('');
    const dayOpts = ['日','一','二','三','四','五','六'].map((d, i) => `<label style="font-size:10px;color:#9ca3af;display:flex;align-items:center;gap:2px"><input type="checkbox" value="${i}" ${!r.schedule_days || r.schedule_days.length === 0 || r.schedule_days.includes(i) ? 'checked' : ''}> ${d}</label>`).join('');
    showModal('編輯輪替', `
      <div class="form-group"><label>輪替名稱</label><input id="rf-name" value="${esc(r.name)}"></div>
      <div class="form-group"><label>目標設備</label><select id="rf-node">${nodeOpts}</select></div>
      <div class="form-group"><label>輪替帳號</label><select id="rf-accounts" multiple style="height:120px">${accounts.map(a => `<option value="${a.account_id}" ${r.account_ids.includes(a.account_id) ? 'selected' : ''}>${esc(a.in_game_name)}</option>`).join('')}</select></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="form-group"><label>每帳號局數</label><input id="rf-matches" type="number" value="${r.max_matches}" min="1"></div>
        <div class="form-group"><label>最大分鐘數</label><input id="rf-minutes" type="number" value="${r.max_minutes}" min="1"></div>
        <div class="form-group"><label>最少休息(秒)</label><input id="rf-idle-min" type="number" value="${r.idle_min_sec}" min="0"></div>
        <div class="form-group"><label>最多休息(秒)</label><input id="rf-idle-max" type="number" value="${r.idle_max_sec}" min="0"></div>
      </div>
      <div class="form-group"><label>排程時段（選填）</label>
        <div class="time-range">
          <input id="rf-sched-start" type="time" value="${r.schedule_start || ''}" class="time-input"> 至
          <input id="rf-sched-end" type="time" value="${r.schedule_end || ''}" class="time-input">
        </div>
      </div>
      <div class="form-group"><label>執行日</label><div class="day-options">${dayOpts}</div></div>
      <div class="form-actions">
        <button class="btn" onclick="closeModal()">取消</button>
        <button class="btn btn-primary" onclick="updateRotation('${rotationId}')">儲存</button>
      </div>
    `);
  });
}

async function updateRotation(rotationId) {
  const name = document.getElementById('rf-name').value.trim();
  const nodeId = document.getElementById('rf-node').value;
  const sel = document.getElementById('rf-accounts');
  const accountIds = Array.from(sel.selectedOptions).map(o => o.value);
  const maxMatches = parseInt(document.getElementById('rf-matches').value) || 5;
  const maxMinutes = parseInt(document.getElementById('rf-minutes').value) || 180;
  const idleMin = parseInt(document.getElementById('rf-idle-min').value) || 180;
  const idleMax = parseInt(document.getElementById('rf-idle-max').value) || 480;
  const schedStart = document.getElementById('rf-sched-start')?.value || null;
  const schedEnd = document.getElementById('rf-sched-end')?.value || null;
  const dayCbs = document.querySelectorAll('#modalBody input[type=checkbox]');
  const schedDays = Array.from(dayCbs).filter(cb => cb.checked).map(cb => parseInt(cb.value));

  try {
    await api('PUT', `/rotations/${rotationId}`, { name, node_id: nodeId, account_ids: accountIds, max_matches: maxMatches, max_minutes: maxMinutes, idle_min_sec: idleMin, idle_max_sec: idleMax, schedule_start: schedStart, schedule_end: schedEnd, schedule_days: schedDays.length === 7 ? [] : schedDays });
    closeModal(); addBatchLog('✅ 輪替已更新'); renderRotations();
  } catch(e) { addBatchLog(`❌ 更新失敗: ${e.message}`); }
}

// === GROUPS & MATRIX ===
function renderGroups() {
  renderGroupList('accGroupList', 'account');
  renderGroupList('devGroupList', 'device');
  renderMatrix();
}

function renderGroupList(containerId, type) {
  const el = document.getElementById(containerId);
  const list = type === 'account' ? groups.filter(g => g.type === 'account' || !g.type) : groups.filter(g => g.type === 'device');
  if (list.length === 0) {
    el.innerHTML = '<div style="color:#4b5563;font-size:10px;padding:6px">尚無群組</div>'; return;
  }
  el.innerHTML = list.map(g => {
    const count = type === 'account'
      ? accounts.filter(a => a.group_id === g.id).length
      : nodes.filter(n => n.group_id === g.id).length;
    return `<div class="group-item">
      <span>${esc(g.name)}</span>
      <span class="group-count">${count} 項</span>
      <span class="group-del" onclick="deleteGroup('${g.id}')">×</span>
    </div>`;
  }).join('');
}

async function createAccountGroup() {
  const name = document.getElementById('newAccGroup').value.trim();
  if (!name) return;
  try { await api('POST', '/accounts/groups', { name, type: 'account' }); document.getElementById('newAccGroup').value = ''; refreshGroups(); }
  catch(e) { addBatchLog(`建立失敗: ${e.message}`); }
}

async function createDeviceGroup() {
  const name = document.getElementById('newDevGroup').value.trim();
  if (!name) return;
  try { await api('POST', '/accounts/groups', { name, type: 'device' }); document.getElementById('newDevGroup').value = ''; refreshGroups(); }
  catch(e) { addBatchLog(`建立失敗: ${e.message}`); }
}

async function deleteGroup(id) {
  if (!confirm('刪除群組？')) return;
  try { await api('DELETE', `/accounts/groups/${id}`); refreshGroups(); }
  catch(e) { addBatchLog(`刪除失敗: ${e.message}`); }
}

async function refreshGroups() {
  const grpData = await api('GET', '/accounts/groups').catch(() => []);
  groups = Array.isArray(grpData) ? grpData : [];
  renderGroups();
}

function showMatrixPairing() {
  document.querySelectorAll('.sidebar-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.sub-view').forEach(v => v.classList.remove('active'));
  const btn = document.querySelector('[data-view="groups"]');
  if (btn) btn.classList.add('active');
  document.getElementById('view-groups').classList.add('active');
  document.getElementById('subViews').style.display = 'block';
  document.getElementById('devicePanel').style.display = 'none';
  document.getElementById('batchPanel').style.display = 'none';
  activeView = 'groups';
  renderGroups();
}

function renderMatrix() {
  const container = document.getElementById('matrixContainer');
  const accGroups = groups.filter(g => g.type === 'account' || !g.type);
  const devGroups = groups.filter(g => g.type === 'device');

  if (accGroups.length === 0 || devGroups.length === 0) {
    container.innerHTML = '<div class="empty-state">請同時建立帳號群組與設備群組進行配對</div>';
    return;
  }

  let html = '<table class="matrix-table"><thead><tr><th></th>';
  for (const dg of devGroups) html += `<th>${esc(dg.name)}</th>`;
  html += '</tr></thead><tbody>';

  for (const ag of accGroups) {
    html += `<tr><td class="matrix-row-label">${esc(ag.name)}</td>`;
    for (const dg of devGroups) {
      const key = `${ag.id}:${dg.id}`;
      const active = !!matrixPairs[key];
      html += `<td><div class="matrix-cell ${active ? 'active' : ''}" onclick="toggleMatrixPair('${ag.id}','${dg.id}')"></div></td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table>';
  container.innerHTML = html;
}

function toggleMatrixPair(accGroupId, devGroupId) {
  const key = `${accGroupId}:${devGroupId}`;
  if (matrixPairs[key]) delete matrixPairs[key];
  else matrixPairs[key] = true;
  renderMatrix();
}

async function executeMatrixPairing() {
  const pairs = Object.keys(matrixPairs);
  if (pairs.length === 0) { document.getElementById('matrixResult').textContent = '請先選取配對'; return; }

  let totalDispatched = 0;
  let totalSkipped = 0;

  for (const key of pairs) {
    const [accGroupId, devGroupId] = key.split(':');
    const groupAccounts = accounts.filter(a => a.group_id === accGroupId && a.current_status === 'READY');
    const groupNodes = nodes.filter(n => n.group_id === devGroupId && n.status === 'ONLINE');

    const pairsToDispatch = Math.min(groupAccounts.length, groupNodes.length);
    const mission = document.getElementById('batchMission')?.value || null;
    const loot_strategy = document.getElementById('batchLootStrategy')?.value || null;
    const max_risk = document.getElementById('batchMaxRisk')?.value || null;
    for (let i = 0; i < pairsToDispatch; i++) {
      const acct = groupAccounts[i];
      const node = groupNodes[i];
      try {
        await api('POST', '/tasks', {
          account_id: acct.account_id,
          node_id: node.node_id,
          script_name: 'farm.js',
          map: 'zero_dam',
          difficulty: '普通模式',
          mission, loot_strategy, max_risk,
        });
        totalDispatched++;
      } catch(e) { totalSkipped++; }
    }
    if (groupAccounts.length !== groupNodes.length) totalSkipped += Math.abs(groupAccounts.length - groupNodes.length);
  }

  const resultEl = document.getElementById('matrixResult');
  resultEl.textContent = `配對完成: ${totalDispatched} 已下發, ${totalSkipped} 跳過`;
  refresh();
  setTimeout(() => { resultEl.textContent = ''; }, 5000);
}

// === MODAL ===
function showModal(title, bodyHtml) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHtml;
  document.getElementById('modalOverlay').classList.add('open');
}
function closeModal() { document.getElementById('modalOverlay').classList.remove('open'); }

// === ESCAPE ===
function esc(s) {
  if (s == null) return '';
  const d = document.createElement('div');
  d.textContent = String(s);
  return d.innerHTML;
}

// === LOGIN FLOW ===
const LOGIN_STAGES = [
  { key: 'DISPATCHED', label: '任務下發', icon: '📨' },
  { key: 'STAGE_1_KILL_PROCESS', label: '終止遊戲程序', icon: '🛑' },
  { key: 'STAGE_2_INJECTING', label: '注入憑證', icon: '🔑' },
  { key: 'STAGE_3_LAUNCHING', label: '啟動遊戲', icon: '🚀' },
  { key: 'STAGE_3_SCRIPT', label: '執行腳本', icon: '⚙' },
  { key: 'STAGE_4_SUCCESS', label: '完成', icon: '✅' },
  { key: 'STAGE_4_FAILED', label: '失敗', icon: '❌' },
];

let loginStageStatus = {};

function resetLoginStages() {
  loginStageStatus = {};
  LOGIN_STAGES.forEach(s => { loginStageStatus[s.key] = 'pending'; });
}

function getStageIcon(stageKey) {
  const s = LOGIN_STAGES.find(x => x.key === stageKey);
  return s ? s.icon : '•';
}

function getStageLabel(stageKey) {
  const s = LOGIN_STAGES.find(x => x.key === stageKey);
  return s ? s.label : stageKey;
}

async function showLoginFlow(accountId) {
  const acct = accounts.find(a => a.account_id === accountId);
  if (!acct) return;

  let hasCred = false;
  try {
    const cred = await api('GET', `/accounts/${accountId}/credential`);
    hasCred = cred.has_credential;
  } catch(e) {}
  if (!hasCred) {
      showModal('憑證缺失', `<p class="cred-missing-warning">⚠ 此帳號尚未設定憑證</p>
        <p class="cred-missing-desc">請先點擊「管理」按鈕，輸入憑證資料後再進行連線登入。</p>
      <div class="form-actions"><button class="btn" onclick="closeModal()">關閉</button>
      <button class="btn btn-primary" onclick="closeModal();showCredentialModal('${accountId}')">前往設定憑證</button></div>`);
    return;
  }

  if (acct.current_status === 'IN_GAME') {
    if (!confirm(`帳號 ${acct.in_game_name} 已在遊戲中，是否重新登入？`)) return;
  }

  const onlineNodes = nodes.filter(n => n.status === 'ONLINE');
  const busyNodes = nodes.filter(n => n.status === 'BUSY');
  const availableNodes = onlineNodes.filter(n => !acct.assigned_node_id || n.node_id === acct.assigned_node_id);

  if (availableNodes.length === 0 && onlineNodes.length === 0) {
    showModal('無可用設備', '<p class="no-device-warn">沒有在線設備可供登入</p><div class="form-actions"><button class="btn" onclick="closeModal()">關閉</button></div>');
    return;
  }

  const nodeOpts = availableNodes.length > 0 ? availableNodes : onlineNodes;
  const nodeOptions = nodeOpts.map(n => {
    const isBound = acct.assigned_node_id === n.node_id;
    return `<option value="${n.node_id}" ${isBound ? 'selected' : ''}>${esc(n.node_name)} ${isBound ? '(已綁定)' : ''}</option>`;
  }).join('');

  const busyNote = busyNodes.length > 0 ? `<p class="busy-note">⚠ ${busyNodes.length} 台設備忙碌中，僅顯示空閒設備</p>` : '';

  showModal(`連線登入 — ${esc(acct.in_game_name)}`, `
    <div class="form-group"><label>選擇目標設備</label>
      <select id="loginNodeSelect">${nodeOptions}</select>
    </div>
    ${busyNote}
    <div class="form-group" style="margin-top:8px"><label>啟動腳本 (可選)</label>
      <select id="loginScriptSelect">
        <option value="">不執行腳本 (僅登入)</option>
        <option value="farm.js" selected>farm.js (自動匹配)</option>
      </select>
    </div>
    <div class="form-group"><label>目標地圖</label>
      <select id="loginMapSelect">
        <option value="zero_dam">零號大壩</option>
        <option value="long_zone">長弓溪谷</option>
      </select>
    </div>
    <div class="form-group"><label>難度模式</label>
      <select id="loginDiffSelect">
        <option value="普通模式">普通模式</option>
      </select>
    </div>
    <div class="form-group"><label>任務模式</label>
      <select id="loginMissionSelect">
        <option value="">預設</option>
        <option value="tactical_evac">戰術撤離</option>
        <option value="boss_hunt">首領獵殺</option>
        <option value="data_scan">資料掃描</option>
        <option value="supply_dispatch">補給派遣</option>
        <option value="elite_patrol">精銳巡邏</option>
      </select>
    </div>
    <div class="form-group"><label>搜刮策略</label>
      <select id="loginLootStrategy">
        <option value="speed">速刷撤離</option>
        <option value="safe">穩健搜索</option>
        <option value="aggressive">激進搜刮</option>
        <option value="mission">任務優先</option>
      </select>
    </div>
    <div class="form-group"><label>最大風險</label>
      <select id="loginMaxRisk">
        <option value="low">低</option>
        <option value="medium" selected>中</option>
        <option value="high">高（全區域）</option>
      </select>
    </div>
    <div class="form-actions">
      <button class="btn" onclick="closeModal()">取消</button>
      <button class="btn btn-primary" onclick="closeModal();startLogin('${accountId}')">開始連線</button>
    </div>
  `);
}

async function startLogin(accountId) {
  const nodeId = document.getElementById('loginNodeSelect')?.value;
  const scriptName = document.getElementById('loginScriptSelect')?.value || null;
  const map = document.getElementById('loginMapSelect')?.value || 'zero_dam';
  const diff = document.getElementById('loginDiffSelect')?.value || '普通模式';
  const mission = document.getElementById('loginMissionSelect')?.value || null;
  const loot_strategy = document.getElementById('loginLootStrategy')?.value || null;
  const max_risk = document.getElementById('loginMaxRisk')?.value || null;

  if (!nodeId) { addBatchLog('登入失敗：未選擇設備'); return; }

  resetLoginStages();
  activeLoginTaskId = null;

  showLoginProgressModal('連線登入中...');

  try {
    const result = await api('POST', '/tasks', {
      account_id: accountId,
      node_id: nodeId,
      script_name: scriptName,
      map,
      difficulty: diff,
      mission,
      loot_strategy,
      max_risk,
    });
    activeLoginTaskId = result.task_id;
    updateLoginProgress('DISPATCHED', true);
    addBatchLog(`登入任務已建立: ${result.task_id.slice(0,8)}`);
    refresh();
  } catch(e) {
    updateLoginProgress('STAGE_4_FAILED', false, e.message);
    addBatchLog(`登入失敗: ${e.message}`);
  }
}

function showLoginProgressModal(title) {
  document.getElementById('loginModalTitle').textContent = title || '連線登入中...';
  const stepsHtml = LOGIN_STAGES.map(s => `
    <div class="progress-step pending" id="login-step-${s.key}">
      <span class="step-icon">${s.icon}</span>
      <span class="step-label">${s.label}</span>
      <span class="step-detail" id="login-step-detail-${s.key}"></span>
    </div>
  `).join('');
  document.getElementById('loginProgress').innerHTML = stepsHtml;
  document.getElementById('loginResult').style.display = 'none';
  document.getElementById('loginModalActions').style.display = 'none';
  document.getElementById('loginModalOverlay').classList.add('open');
}

function updateLoginProgress(stageKey, success, errorMessage, earnings) {
  const el = document.getElementById(`login-step-${stageKey}`);
  const detailEl = document.getElementById(`login-step-detail-${stageKey}`);
  if (el) {
    el.className = 'progress-step ' + (success === false ? 'failed' : success ? 'done' : 'active');
    if (success && stageKey === 'STAGE_4_SUCCESS') {
      const earningsText = earnings ? ` 收益: $${earnings}` : '';
      if (detailEl) detailEl.textContent = '✓ 成功' + earningsText;
      document.getElementById('loginModalTitle').textContent = '✅ 連線完成';
    } else if (success === false) {
      if (detailEl) detailEl.textContent = errorMessage || '失敗';
      document.getElementById('loginModalTitle').textContent = '❌ 連線失敗';
    } else {
      if (detailEl) detailEl.textContent = '進行中...';
    }
  }

  let found = false;
  for (const s of LOGIN_STAGES) {
    const stageEl = document.getElementById(`login-step-${s.key}`);
    if (stageEl && !found && s.key !== stageKey) {
      stageEl.className = 'progress-step done';
      const sd = document.getElementById(`login-step-detail-${s.key}`);
      if (sd && !sd.textContent) sd.textContent = '✓';
    }
    if (s.key === stageKey) found = true;
    if (found && s.key !== stageKey) {
      const stageEl2 = document.getElementById(`login-step-${s.key}`);
      if (stageEl2) stageEl2.className = 'progress-step pending';
    }
  }

  if (stageKey === 'STAGE_4_SUCCESS' || stageKey === 'STAGE_4_FAILED' || success === false) {
    document.getElementById('loginModalActions').style.display = 'flex';
    document.getElementById('loginResult').style.display = 'block';
    document.getElementById('loginResult').innerHTML =
      `<div class="login-result-box">
        ${success === false ? `<span class="login-result-fail">❌ ${esc(errorMessage || '連線失敗')}</span>` : `<span class="login-result-ok">✅ 連線成功${earnings ? ', 收益 $' + earnings : ''}</span>`}
      </div>`;
    if (success !== false) activeLoginTaskId = null;
    refresh();
  }
}

function closeLoginModal() {
  document.getElementById('loginModalOverlay').classList.remove('open');
  activeLoginTaskId = null;
}

// === GLOBALS ===
window.handleLogin = handleLogin;
window.handleLogout = handleLogout;
window.handleRegister = handleRegister;
window.toggleAuthMode = toggleAuthMode;
window.showNodeDetail = showNodeDetail;
window.toggleNode = toggleNode;
window.showAddAccount = showAddAccount;
window.submitAccount = submitAccount;
window.deleteAccount = deleteAccount;
window.showCredentialModal = showCredentialModal;
window.saveCredential = saveCredential;
window.deleteCredential = deleteCredential;
window.showModal = showModal;
window.closeModal = closeModal;
window.batchAssignAccount = batchAssignAccount;
window.batchLaunch = batchLaunch;
window.batchStop = batchStop;
window.selectAll = selectAll;
window.deselectAll = deselectAll;
window.selectReady = selectReady;
window.createAccountGroup = createAccountGroup;
window.createDeviceGroup = createDeviceGroup;
window.deleteGroup = deleteGroup;
window.showMatrixPairing = showMatrixPairing;
window.renderRotations = renderRotations;
window.showAddRotation = showAddRotation;
window.submitRotation = submitRotation;
window.toggleRotation = toggleRotation;
window.editRotation = editRotation;
window.updateRotation = updateRotation;
window.deleteRotation = deleteRotation;
window.toggleMatrixPair = toggleMatrixPair;
window.executeMatrixPairing = executeMatrixPairing;
window.showScreenshot = showScreenshot;
window.showLoginFlow = showLoginFlow;
window.startLogin = startLogin;
window.closeLoginModal = closeLoginModal;
window.showEditAccount = showEditAccount;
window.submitEditAccount = submitEditAccount;
window.showAccountDetail = showAccountDetail;
window.batchDeleteAccounts = batchDeleteAccounts;
window.toggleSelectAllAccounts = toggleSelectAllAccounts;
window.toggleAccountSelect = toggleAccountSelect;
window.showAccountStatus = showAccountStatus;