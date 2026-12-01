import { Router } from 'express';
import { all, get, run } from '../db.js';
import { limit } from '../auth.js';
import { ah, bad, int, rid, str } from '../util.js';
import { cellsOf, checklistOf, LEVELS, loadConfig, logEvent, NOTE_POINTS, parseSettings, teamStatus, validValue } from '../logic.js';
import { emit, subscribe } from '../hub.js';
import { observerState } from '../state.js';
import { BAAN_ACTIONS, performTeamAction } from '../actions.js';

export const observerRouter = Router();

observerRouter.get('/time', (req, res) => res.json({ now: Date.now() }));

/* Aanmelden met dagcode (of via de QR-code); de jury koppelt daarna een functie. */
observerRouter.post('/join', ah(async (req, res) => {
  if (!limit(`join:${req.ip}`, 30, 10 * 60e3)) bad('Te veel pogingen. Wacht even en probeer het opnieuw.', 429);
  const name = str(req.body.name, 40);
  const codeIn = str(req.body.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (name.length < 2) bad('Vul je naam in (minimaal 2 tekens).');
  const day = await get('SELECT * FROM days WHERE join_code=?', [codeIn]);
  if (!day) bad('Deze code klopt niet. Controleer de code of scan de QR-code opnieuw.', 404);
  if (day.phase === 'locked') bad('Deze wedstrijddag is afgesloten.', 409);
  const n = await get('SELECT COUNT(*) AS n FROM observers WHERE day_id=?', [day.id]);
  if (n.n >= 80) bad('Er zijn te veel aanmeldingen voor deze dag. Neem contact op met de jury.', 409);
  const token = rid(32);
  const r = await run('INSERT INTO observers(day_id,name,token,status,last_seen,created_at) VALUES(?,?,?,\'pending\',?,?)', [day.id, name, token, Date.now(), Date.now()]);
  await logEvent(day.id, 'AANMELDING', 'w', `${name} meldt zich aan en wacht op koppeling`);
  emit(day.id);
  res.json({ token, observer: { id: r.id, name } });
}));

async function obsAuth(req, res, next) {
  try {
    const token = req.headers['x-observer-token'] || req.query.token;
    if (!token) return res.status(401).json({ error: 'Niet aangemeld' });
    const o = await get('SELECT * FROM observers WHERE token=?', [String(token)]);
    if (!o) return res.status(401).json({ error: 'Deze aanmelding is niet meer geldig' });
    if (!o.last_seen || Date.now() - o.last_seen > 5000) await run('UPDATE observers SET last_seen=? WHERE id=?', [Date.now(), o.id]);
    req.obs = o;
    next();
  } catch (e) { next(e); }
}

observerRouter.get('/observer/state', obsAuth, ah(async (req, res) => {
  const fresh = await get('SELECT * FROM observers WHERE id=?', [req.obs.id]);
  res.json(await observerState(fresh));
}));
observerRouter.get('/observer/stream', obsAuth, (req, res) => subscribe(req.obs.day_id, req, res));
observerRouter.post('/observer/leave', obsAuth, ah(async (req, res) => {
  await run('UPDATE observers SET status=\'rejected\',role_id=NULL,timekeeper=0,staff=NULL WHERE id=?', [req.obs.id]);
  await logEvent(req.obs.day_id, 'AANMELDING', 'w', `${req.obs.name} heeft zich afgemeld`);
  emit(req.obs.day_id);
  res.json({ ok: true });
}));

/* ---------- scores schrijven (ook vanuit de offline-wachtrij) ---------- */
function windowOpen(t, s, ts, now) {
  if (!t.started_at || t.out || t.locked) return false;
  const when = Math.min(ts || now, now);
  if (when < t.started_at - 2000) return false;
  const end = t.ended_at ? t.ended_at + s.wrapMin * 60000 : Infinity;
  if (when > end) return false;
  if (t.ended_at && now > end + s.lateSyncMin * 60000) return false; // te laat gesynchroniseerd
  return true;
}

async function applyItem(obs, item, ctx) {
  const now = Date.now();
  const teamId = int(item.team_id);
  const t = await get('SELECT * FROM teams WHERE id=? AND day_id=?', [teamId, obs.day_id]);
  if (!t) return { ok: false, reason: 'unknown_team' };
  if (ctx.day.phase === 'locked') return { ok: false, reason: 'day_locked' };
  // Een baanleider mag de beoordelingen van alle functies aanpassen; een waarnemer alleen die van de eigen functie.
  const isBaan = obs.status === 'linked' && obs.staff === 'baanleider';
  const roleId = isBaan ? int(item.role_id) : obs.role_id;
  if (obs.status !== 'linked' || !roleId) return { ok: false, reason: 'not_linked' };
  const role = ctx.cfg.roles.find((r) => r.id === roleId);
  if (!role) return { ok: false, reason: 'unknown_role' };
  if (!windowOpen(t, ctx.settings, Number(item.ts) || now, now)) return { ok: false, reason: 'closed' };
  const fin = isBaan ? null : await get('SELECT 1 AS x FROM finals WHERE team_id=? AND role_id=?', [t.id, roleId]);
  const cells = cellsOf(ctx.cfg).filter((c) => c.role === roleId);

  if (item.type === 'finish') {
    if (isBaan) return { ok: false, reason: 'not_allowed' };
    if (fin) return { ok: true, already: true };
    const mine = await all('SELECT criterion_id,person,value,note FROM marks WHERE team_id=? AND role_id=?', [t.id, roleId]);
    const m = new Map(mine.map((x) => [`${x.criterion_id}|${x.person}`, x]));
    for (const c of cells) {
      const e = m.get(`${c.crit.id}|${c.person}`);
      // compensatievragen mogen onbeoordeeld blijven (daarvoor volgt compensatie)
      if (!e || e.value == null) { if (c.crit.comp) continue; return { ok: false, reason: 'incomplete' }; }
      if (c.crit.kind !== 'check' && NOTE_POINTS.includes(e.value) && !(e.note || '').trim()) return { ok: false, reason: 'note_missing' };
    }
    await run('INSERT OR IGNORE INTO finals(team_id,role_id,at) VALUES(?,?,?)', [t.id, roleId, now]);
    return { ok: true, finished: true };
  }

  if (fin) return { ok: false, reason: 'finished' };
  const criterionId = int(item.criterion_id), value = int(item.value), person = int(item.person, 0);
  const cell = cells.find((c) => c.crit.id === criterionId && c.person === person);
  if (!cell) return { ok: false, reason: 'not_applicable' };
  if (value == null || !validValue(cell.crit, value)) return { ok: false, reason: 'bad_value' };
  const old = isBaan ? await get('SELECT value FROM marks WHERE team_id=? AND criterion_id=? AND role_id=? AND person=?', [t.id, criterionId, roleId, person]) : null;
  await run(
    `INSERT INTO marks(team_id,criterion_id,role_id,person,value,note,observer_id,updated_at) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(team_id,criterion_id,role_id,person) DO UPDATE SET value=excluded.value,note=excluded.note,observer_id=excluded.observer_id,updated_at=excluded.updated_at`,
    [t.id, criterionId, roleId, person, value, str(item.note, 500), obs.id, now]);
  if (isBaan && old && old.value !== value) {
    const lab = (v) => (cell.crit.kind === 'check' ? (v === 1 ? 'ja' : 'nee') : (LEVELS.find((l) => l.points === v) || { short: v }).short);
    await logEvent(t.day_id, 'BAANLEIDER', 'v', `${obs.name} (baanleider) wijzigde ${role.name}${role.persons.length > 1 ? ' ' + (role.persons[person] || '') : ''} · ${cell.crit.name.slice(0, 60)}: ${lab(old.value)} → ${lab(value)} · ${t.name}`);
  }
  return { ok: true };
}

async function handleItems(req, res, items) {
  const cfg = await loadConfig(req.obs.day_id);
  const ctx = { cfg, day: cfg.day, settings: parseSettings(cfg.day) };
  const results = [];
  for (const it of items.slice(0, 300)) results.push(await applyItem(req.obs, it, ctx));
  if (results.some((r) => r.ok)) emit(req.obs.day_id);
  const late = items.some((it, i) => results[i].ok && Date.now() - (Number(it.ts) || Date.now()) > 60000);
  if (late) await logEvent(req.obs.day_id, 'SYNC', 'i', `${req.obs.name}: offline scores gesynchroniseerd`);
  res.json({ results });
}

observerRouter.put('/observer/score', obsAuth, ah(async (req, res) => {
  await handleItems(req, res, [{ ...req.body, type: 'score' }]);
}));
observerRouter.post('/observer/finish', obsAuth, ah(async (req, res) => {
  await handleItems(req, res, [{ ...req.body, type: 'finish' }]);
}));
observerRouter.post('/observer/sync', obsAuth, ah(async (req, res) => {
  if (!Array.isArray(req.body.items)) bad('Geen items');
  await handleItems(req, res, req.body.items);
}));

/* ---------- coördinator (aanwezig) en baanleider (ready, start, slachtoffers, einde) ---------- */
const staffOf = (o) => (o.status === 'linked' ? o.staff : null);

observerRouter.post('/observer/team/:id/mark', obsAuth, ah(async (req, res) => {
  const staff = staffOf(req.obs);
  if (!staff) bad('Alleen de coördinator of baanleider mag dit.', 403);
  const t = await get('SELECT * FROM teams WHERE id=? AND day_id=?', [int(req.params.id), req.obs.day_id]);
  if (!t) bad('Ploeg niet gevonden', 404);
  const what = req.body.what === 'ready' ? 'ready' : 'gemeld';
  if (what === 'ready' && staff !== 'baanleider') bad('Alleen de baanleider markeert een ploeg als klaar om te starten.', 403);
  await performTeamAction(t, what, { on: req.body.on !== false }, `${req.obs.name} (${staff === 'baanleider' ? 'baanleider' : 'coördinator'})`);
  emit(t.day_id);
  res.json({ ok: true });
}));

// Checklist meldkamer: de baanleider vinkt af wat de organisatie (als meldkamer) heeft gedaan. Geen punten.
observerRouter.post('/observer/team/:id/check', obsAuth, ah(async (req, res) => {
  if (staffOf(req.obs) !== 'baanleider') bad('Alleen de baanleider mag de checklist bijhouden.', 403);
  const t = await get('SELECT * FROM teams WHERE id=? AND day_id=?', [int(req.params.id), req.obs.day_id]);
  if (!t) bad('Ploeg niet gevonden', 404);
  const cfg = await loadConfig(req.obs.day_id);
  const items = checklistOf(cfg.settings);
  const idx = int(req.body.index);
  if (idx == null || idx < 0 || idx >= items.length) bad('Onbekend punt op de checklist.');
  if (cfg.day.phase === 'locked') bad('De uitslag is vergrendeld.', 409);
  if (!['run', 'wrap'].includes(teamStatus(t, Date.now(), cfg.settings))) bad('De checklist kan alleen tijdens de inzet en de afrondtijd worden ingevuld.', 409);
  await run('INSERT INTO checks(team_id,idx,done,at) VALUES(?,?,?,?) ON CONFLICT(team_id,idx) DO UPDATE SET done=excluded.done,at=excluded.at', [t.id, idx, req.body.done === false ? 0 : 1, Date.now()]);
  emit(t.day_id);
  res.json({ ok: true });
}));

// Incidentcode (0-3): de baanleider zet die tijdens de inzet met een schuifje.
observerRouter.post('/observer/team/:id/code', obsAuth, ah(async (req, res) => {
  if (staffOf(req.obs) !== 'baanleider') bad('Alleen de baanleider mag de incidentcode instellen.', 403);
  const t = await get('SELECT * FROM teams WHERE id=? AND day_id=?', [int(req.params.id), req.obs.day_id]);
  if (!t) bad('Ploeg niet gevonden', 404);
  const code = int(req.body.code);
  if (code == null || code < 0 || code > 3) bad('De incidentcode is 0, 1, 2 of 3.');
  const cfg = await loadConfig(req.obs.day_id);
  if (cfg.day.phase === 'locked') bad('De uitslag is vergrendeld.', 409);
  if (!['run', 'wrap'].includes(teamStatus(t, Date.now(), cfg.settings))) bad('De incidentcode kan alleen tijdens de inzet en de afrondtijd worden ingesteld.', 409);
  if ((t.code || 0) !== code) {
    await run('UPDATE teams SET code=? WHERE id=?', [code, t.id]);
    await logEvent(t.day_id, 'INCIDENTCODE', 'v', `${t.name}: incidentcode ${t.code || 0} → ${code}${code === 0 ? ' (incident meester)' : ' (niet meester; geen compensatie)'} · ${req.obs.name} (baanleider)`);
    emit(t.day_id);
  }
  res.json({ ok: true });
}));

observerRouter.post('/observer/team/:id/action', obsAuth, ah(async (req, res) => {
  if (staffOf(req.obs) !== 'baanleider') bad('Alleen de baanleider mag de inzet bedienen.', 403);
  const t = await get('SELECT * FROM teams WHERE id=? AND day_id=?', [int(req.params.id), req.obs.day_id]);
  if (!t) bad('Ploeg niet gevonden', 404);
  await performTeamAction(t, String(req.body.action || ''), { on: req.body.on !== false }, `${req.obs.name} (baanleider)`, BAAN_ACTIONS);
  emit(t.day_id);
  res.json({ ok: true });
}));
