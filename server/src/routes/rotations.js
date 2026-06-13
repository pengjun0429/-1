const { Router } = require('express');
const { RotationModel, RotationLogModel, AgentModel, AccountModel, CredentialModel } = require('../db');
const { dispatchTaskToAgent, sendToAgent } = require('../ws-handler');
const { MessageTypes } = require('../../../shared/protocol');

const router = Router();

router.get('/', (req, res) => {
  let rotations = RotationModel.list();
  if (req.user.role !== 'admin') {
    rotations = rotations.filter(r => {
      const agent = AgentModel.getById(r.node_id);
      return false;
    });
  }
  const logs = [];
  for (const r of rotations) {
    const rotationLogs = RotationLogModel.getByRotation(r.rotation_id);
    logs.push(...rotationLogs);
  }
  res.json({ rotations, logs });
});

router.get('/:id', (req, res) => {
  const rotation = RotationModel.getById(req.params.id);
  if (!rotation) return res.status(404).json({ error: 'Rotation not found' });
  const logs = RotationLogModel.getByRotation(req.params.id);
  res.json({ rotation, logs });
});

router.post('/', (req, res) => {
  const { node_id, name, account_ids, max_matches, max_minutes, idle_min_sec, idle_max_sec, schedule_start, schedule_end, schedule_days } = req.body;
  if (!node_id || !account_ids || account_ids.length === 0)
    return res.status(400).json({ error: 'node_id and account_ids required' });
  const rotation = RotationModel.create({ node_id, name, account_ids, max_matches, max_minutes, idle_min_sec, idle_max_sec, schedule_start, schedule_end, schedule_days });
  res.status(201).json(rotation);
});

router.put('/:id', (req, res) => {
  const { name, account_ids, max_matches, max_minutes, idle_min_sec, idle_max_sec, schedule_start, schedule_end, schedule_days, enabled, current_index } = req.body;
  const fields = {};
  if (name !== undefined) fields.name = name;
  if (account_ids !== undefined) fields.account_ids = account_ids;
  if (max_matches !== undefined) fields.max_matches = max_matches;
  if (max_minutes !== undefined) fields.max_minutes = max_minutes;
  if (idle_min_sec !== undefined) fields.idle_min_sec = idle_min_sec;
  if (idle_max_sec !== undefined) fields.idle_max_sec = idle_max_sec;
  if (schedule_start !== undefined) fields.schedule_start = schedule_start;
  if (schedule_end !== undefined) fields.schedule_end = schedule_end;
  if (schedule_days !== undefined) fields.schedule_days = schedule_days;
  if (enabled !== undefined) fields.enabled = enabled;
  if (current_index !== undefined) fields.current_index = current_index;
  const rotation = RotationModel.update(req.params.id, fields);
  if (!rotation) return res.status(404).json({ error: 'Rotation not found' });
  res.json(rotation);
});

router.delete('/:id', (req, res) => {
  RotationModel.delete(req.params.id);
  RotationLogModel.deleteByRotation(req.params.id);
  res.json({ success: true });
});

router.post('/:id/toggle', (req, res) => {
  const rotation = RotationModel.getById(req.params.id);
  if (!rotation) return res.status(404).json({ error: 'Rotation not found' });
  const updated = RotationModel.update(req.params.id, { enabled: !rotation.enabled });
  res.json(updated);
});

router.post('/:id/dispatch-next', (req, res) => {
  const rotation = RotationModel.getById(req.params.id);
  if (!rotation) return res.status(404).json({ error: 'Rotation not found' });
  if (!rotation.enabled) return res.status(409).json({ error: 'Rotation is disabled' });

  const currentAccountId = RotationModel.getCurrentAccountId(req.params.id);
  if (!currentAccountId) return res.status(400).json({ error: 'No accounts in rotation' });

  const account = AccountModel.getById(currentAccountId);
  if (!account) return res.status(404).json({ error: 'Current account not found' });

  const agent = AgentModel.getById(rotation.node_id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  const cred = CredentialModel.getByAccount(currentAccountId);
  if (!cred) return res.status(400).json({ error: 'No credentials for current account' });

  const task = require('../db').TaskModel.create({
    account_id: currentAccountId,
    node_id: rotation.node_id,
    script_name: 'farm.js',
    map: 'zero_dam',
    difficulty: '普通模式',
  });

  require('../db').AccountModel.updateStatus(currentAccountId, 'IN_GAME', rotation.node_id);
  require('../db').AgentModel.setBusy(rotation.node_id);

  const dispatched = dispatchTaskToAgent(task);
  if (!dispatched) {
    require('../db').AccountModel.releaseNode(currentAccountId);
    require('../db').AgentModel.releaseBusy(rotation.node_id);
    return res.status(503).json({ error: 'Agent not connected' });
  }

  RotationLogModel.recordMatch(req.params.id, rotation.node_id, currentAccountId);

  res.json({ task, rotation, dispatched: true });
});

module.exports = router;