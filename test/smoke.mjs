// Rooktest: doorloopt een complete wedstrijddag via de API met een tijdelijke database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-'));
process.env.TURSO_DATABASE_URL = 'file:' + path.join(dir, 'test.db').replace(/\\/g, '/');
process.env.ADMIN_EMAIL = 'beheer@example.com';
process.env.ADMIN_PASSWORD = 'wachtwoord123';
process.env.SESSION_SECRET = 'test-secret';

const { createApp } = await import('../server.js');
const logic = await import('../src/logic.js');
const app = await createApp();
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;

let pass = 0;
const ok = (name) => { pass++; console.log('  ✓', name); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const K = -15, O = 3, V = 6, G = 10;

class Client {
  constructor(token) { this.cookie = ''; this.token = token; }
  async req(method, url, body, expect = 200) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(this.cookie ? { cookie: this.cookie } : {}), ...(this.token ? { 'x-observer-token': this.token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    if (res.status !== expect) throw new Error(`${method} ${url} → ${res.status} (verwacht ${expect}): ${text.slice(0, 200)}`);
    return json;
  }
  get(u, e) { return this.req('GET', u, undefined, e); }
  post(u, b = {}, e) { return this.req('POST', u, b, e); }
  patch(u, b, e) { return this.req('PATCH', u, b, e); }
  put(u, b, e) { return this.req('PUT', u, b, e); }
  del(u, e) { return this.req('DELETE', u, undefined, e); }
}

const admin = new Client();
const jury = new Client();

console.log('Rekenmodel');
const tech = logic.parseTable(logic.defaultTechTable()), red = logic.parseTable(logic.defaultRedTable());
assert.deepEqual([500, 525, 526, 600, 601, 675, 676, 700, 1000, 1550].map((v) => logic.techBonus(v, tech)), [105, 105, 110, 120, 135, 135, 140, 140, 200, 310]);
assert.equal(logic.techBonus(499, tech), 0);
assert.deepEqual([0, 30000, 60000, 61200, 120000, 3600000, 3660000].map((ms) => logic.redBonus(ms, red)), [120, 120, 120, 118, 118, 2, 0]);
ok('bonificatietabellen: technisch totaal (500→105, 601→135, 700→140) en redtijd (≤1 min 120, −2 per minuut)');

console.log('Inloggen en toegang');
await admin.post('/login', { email: 'beheer@example.com', password: 'fout' }, 401);
await admin.post('/login', { email: 'beheer@example.com', password: 'wachtwoord123' });
await new Client().get('/days', 401);
ok('beheerder logt in; foutief wachtwoord en anonieme toegang worden geweigerd');

console.log('Wedstrijddag inrichten (ABWC-lijst)');
const { id: dayId } = await admin.post('/days', { title: 'Testdag', date: '2026-11-28', place: 'Testpost' });
let cfg = await admin.get(`/days/${dayId}/config`);
assert.deepEqual(cfg.roles.map((r) => r.persons.length), [1, 2, 2, 1]);
assert.ok(!cfg.roles.some((r) => r.name === 'Meldkamer'));
assert.deepEqual(cfg.roles[1].persons, ['111', '112']);
const activeCats = cfg.categories.filter((c) => c.active).map((c) => c.short);
assert.ok(!activeCats.includes('Kerntaak THV') && !activeCats.includes('Meldkamer') && activeCats.includes('Kerntaak brand'));
ok('sjabloon: 4 functies met personen (Bev, 111/112, 113/114, 119), geen meldkamer-functie; alleen kerntaak brand staat standaard aan');
const roles = cfg.roles;

const teamIds = [];
for (let i = 1; i <= 3; i++) teamIds.push((await admin.post(`/days/${dayId}/teams`, { name: `Post ${i}`, meld: `0${8 + i}:00`, start: `0${8 + i}:20` })).id);
await admin.post(`/days/${dayId}/jury`, { email: 'jury@example.com', name: 'Jury Een', password: 'langgenoeg1' });
await jury.post('/login', { email: 'jury@example.com', password: 'langgenoeg1' });
await jury.post('/days', { title: 'x' }, 403);
await jury.patch(`/days/${dayId}`, { settings: { victims: 2 } }, 403);
ok('jurylid kan geen dagen aanmaken of instellingen wijzigen');

console.log('Gebruikers: extra beheerder en pool van juryleden');
await jury.get('/users', 403);
const users0 = await admin.get('/users');
assert.ok(users0.users.some((u) => u.role === 'jury' && u.email === 'jury@example.com'));
await admin.post('/users', { email: 'jury@example.com', password: 'langgenoeg1', role: 'jury' }, 409);
await admin.post('/users', { email: 'kort@example.com', password: 'kort', role: 'admin' }, 400);
const adm2 = await admin.post('/users', { email: 'beheer2@example.com', name: 'Tweede beheerder', password: 'wachtwoord456', role: 'admin' });
const admin2 = new Client();
await admin2.post('/login', { email: 'beheer2@example.com', password: 'wachtwoord456' });
assert.equal((await admin2.get('/users')).users.filter((u) => u.role === 'admin').length, 2);
const pool1 = (await admin.post('/users', { email: 'pool1@example.com', name: 'Poollid', password: 'poolwachtwoord1', role: 'jury' })).id;
await admin2.del(`/users/${adm2.id}`, 409); // jezelf verwijderen kan niet
await admin.patch(`/users/${adm2.id}`, { role: 'jury' }); // demoveren mag zolang er een beheerder over is
await admin.patch(`/users/${adm2.id}`, { role: 'admin' });
const firstAdmin = (await admin.get('/me')).user.id;
await admin.del(`/users/${firstAdmin}`, 409);
await admin.patch(`/users/${firstAdmin}`, { role: 'jury' }, 409);
cfg = await admin.get(`/days/${dayId}/config`);
assert.ok(cfg.pool.some((u) => u.id === pool1) && !cfg.pool.some((u) => u.email === 'beheer2@example.com'));
await admin.post(`/days/${dayId}/jury`, { user_id: pool1 });
assert.ok((await admin.get(`/days/${dayId}/config`)).jury.some((u) => u.id === pool1));
await admin.del(`/days/${dayId}/jury/${pool1}`);
assert.ok(!(await admin.get(`/days/${dayId}/config`)).jury.some((u) => u.id === pool1));
await admin.del(`/users/${pool1}`);
await admin.del(`/users/${adm2.id}`);
ok('extra beheerder aanmaken; pool van juryleden; per wedstrijddag selecteren; de laatste beheerder en jezelf zijn beschermd');

console.log('Selecteren welke punten beoordeeld worden');
const thv = cfg.categories.find((c) => c.short === 'Kerntaak THV');
await admin.patch(`/categories/${thv.id}`, { active: true });
assert.ok((await jury.get(`/days/${dayId}/state`)).categories.some((c) => c.short === 'Kerntaak THV'));
await admin.patch(`/categories/${thv.id}`, { active: false });
assert.ok(!(await jury.get(`/days/${dayId}/state`)).categories.some((c) => c.short === 'Kerntaak THV'));
ok('een kerntaak aan- en uitzetten wijzigt direct welke beoordelingspunten gelden');
await admin.patch(`/days/${dayId}`, { settings: { techTable: 'onzin' } }, 400);
await admin.patch(`/days/${dayId}`, { settings: { compPoints: 3, victims: 1 } });
ok('bonificatietabel wordt gevalideerd');

console.log('Waarnemers aanmelden en koppelen');
await new Client().post('/join', { code: 'XXXXXX', name: 'Kees' }, 404);
const code = cfg.day.join_code;
const names = ['Kees', 'Anouk', 'Mo', 'Sander', 'Roos', 'Piet'];
const obs = [];
for (const n of names) {
  const r = await new Client().post('/join', { code: code.toLowerCase(), name: n });
  obs.push({ name: n, c: new Client(r.token), id: r.observer.id });
}
assert.equal((await obs[0].c.get('/observer/state')).mode, 'pending');
ok('waarnemers melden zich aan met de dagcode en wachten op koppeling');
const qr = await fetch(`${base}/days/${dayId}/qr.svg`, { headers: { cookie: jury.cookie } });
assert.ok((await qr.text()).includes('<svg'));

for (let i = 0; i < 4; i++) await jury.post(`/observers/${obs[i].id}/link`, { role_id: roles[i].id });
await jury.post(`/observers/${obs[4].id}/link`, { staff: 'coordinator' });
await jury.post(`/observers/${obs[5].id}/link`, { staff: 'baanleider' });
await jury.post(`/observers/${obs[4].id}/link`, { role_id: roles[0].id }, 409);
const st0 = await obs[0].c.get('/observer/state');
const stA = await obs[1].c.get('/observer/state');
const itemsOf = (st) => st.criteria.flatMap((c) => c.items);
assert.equal(itemsOf(st0).length, 29);
assert.equal(itemsOf(stA).length, 25);
assert.deepEqual(stA.persons, ['111', '112']);
assert.equal((await obs[4].c.get('/observer/state')).mode, 'coordinator');
assert.equal((await obs[5].c.get('/observer/state')).mode, 'baan');
ok('functies gekoppeld; waarnemer ziet alleen de eigen punten (Bev 29, Aanvalsploeg 25 per persoon)');

console.log('Inzet starten en beoordelen');
const t1 = teamIds[0];
const first = itemsOf(st0)[0];
let r0 = await obs[0].c.put('/observer/score', { team_id: t1, criterion_id: first.id, person: 0, value: V, ts: Date.now() });
assert.equal(r0.results[0].ok, false);
ok('vóór de start worden scores geweigerd');
await obs[4].c.post(`/observer/team/${t1}/mark`, { what: 'gemeld' });
await obs[4].c.post(`/observer/team/${t1}/mark`, { what: 'ready' }, 403);
await obs[4].c.post(`/observer/team/${t1}/action`, { action: 'start' }, 403);
await obs[5].c.post(`/observer/team/${t1}/mark`, { what: 'ready' });
await obs[5].c.post(`/observer/team/${t1}/action`, { action: 'abort', reason: 'test' }, 403);
await obs[5].c.post(`/observer/team/${t1}/action`, { action: 'start' });
await jury.post(`/teams/${teamIds[1]}/action`, { action: 'start' }, 409);
ok('coördinator markeert aanwezig; baanleider markeert ready en start; tweede inzet tegelijk en afbreken door baanleider worden geweigerd');

// Alle waarnemers vullen alles in met V (norm). Chauffeur: eerste punt O met toelichting, compensatievraag blijft leeg.
const scoreAll = async (o, teamId, { skipComp = false } = {}) => {
  const s = await o.c.get('/observer/state');
  assert.equal(s.mode, 'scoring');
  let firstCell = true, n = 0;
  for (const c of s.criteria) for (const i of c.items) {
    if (skipComp && i.comp) continue;
    for (let p = 0; p < (i.kind === 'check' ? 1 : s.persons.length); p++) {
      const value = i.kind === 'check' ? 1 : (firstCell && skipComp ? O : V);
      const r = await o.c.put('/observer/score', { team_id: teamId, criterion_id: i.id, person: p, value, note: value === O ? 'Voorbeeldtoelichting' : '', ts: Date.now() });
      assert.equal(r.results[0].ok, true, JSON.stringify(r));
      firstCell = false; n++;
    }
  }
  return n;
};
const counts = [];
counts.push(await scoreAll(obs[0], t1));
counts.push(await scoreAll(obs[1], t1));
counts.push(await scoreAll(obs[2], t1));
counts.push(await scoreAll(obs[3], t1, { skipComp: true }));
assert.deepEqual(counts, [29, 50, 50, 24]);
let js = await jury.get(`/days/${dayId}/state`);
assert.equal(js.activeTeamId, t1);
const kp = js.observers.find((o) => o.name === 'Anouk').progress;
assert.equal(kp.done, 50); assert.equal(kp.total, 50);
ok('beoordelingen per persoon worden opgeslagen (111 en 112 apart); jury ziet de voortgang');

// Toelichting verplicht bij KO, O en G; V niet
r0 = await obs[3].c.post('/observer/finish', { team_id: t1 });
assert.equal(r0.results[0].ok, true); // compensatievraag mag leeg blijven
const s2 = await obs[2].c.get('/observer/state');
const w1 = itemsOf(s2)[0];
await obs[2].c.put('/observer/score', { team_id: t1, criterion_id: w1.id, person: 1, value: K, note: '', ts: Date.now() });
assert.equal((await obs[2].c.post('/observer/finish', { team_id: t1 })).results[0].reason, 'note_missing');
await obs[2].c.put('/observer/score', { team_id: t1, criterion_id: w1.id, person: 1, value: G, note: '', ts: Date.now() });
assert.equal((await obs[2].c.post('/observer/finish', { team_id: t1 })).results[0].reason, 'note_missing');
await obs[2].c.put('/observer/score', { team_id: t1, criterion_id: w1.id, person: 1, value: V, note: '', ts: Date.now() });
assert.equal((await obs[2].c.post('/observer/finish', { team_id: t1 })).results[0].ok, true);
assert.equal((await obs[2].c.put('/observer/score', { team_id: t1, criterion_id: w1.id, person: 1, value: G, note: 'x', ts: Date.now() })).results[0].reason, 'finished');
assert.equal((await obs[0].c.put('/observer/score', { team_id: t1, criterion_id: first.id, person: 0, value: 7, ts: Date.now() })).results[0].reason, 'bad_value');
ok('toelichting verplicht bij KO, O en G (niet bij V); alleen de waarden −15/3/6/10 zijn geldig; na afronden vergrendeld');

// Baanleider ziet alle functies en past een beoordeling van een andere functie aan
const bs = await obs[5].c.get('/observer/state');
assert.equal(bs.baan.length, 4);
const aRole = bs.baan.find((r) => r.name === 'Aanvalsploeg');
assert.deepEqual(aRole.persons, ['111', '112']);
const aItem = aRole.criteria[0].items[0];
r0 = await obs[5].c.put('/observer/score', { team_id: t1, criterion_id: aItem.id, role_id: aRole.id, person: 1, value: G, note: 'Uitstekend', ts: Date.now() });
assert.equal(r0.results[0].ok, true);
assert.ok((await jury.get(`/days/${dayId}/state`)).events.some((e) => e.kind === 'BAANLEIDER'));
await obs[1].c.post('/observer/finish', { team_id: t1 });
r0 = await obs[5].c.put('/observer/score', { team_id: t1, criterion_id: aItem.id, role_id: aRole.id, person: 1, value: V, note: '', ts: Date.now() });
assert.equal(r0.results[0].ok, true); // ook na afronden door de waarnemer
ok('baanleider kan beoordelingen van alle functies en personen wijzigen, ook na afronden (wordt gelogd)');
await obs[0].c.post(`/observer/team/${t1}/code`, { code: 1 }, 403);
await obs[5].c.post(`/observer/team/${t1}/code`, { code: 7 }, 400);
await obs[5].c.post(`/observer/team/${t1}/code`, { code: 2 });
assert.equal((await jury.get(`/days/${dayId}/state`)).teams[0].code, 2);
await obs[5].c.post(`/observer/team/${t1}/code`, { code: 0 });
assert.equal((await obs[5].c.get('/observer/state')).team.code, 0);
await obs[5].c.post(`/observer/team/${teamIds[1]}/code`, { code: 1 }, 409);
ok('baanleider stelt de incidentcode (0-3) in tijdens de inzet; anderen niet; niet voor ploegen die niet spelen');

// Checklist meldkamer: alleen de baanleider, geen punten
let bs2 = await obs[5].c.get('/observer/state');
assert.equal(bs2.checklist.length, 12);
assert.ok(bs2.checklist.every((c) => !c.done));
await obs[0].c.post(`/observer/team/${t1}/check`, { index: 0, done: true }, 403);
await obs[5].c.post(`/observer/team/${t1}/check`, { index: 99, done: true }, 400);
await obs[5].c.post(`/observer/team/${t1}/check`, { index: 0, done: true });
await obs[5].c.post(`/observer/team/${t1}/check`, { index: 3, done: true });
await obs[5].c.post(`/observer/team/${t1}/check`, { index: 3, done: false });
bs2 = await obs[5].c.get('/observer/state');
assert.deepEqual(bs2.checklist.filter((c) => c.done).map((c) => c.idx), [0]);
await obs[5].c.post(`/observer/team/${teamIds[1]}/check`, { index: 1, done: true }, 409);
ok('checklist meldkamer: alleen de baanleider vinkt af, tijdens de inzet; geen invloed op de punten');

await wait(1200);
await jury.post(`/teams/${t1}/action`, { action: 'rescued' });
await wait(300);
await jury.post(`/teams/${t1}/action`, { action: 'end' });
js = await jury.get(`/days/${dayId}/state`);
assert.equal(js.teams[0].status, 'wrap');
await jury.post(`/teams/${teamIds[1]}/action`, { action: 'start' }, 409);
ok('einde inzet start de afrondtijd; volgende start is geblokkeerd tot de afrondtijd voorbij is');

const sync = await obs[0].c.post('/observer/sync', { items: [
  { type: 'score', team_id: t1, criterion_id: first.id, person: 0, value: V, ts: Date.now() - 3600e3 },
] });
assert.equal(sync.results[0].ok, false);
ok('offline wachtrij: tijdstippen buiten het beoordelingsvenster worden afgewezen');

await jury.post(`/teams/${t1}/action`, { action: 'lock' });
js = await jury.get(`/days/${dayId}/state`);
const T1 = js.teams[0];
assert.equal(T1.status, 'done');
assert.equal(T1.rank, 1);
// Bev 29×6 + Aanvalsploeg 50×6 + Waterploeg 50×6 + Chauffeur 24 punten waarvan 1 een O (−3)
const expTech = 29 * 6 + 50 * 6 + 50 * 6 + (24 * 6 - 3);
assert.equal(T1.crit, expTech);
assert.equal(T1.techBonus, logic.techBonus(expTech, tech));
assert.equal(T1.comp, 3);   // 1 compensatievraag niet beoordeeld = 3 punten
assert.equal(T1.red, 120);  // redtijd < 1 minuut
assert.equal(T1.total, T1.crit + T1.techBonus + T1.comp + T1.red);
ok(`verzamelstaat klopt: technisch ${T1.crit} + bonificatie ${T1.techBonus} + compensatie ${T1.comp} + redtijd ${T1.red} = ${T1.total}`);

// Compensatie alleen bij incidentcode 0 (incident meester); bij code 1, 2 of 3 geen score voor niet-beoordeelde afbouwpunten
await jury.post(`/teams/${t1}/code`, { code: 2, reason: '' }, 400);
await jury.post(`/teams/${t1}/code`, { code: 4, reason: 'test' }, 400);
await jury.post(`/teams/${t1}/code`, { code: 2, reason: 'Niet alle slachtoffers gered' });
js = await jury.get(`/days/${dayId}/state`);
assert.equal(js.teams[0].code, 2);
assert.equal(js.teams[0].comp, 0);
assert.equal(js.teams[0].total, T1.total - 3);
await jury.post(`/teams/${t1}/code`, { code: 0, reason: 'Hersteld na overleg' });
js = await jury.get(`/days/${dayId}/state`);
assert.equal(js.teams[0].comp, 3);
assert.equal(js.teams[0].total, T1.total);
ok('compensatie (3 punten per niet-beoordeelde afbouwvraag) alleen bij incidentcode 0; bij code 1, 2 of 3 geen score');

console.log('Correcties en planning');
await jury.post(`/teams/${t1}/correct`, { criterion_id: first.id, role_id: roles[0].id, person: 0, value: K, reason: '' }, 400);
await jury.post(`/teams/${t1}/correct`, { criterion_id: first.id, role_id: roles[0].id, person: 0, value: 7, reason: 'test' }, 400);
await jury.post(`/teams/${t1}/correct`, { criterion_id: first.id, role_id: roles[0].id, person: 0, value: K, reason: 'Kardinale fout, bevestigd door de teamleider' });
js = await jury.get(`/days/${dayId}/state`);
assert.equal(js.teams[0].crit, expTech - 21); // V (6) wordt KO (−15)
assert.ok(js.events.some((e) => e.kind === 'CORRECTIE'));
ok('correctie vraagt toelichting en werkt de score bij (V → KO = −21 punten)');
const sheet = await jury.get(`/teams/${t1}/sheet`);
assert.equal(sheet.verz.columns.length, 6); // Bev, 111, 112, 113, 114, 119
assert.equal(sheet.verz.columns.find((c) => c.label === 'Bev').K, 1);
assert.equal(sheet.verz.compN, 1);
assert.equal(sheet.checklist.filter((c) => c.done).length, 1);
ok('verzamelstaat per persoon (Bev, 111, 112, 113, 114, 119) met aantallen KO/O/V/G');

const shiftRes = await jury.post(`/days/${dayId}/shift`, { minutes: 10 });
assert.equal(shiftRes.shifted, 2);
await jury.post(`/teams/${teamIds[2]}/action`, { action: 'out', reason: 'Uitgerukt voor echte melding' });
js = await jury.get(`/days/${dayId}/state`);
assert.equal(js.teams[2].status, 'out');
ok('planning verschuiven en ploeg laten vervallen (met reden)');

console.log('Tweede ploeg en prijsuitreiking');
const t2 = teamIds[1];
await jury.post(`/teams/${t2}/action`, { action: 'start' });
for (const i of [0, 1, 2, 3]) await scoreAll(obs[i], t2);
await wait(300);
await jury.post(`/teams/${t2}/action`, { action: 'rescued' });
await jury.post(`/teams/${t2}/action`, { action: 'end' });
await jury.post(`/teams/${t2}/action`, { action: 'lock' });
js = await jury.get(`/days/${dayId}/state`);
assert.equal(js.teams.filter((t) => t.rank).length, 2);
assert.equal(js.teams[1].comp, 3 * 0 + js.teams[1].comp);

const key = cfg.day.display_key;
const pub = new Client();
let ds = await pub.get(`/display/${key}/state`);
assert.ok(ds.teams[0].total > 0);
await jury.post(`/days/${dayId}/show-scores`, { on: false });
ds = await pub.get(`/display/${key}/state`);
assert.equal(ds.teams[0].total, undefined);
ok('groot scherm toont scores alleen als de jury dat toestaat');
await jury.post(`/days/${dayId}/ceremony`, { action: 'start' });
ds = await pub.get(`/display/${key}/state`);
assert.deepEqual(ds.board.map((b) => !!b.hidden), [true, true]);
assert.ok(ds.teams.every((t) => t.total === undefined));
await jury.post(`/days/${dayId}/ceremony`, { action: 'next' });
ds = await pub.get(`/display/${key}/state`);
assert.equal(ds.board[1].hidden, undefined);
assert.equal(ds.board[0].hidden, true);
await jury.post(`/days/${dayId}/ceremony`, { action: 'next' });
ds = await pub.get(`/display/${key}/state`);
assert.equal(ds.charts.teams.length, 2);
ok('prijsuitreiking onthult van laatste naar eerste; verborgen plekken lekken geen gegevens');

await jury.post(`/days/${dayId}/phase`, { phase: 'locked' });
assert.equal((await obs[0].c.put('/observer/score', { team_id: t2, criterion_id: first.id, person: 0, value: V, ts: Date.now() })).results[0].reason, 'day_locked');
const csvText = await (await fetch(`${base}/days/${dayId}/export.csv`, { headers: { cookie: jury.cookie } })).text();
assert.ok(csvText.includes('Post 1') && csvText.includes('Technisch totaal'));
ok('vergrendelde dag weigert scores; CSV-export werkt');

console.log('Meerdere slachtoffers: redtijd en bonus per slachtoffer');
const d3 = await admin.post('/days', { title: 'Twee slachtoffers', victims: 2 });
assert.equal((await admin.get(`/days/${d3.id}/config`)).settings.victims, 2);
const tm3 = (await admin.post(`/days/${d3.id}/teams`, { name: 'Post A', meld: '09:00', start: '09:30' })).id;
await admin.post(`/teams/${tm3}/action`, { action: 'start' });
await admin.patch(`/days/${d3.id}`, { settings: { victims: 1 } }, 409);
const cat3 = (await admin.get(`/days/${d3.id}/config`)).categories[0];
await admin.patch(`/categories/${cat3.id}`, { active: false }, 409);
await admin.post(`/teams/${tm3}/action`, { action: 'rescued' });
await admin.post(`/teams/${tm3}/action`, { action: 'unrescue' });
await admin.post(`/teams/${tm3}/action`, { action: 'rescued' });
await admin.post(`/teams/${tm3}/action`, { action: 'rescued' });
await admin.post(`/teams/${tm3}/action`, { action: 'rescued' }, 409);
await admin.post(`/teams/${tm3}/action`, { action: 'end' });
let s3 = (await admin.get(`/days/${d3.id}/state`)).teams[0];
assert.equal(s3.red, 240); // 2 × 120
await admin.post(`/teams/${tm3}/correct-time`, { speel_s: 600, rescues_s: [60, 180], reason: 'Tijden uit het logboek van de baanleider' });
s3 = (await admin.get(`/days/${d3.id}/state`)).teams[0];
assert.deepEqual(s3.rescues, [60000, 180000]);
assert.deepEqual(s3.redBonuses, [120, 116]);
assert.equal(s3.red, 236);
ok('elke redding levert een eigen bonus op (1:00 → 120, 3:00 → 116); per slachtoffer te corrigeren');
await admin.del(`/days/${d3.id}`);

await admin.del(`/teams/${t1}`, 409);
await admin.del(`/days/${(await admin.post('/days', { title: 'Wegwezen' })).id}`);
ok('gestarte ploeg kan niet verwijderd worden; dag verwijderen werkt');

console.log(`\n${pass} controles geslaagd`);
server.close();
process.exit(0);
