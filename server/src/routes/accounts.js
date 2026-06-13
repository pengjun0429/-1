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

router.get('/search', (req, res) => {
  const { q } = req.query;
  if (!q) return res.json([]);
  let results = AccountModel.search(q);
  if (req.user.role !== 'admin') {
    results = results.filter(a => a.user_id === req.user.user_id || a.created_by === req.user.user_id);
  }
  res.json(results);
});

router.get('/:id', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.user_id && account.user_id !== req.user.user_id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Not your account' });
  const cred = CredentialModel.getByAccount(req.params.id);
  res.json({ ...account, has_credential: !!cred });
});

router.post('/', (req, res) => {
  const { in_game_name, login_platform, group_id, notes, tags } = req.body;
  if (!in_game_name) return res.status(400).json({ error: 'in_game_name is required' });
  const account = AccountModel.create({ in_game_name, login_platform, group_id, created_by: req.user.username, user_id: req.user.user_id, notes, tags });
  res.status(201).json(account);
});

router.put('/:id', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.user_id && account.user_id !== req.user.user_id && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Not your account' });
  const { in_game_name, login_platform, group_id, notes, tags } = req.body;
  const updated = AccountModel.update(req.params.id, { in_game_name, login_platform, group_id, notes, tags });
  res.json(updated);
});

router.patch('/:id/status', (req, res) => {
  const account = AccountModel.getById(req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (req.user.role !== 'admin')
    return res.status(403).json({ error: 'Only admin can change status' });
  const { status } = req.body;
  const validStatuses = ['READY', 'IN_GAME', 'EXPIRED', 'BANNED', 'SUSPENDED', 'MAINTENANCE'];
  if (!validStatuses.includes(status))
    return res.status(400).json({ error: `Invalid status: ${status}` });
  if (account.current_status === 'IN_GAME' && status !== 'READY')
    return res.status(409).json({ error: 'Account is in game, cancel task first' });
  AccountModel.updateStatus(req.params.id, status, status === 'IN_GAME' ? account.assigned_node_id : null);
  res.json(AccountModel.getById(req.params.id));
});

router.post('/batch-delete', (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { account_ids } = req.body;
  if (!Array.isArray(account_ids)) return res.status(400).json({ error: 'account_ids array required' });
  let deleted = 0, skipped = 0;
  for (const id of account_ids) {
    const a = AccountModel.getById(id);
    if (!a || a.current_status === 'IN_GAME') { skipped++; continue; }
    AccountModel.delete(id);
    deleted++;
  }
  res.json({ deleted, skipped });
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
