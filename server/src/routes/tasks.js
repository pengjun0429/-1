const { Router } = require('express');
const { TaskModel, AccountModel, AgentModel } = require('../db');
const { dispatchTaskToAgent } = require('../ws-handler');
const { requireAdmin } = require('../auth');

const router = Router();

router.get('/', (req, res) => {
  const status = req.query.status;
  let tasks = TaskModel.list();
  if (status) tasks = tasks.filter(t => t.status === status);
  res.json(tasks);
});

router.get('/:id', (req, res) => {
  const task = TaskModel.getById(req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  res.json(task);
});

router.post('/', (req, res) => {
  const { account_id, node_id, script_name, map, difficulty, loot_strategy, max_risk } = req.body;
  if (!account_id || !node_id)
    return res.status(400).json({ error: 'account_id and node_id are required' });

  const account = AccountModel.getById(account_id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  const agent = AgentModel.getById(node_id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  const task = TaskModel.create({ account_id, node_id, script_name, map, difficulty });
  // Store extra script config on the task
  const data = require('../db').getRaw();
  const storedTask = data.task_queue.find(t => t.task_id === task.task_id);
  if (storedTask) {
    storedTask.loot_strategy = loot_strategy || null;
    storedTask.max_risk = max_risk || null;
    require('../db').getRaw(); // re-read before save
  }

  const dispatched = dispatchTaskToAgent(task);
  if (!dispatched) {
    console.log(`[Server] Agent ${node_id} not connected, task ${task.task_id} queued`);
  }

  res.status(201).json(task);
});

router.post('/batch', (req, res) => {
  const { pairs } = req.body;
  if (!Array.isArray(pairs)) return res.status(400).json({ error: 'pairs array required' });

  const results = [];
  for (const pair of pairs) {
    const { account_id, node_id, script_name, map, difficulty } = pair;
    const account = AccountModel.getById(account_id);
    if (!account) {
      results.push({ account_id, node_id, status: 'skipped', reason: 'not_found' });
      continue;
    }
    const agent = AgentModel.getById(node_id);
    if (!agent) {
      results.push({ account_id, node_id, status: 'skipped', reason: 'agent_not_found' });
      continue;
    }
    const task = TaskModel.create({ account_id, node_id, script_name, map, difficulty });
    const dispatched = dispatchTaskToAgent(task);
    results.push({ account_id, node_id, task_id: task.task_id, status: dispatched ? 'dispatched' : 'queued' });
  }
  res.status(201).json({ count: results.length, results });
});

router.post('/:id/cancel', (req, res) => {
  const task = TaskModel.getById(req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (task.status === 'SUCCESS' || task.status === 'FAILED')
    return res.status(409).json({ error: 'Task already completed' });
  TaskModel.updateStatus(req.params.id, 'CANCELLED');
  res.json({ success: true });
});

module.exports = router;
