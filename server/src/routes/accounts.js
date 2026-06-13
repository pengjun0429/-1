const { Router } = require('express');
const { AccountModel, CredentialModel, GroupModel } = require('../db');

const router = Router();

router.get('/', (req, res) => {
  const filterBy = req.user.role === 'admin' ? null : req.user.user_id;
  const accounts = AccountModel.list(filterBy);
  const groups = GroupModel.list();
  res.json({ accounts, groups });
});

router.get('/stats', (req, res) => {
  res.json(AccountModel.getStats());
});

router.get('/groups', (req, res) => {
  res.json(GroupModel.list());
});

router.post('/groups', (req, res) => {
  const { name, type } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  res.status(201).json(GroupModel.create({ name, type }));
});

router.delete('/groups/:id', (req, res) => {
  GroupModel.delete(req.params.id);
  res.json({ success: true });
});

router.get('/:id', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.user_id && account.user_id !== req.user.user_id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Not your account' });
  res.json(account);
});

router.post('/', (req, res) => {
  const { in_game_name, login_platform, group_id } = req.body;
  if (!in_game_name) return res.status(400).json({ error: 'in_game_name is required' });
  const account = AccountModel.create({ in_game_name, login_platform, group_id, created_by: req.user.username, user_id: req.user.user_id });
  res.status(201).json(account);
});

router.delete('/:id', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.user_id && account.user_id !== req.user.user_id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Not your account' });
  if (account.current_status === 'IN_GAME')
    return res.status(409).json({ error: 'Cannot delete account currently in game' });
  AccountModel.delete(req.params.id);
  res.json({ success: true });
});

router.get('/:id/credential', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.user_id && account.user_id !== req.user.user_id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Not your account' });
  const cred = CredentialModel.getByAccount(req.params.id);
  if (!cred) return res.json({ has_credential: false, account_id: req.params.id });
  const { credential_blob, ...safe } = cred;
  res.json({ ...safe, has_credential: true });
});

router.put('/:id/credential', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.user_id && account.user_id !== req.user.user_id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Not your account' });
  const { storage_type, target_path, credential_blob, expires_at } = req.body;
  if (!target_path || !credential_blob)
    return res.status(400).json({ error: 'target_path and credential_blob are required' });
  CredentialModel.upsert({ account_id: req.params.id, storage_type, target_path, credential_blob, expires_at });
  AccountModel.updateStatus(req.params.id, 'READY', null);
  res.json(CredentialModel.getByAccount(req.params.id));
});

router.delete('/:id/credential', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.user_id && account.user_id !== req.user.user_id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Not your account' });
  CredentialModel.delete(req.params.id);
  res.json({ success: true });
});

module.exports = router;
