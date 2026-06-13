const { Router } = require('express');
const { AgentModel } = require('../db');

const router = Router();

router.get('/', (req, res) => {
  res.json(AgentModel.list());
});

router.get('/:id', (req, res) => {
  const agent = AgentModel.getById(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  res.json(agent);
});

router.put('/:id/screenshot', (req, res) => {
  const { screenshot } = req.body;
  if (!screenshot) return res.status(400).json({ error: 'screenshot required (base64)' });
  AgentModel.setScreenshot(req.params.id, screenshot);
  res.json({ success: true });
});

router.put('/:id/proxy', (req, res) => {
  const { proxy } = req.body;
  const agent = AgentModel.getById(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  AgentModel.register({ node_id: req.params.id, node_name: agent.node_name, ip_address: agent.ip_address, proxy });
  res.json(AgentModel.getById(req.params.id));
});

router.put('/:id/static-mode', (req, res) => {
  const { static_mode } = req.body;
  const agent = AgentModel.getById(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  AgentModel.register({ node_id: req.params.id, node_name: agent.node_name, ip_address: agent.ip_address, static_mode: !!static_mode });
  res.json(AgentModel.getById(req.params.id));
});

router.delete('/:id', (req, res) => {
  if (!AgentModel.getById(req.params.id)) return res.status(404).json({ error: 'Agent not found' });
  AgentModel.delete(req.params.id);
  res.json({ success: true });
});

module.exports = router;
