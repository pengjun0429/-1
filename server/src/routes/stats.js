const { Router } = require('express');
const { AccountModel, AgentModel, TaskModel, RotationModel, RotationLogModel } = require('../db');

const router = Router();

router.get('/overview', (req, res) => {
  const accounts = AccountModel.list();
  const agents = AgentModel.list();
  const tasks = TaskModel.list();
  const rotations = RotationModel.list();

  const totalAccounts = accounts.length;
  const readyAccounts = accounts.filter(a => a.current_status === 'READY').length;
  const inGameAccounts = accounts.filter(a => a.current_status === 'IN_GAME').length;
  const expiredAccounts = accounts.filter(a => a.current_status === 'EXPIRED' || a.current_status === 'BANNED').length;

  const onlineAgents = agents.filter(a => a.status === 'ONLINE').length;
  const busyAgents = agents.filter(a => a.status === 'BUSY').length;

  const today = new Date().toISOString().slice(0, 10);
  const tasksToday = tasks.filter(t => t.created_at && t.created_at.slice(0, 10) === today);
  const succeededToday = tasksToday.filter(t => t.status === 'SUCCESS').length;
  const failedToday = tasksToday.filter(t => t.status === 'FAILED').length;

  const db = require('../db').getRaw();
  const stats = db.stats || {};

  const totalEarnings = accounts.reduce((s, a) => s + (a.total_earnings || 0), 0);
  const totalMatches = accounts.reduce((s, a) => s + (a.total_matches || 0), 0);

  const activeRotations = rotations.filter(r => r.enabled).length;

  res.json({
    accounts: { total: totalAccounts, ready: readyAccounts, in_game: inGameAccounts, expired: expiredAccounts },
    agents: { total: agents.length, online: onlineAgents, busy: busyAgents },
    tasks: { today: tasksToday.length, succeeded: succeededToday, failed: failedToday, total: tasks.length },
    earnings: { total: totalEarnings, total_matches: totalMatches, extraction_rate: totalMatches > 0 ? ((stats.total_extractions || 0) / totalMatches * 100).toFixed(1) : '0.0' },
    rotations: { total: rotations.length, active: activeRotations },
    server: { uptime: process.uptime() },
  });
});

router.get('/earnings', (req, res) => {
  const db = require('../db').getRaw();
  const daily = (db.stats && db.stats.daily_earnings) || [];
  const days = parseInt(req.query.days) || 14;
  const recent = daily.slice(-days);

  const accounts = AccountModel.list();
  const perAccount = accounts
    .filter(a => (a.total_matches || 0) > 0)
    .map(a => ({ account_id: a.account_id, in_game_name: a.in_game_name, total_matches: a.total_matches || 0, total_earnings: a.total_earnings || 0 }))
    .sort((a, b) => b.total_earnings - a.total_earnings);

  res.json({ daily_earnings: recent, per_account: perAccount });
});

router.get('/accounts', (req, res) => {
  const accounts = AccountModel.list();
  const tasks = TaskModel.list();

  const enriched = accounts.map(a => {
    const accountTasks = tasks.filter(t => t.account_id === a.account_id);
    const lastTask = accountTasks.sort((x, y) => y.created_at.localeCompare(x.created_at))[0] || null;
    const successRate = accountTasks.length > 0
      ? ((accountTasks.filter(t => t.status === 'SUCCESS').length / accountTasks.length) * 100).toFixed(1)
      : '0.0';
    return {
      account_id: a.account_id,
      in_game_name: a.in_game_name,
      login_platform: a.login_platform,
      current_status: a.current_status,
      group_id: a.group_id,
      total_matches: a.total_matches || 0,
      total_earnings: a.total_earnings || 0,
      total_tasks: accountTasks.length,
      success_rate: successRate,
      last_active: lastTask ? lastTask.created_at : null,
      last_status: lastTask ? lastTask.status : null,
    };
  });

  const sortBy = req.query.sort || 'earnings';
  if (sortBy === 'earnings') enriched.sort((a, b) => b.total_earnings - a.total_earnings);
  else if (sortBy === 'matches') enriched.sort((a, b) => b.total_matches - a.total_matches);
  else if (sortBy === 'tasks') enriched.sort((a, b) => b.total_tasks - a.total_tasks);

  res.json(enriched);
});

router.get('/tasks/recent', (req, res) => {
  const tasks = TaskModel.list();
  const limit = parseInt(req.query.limit) || 50;
  const recent = tasks.slice(0, limit).map(t => ({
    task_id: t.task_id,
    account_id: t.account_id,
    in_game_name: t.in_game_name || null,
    node_name: t.node_name || null,
    script_name: t.script_name,
    map: t.map,
    status: t.status,
    error_message: t.error_message,
    created_at: t.created_at,
    updated_at: t.updated_at,
  }));
  res.json(recent);
});

router.get('/rotations', (req, res) => {
  const rotations = RotationModel.list();
  const logs = RotationLogModel.list();

  const enriched = rotations.map(r => {
    const rLogs = logs.filter(l => l.rotation_id === r.rotation_id);
    const totalMatches = rLogs.reduce((s, l) => s + (l.matches || 0), 0);
    const uniqueAccounts = new Set(rLogs.map(l => l.account_id)).size;
    return {
      rotation_id: r.rotation_id,
      name: r.name,
      enabled: r.enabled,
      account_count: r.account_ids.length,
      total_matches: totalMatches,
      unique_accounts_used: uniqueAccounts,
      avg_matches_per_account: uniqueAccounts > 0 ? (totalMatches / uniqueAccounts).toFixed(1) : '0.0',
      last_activity: rLogs.length > 0 ? rLogs.sort((a, b) => (b.last_match_at || '').localeCompare(a.last_match_at || ''))[0].last_match_at : null,
    };
  });

  res.json(enriched);
});

module.exports = router;
