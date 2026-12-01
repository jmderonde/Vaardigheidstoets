import { Router } from 'express';
import { all, get, run } from '../db.js';
import { hashPw, requireAdmin } from '../auth.js';
import { ah, bad, str } from '../util.js';

/* Gebruikersbeheer: beheerders en de pool van juryleden. Alleen voor beheerders. */
export const usersRouter = Router();
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

usersRouter.get('/users', requireAdmin, ah(async (req, res) => {
  const users = await all(`SELECT u.id,u.email,u.name,u.role,
    (SELECT COUNT(*) FROM day_jury j WHERE j.user_id=u.id) AS days FROM users u ORDER BY u.role, u.name, u.email`);
  res.json({ users, me: req.user.id });
}));

usersRouter.post('/users', requireAdmin, ah(async (req, res) => {
  const email = str(req.body.email, 120).toLowerCase();
  const name = str(req.body.name, 80);
  const password = String(req.body.password || '');
  const role = req.body.role === 'admin' ? 'admin' : 'jury';
  if (!EMAIL.test(email)) bad('Vul een geldig e-mailadres in.');
  if (password.length < 8) bad('Geef een wachtwoord van minimaal 8 tekens.');
  if (await get('SELECT 1 AS x FROM users WHERE email=?', [email])) bad('Er bestaat al een gebruiker met dit e-mailadres.', 409);
  const r = await run('INSERT INTO users(email,name,pw,role,created_at) VALUES(?,?,?,?,?)', [email, name || email, hashPw(password), role, Date.now()]);
  res.json({ id: r.id });
}));

async function adminCount() {
  return (await get('SELECT COUNT(*) AS n FROM users WHERE role=\'admin\'')).n;
}

usersRouter.patch('/users/:id', requireAdmin, ah(async (req, res) => {
  const u = await get('SELECT * FROM users WHERE id=?', [Number(req.params.id)]);
  if (!u) bad('Gebruiker niet gevonden', 404);
  const name = req.body.name !== undefined ? str(req.body.name, 80) || u.name : u.name;
  let pw = u.pw;
  if (req.body.password) {
    if (String(req.body.password).length < 8) bad('Het wachtwoord moet minimaal 8 tekens hebben.');
    pw = hashPw(String(req.body.password));
  }
  let role = u.role;
  if (req.body.role && req.body.role !== u.role) {
    if (u.id === req.user.id) bad('Je kunt je eigen rol niet wijzigen.', 409);
    if (u.role === 'admin' && (await adminCount()) <= 1) bad('Er moet minimaal één beheerder blijven.', 409);
    role = req.body.role === 'admin' ? 'admin' : 'jury';
  }
  await run('UPDATE users SET name=?,pw=?,role=? WHERE id=?', [name, pw, role, u.id]);
  res.json({ ok: true });
}));

usersRouter.delete('/users/:id', requireAdmin, ah(async (req, res) => {
  const u = await get('SELECT * FROM users WHERE id=?', [Number(req.params.id)]);
  if (!u) bad('Gebruiker niet gevonden', 404);
  if (u.id === req.user.id) bad('Je kunt jezelf niet verwijderen.', 409);
  if (u.role === 'admin' && (await adminCount()) <= 1) bad('Er moet minimaal één beheerder blijven.', 409);
  await run('DELETE FROM day_jury WHERE user_id=?', [u.id]);
  await run('DELETE FROM users WHERE id=?', [u.id]);
  res.json({ ok: true });
}));
