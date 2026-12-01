import { $, api, clockOf, confirmBox, debounce, esc, fail, fmtMs, setOffset, snow, sse, toast, typing } from '../lib.js';
import { go } from '../router.js';
import { getObserver, setObserver } from './access.js';

const QK = 'vt_obs_queue', SK = 'vt_obs_state';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* geen opslag */ } };
const STAFF = { coordinator: 'coördinator', baanleider: 'baanleider' };
const mk = (id, p) => `${id}|${p}`;

/* Scherm voor waarnemers, coördinator en baanleider. Scoren (KO/O/V/G per persoon) werkt ook zonder verbinding. */
export async function observerView(root) {
  const me = getObserver();
  if (!me) { go('/join', true); return; }
  const H = { 'x-observer-token': me.token };
  let S = null, online = true, queue = read(QK, []), flushing = false;
  let mode = sessionStorage.getItem('vt_obs_mode') || 'card';
  let idx = null, baanRole = null;

  /* ---------- gegevens ---------- */
  const baanRoles = () => (S && S.baan) || [];
  const applyQueue = () => {
    if (!S || !S.team) return;
    for (const it of queue) {
      if (it.team_id !== S.team.id) continue;
      if (S.mode === 'scoring') {
        if (it.type === 'score') S.scores[mk(it.criterion_id, it.person || 0)] = { value: it.value, note: it.note || '' };
        if (it.type === 'finish') S.finished = true;
      } else if (S.mode === 'baan' && it.type === 'score') {
        const r = baanRoles().find((x) => x.id === it.role_id);
        if (r) r.scores[mk(it.criterion_id, it.person || 0)] = { value: it.value, note: it.note || '' };
      }
    }
  };
  async function load() {
    try {
      const s = await api('GET', '/observer/state', undefined, H);
      setOffset(s.now);
      S = s; online = true;
      write(SK, s);
      applyQueue();
      if (queue.length) flush();
    } catch (e) {
      if (e.status === 401) { setObserver(null); go('/join', true); return; }
      online = false;
      if (!S) { S = read(SK, null); if (S) applyQueue(); }
      if (!S) { root.innerHTML = '<div class="p" style="max-width:480px;margin:60px auto"><h2><span>Geen verbinding</span></h2><p>Open de app één keer met internet om te starten.</p></div>'; return; }
    }
    draw();
  }
  async function flush() {
    if (flushing || !queue.length) return;
    flushing = true;
    try {
      while (queue.length) {
        const batch = queue.slice(0, 100);
        const r = await api('POST', '/observer/sync', { items: batch }, H);
        queue = queue.slice(batch.length);
        write(QK, queue);
        const rejected = r.results.map((x, i) => ({ x, it: batch[i] })).filter((z) => !z.x.ok);
        const closed = rejected.filter((z) => ['closed', 'day_locked', 'finished', 'not_linked'].includes(z.x.reason));
        if (closed.length) toast(`${closed.length} wijziging(en) konden niet meer verwerkt worden: het beoordelingsvenster was al gesloten.`, 'bad');
        const other = rejected.filter((z) => !closed.includes(z));
        if (other.length) toast(other[0].x.reason === 'note_missing' ? 'Afronden mislukt: vul eerst alle toelichtingen in.' : other[0].x.reason === 'incomplete' ? 'Afronden mislukt: nog niet alle beoordelingspunten zijn beoordeeld.' : 'Een wijziging is geweigerd.', 'bad');
      }
      online = true;
      const s = await api('GET', '/observer/state', undefined, H);
      setOffset(s.now); S = s; write(SK, s); applyQueue(); draw();
    } catch (e) {
      if (e.status === 401) { setObserver(null); go('/join', true); return; }
      online = false; draw();
    } finally { flushing = false; }
  }
  const enqueue = (item) => { queue.push({ ...item, ts: snow() }); write(QK, queue); flush(); };

  /* ---------- context: eigen functie, of (baanleider) de gekozen functie ---------- */
  const curRole = () => (S.mode === 'baan' ? baanRoles().find((r) => r.id === baanRole) || baanRoles()[0] : null);
  const curScores = () => (S.mode === 'baan' ? (curRole() ? curRole().scores : {}) : S.scores);
  const curCriteria = () => (S.mode === 'baan' ? (curRole() ? curRole().criteria : []) : S.criteria || []);
  const curPersons = () => (S.mode === 'baan' ? (curRole() ? curRole().persons : ['']) : S.persons || ['']);
  const items = () => curCriteria().flatMap((c) => c.items.map((i) => ({ ...i, cat: c.name })));
  const cellsOf = (it) => (it.kind === 'check' ? [0] : curPersons().map((_, p) => p));
  const val = (id, p) => { const e = curScores()[mk(id, p)]; return e && e.value != null ? e.value : null; };
  const isCheck = (it) => it.kind === 'check';
  const needsNote = (it, p) => { const v = val(it.id, p); return !isCheck(it) && v != null && S.notePoints.includes(v); };
  const noteOf = (it, p) => (curScores()[mk(it.id, p)] || {}).note || '';
  const noteOk = (it, p) => !needsNote(it, p) || !!noteOf(it, p).trim();
  // 'open' | 'part' | 'miss' | 'ok'
  const itemState = (it) => {
    const cs = cellsOf(it), filled = cs.filter((p) => val(it.id, p) != null).length;
    if (!filled) return 'open';
    if (cs.some((p) => val(it.id, p) != null && !noteOk(it, p))) return 'miss';
    return filled === cs.length ? 'ok' : 'part';
  };
  const stat = () => {
    let total = 0, done = 0, miss = 0, reqOpen = 0;
    items().forEach((it) => cellsOf(it).forEach((p) => {
      total++;
      if (val(it.id, p) != null) { done++; if (!noteOk(it, p)) miss++; } else if (!it.comp) reqOpen++;
    }));
    return { total, done, miss, reqOpen };
  };
  const windowOpen = () => {
    if (!S.team || S.day.phase === 'locked') return false;
    const inWindow = S.team.status === 'run' || (S.team.status === 'wrap' && snow() < S.team.wrap_end);
    if (S.mode === 'baan') return inWindow;
    return S.mode === 'scoring' && !S.finished && inWindow;
  };
  const lvl = (v) => S.levels.find((l) => l.points === v);
  const lvlLabel = (it, v) => (isCheck(it) ? (v === 1 ? 'Ja' : 'Nee') : (lvl(v) || { short: v }).short);

  /* ---------- tekenen ---------- */
  const head = () => `<header class="top"><a class="brand" href="/obs" data-link><span class="logo"></span><span><b>${esc(S.day.title)}</b><small>${esc(S.observer.name)}${S.role ? ' · ' + esc(S.role.name) : ''}${S.observer.staff ? ' · ' + STAFF[S.observer.staff] : ''}</small></span></a>
    <button class="btn sm" data-leave>Afmelden</button></header>
    ${!online ? `<div class="offline">⚠ Geen verbinding. ${S.mode === 'baan' ? 'Beoordelingen worden bewaard en verstuurd zodra je weer online bent; de knoppen voor de inzet werken alleen met verbinding.' : 'Je scores worden bewaard en automatisch verstuurd zodra je weer online bent'}${queue.length ? ` (${queue.length} in de wachtrij)` : ''}.</div>`
      : queue.length ? `<div class="note">${queue.length} wijziging(en) worden verstuurd…</div>` : ''}`;

  function draw() {
    if (!S) return;
    const y = scrollY;
    let body = '';
    if (S.mode === 'pending') body = pending();
    else if (S.mode === 'rejected') body = rejected();
    else if (S.mode === 'coordinator') body = coordinator();
    else if (S.mode === 'baan') body = baan();
    else body = S.mode === 'scoring' ? scoring() : waiting();
    root.innerHTML = `<div class="obsapp">${head()}${body}</div>${S.mode === 'scoring' ? footer() : ''}`;
    scrollTo(0, y);
    tick();
  }

  const pending = () => `<section class="p center" style="margin-top:20px"><h2 style="justify-content:center"><span>Aangemeld</span></h2>
    <div class="state idle pulse" style="margin:10px 0">WACHT OP KOPPELING</div>
    <p class="ink2">Hoi <b>${esc(S.observer.name)}</b>. De jury koppelt je zo meteen aan een functie. Dit scherm werkt vanzelf bij.</p>
    <p class="hint">${esc(S.day.place || '')} ${esc(S.day.date || '')}</p></section>`;
  const rejected = () => `<section class="p center" style="margin-top:20px"><h2 style="justify-content:center"><span>Niet toegelaten</span></h2><p class="ink2">De jury heeft deze aanmelding niet geaccepteerd.</p><button class="btn pri" data-leave>Opnieuw aanmelden</button></section>`;

  const waiting = () => {
    const n = S.next, last = S.day.phase === 'locked';
    return `<section class="p center" style="margin-top:14px"><h2 style="justify-content:center"><span>${last ? 'Wedstrijddag afgesloten' : 'Wachten op de start'}</span></h2>
      ${last ? '<p class="ink2">De uitslag is vergrendeld. Bedankt voor het waarnemen!</p>' : n ? `<div class="biglabel">Volgende ploeg</div><div class="nm" style="margin:4px 0">${esc(n.name)}</div>
        <div class="cd" data-cdn="${esc(n.start || '')}">--:--</div><div class="cdl">tot geplande start ${esc(n.start || '')}</div>
        <p class="ink2" style="margin-top:16px">Zodra de inzet start, verschijnt je beoordelingslijst vanzelf${S.role ? ` voor <b>${esc(S.role.name)}</b>` : ''}.</p>` : '<p class="ink2">Er komen geen ploegen meer.</p>'}</section>`;
  };

  /* ----- coördinator: ploegen aanwezig markeren op de basislocatie ----- */
  const coordinator = () => `<section class="p" style="margin:14px 0"><h2><span>Aanwezigheid ploegen</span></h2>
    <p class="hint" style="margin-top:0">Markeer een ploeg als aanwezig zodra die zich meldt op de basislocatie.</p>
    ${S.teams.map((t) => {
      const f = ['plan', 'ready'].includes(t.status);
      const st = t.status === 'run' ? 'speelt nu' : t.status === 'wrap' ? 'afronden' : t.status === 'done' ? 'gespeeld' : t.ready_at ? 'aanwezig · klaar op de baan' : t.gemeld_at ? 'aanwezig' : 'nog niet aanwezig';
      return `<div class="wm"><div><b>${esc(t.name)}</b><small>meld ${esc(t.meld || '–')} · start ${esc(t.start || '–')} · ${st}</small></div>
        ${f ? `<button class="btn ${t.gemeld_at ? 'ok' : 'pri'}" data-mark="gemeld" data-tid="${t.id}" data-on="${t.gemeld_at ? 0 : 1}">${t.gemeld_at ? '✓ Aanwezig' : 'Markeer aanwezig'}</button>` : ''}</div>`;
    }).join('') || '<p class="mut">Geen ploegen.</p>'}</section>`;

  /* ----- baanleider: inzet bedienen en beoordelingen van alle functies aanpassen ----- */
  function baan() {
    const t = S.team, n = S.next, V = S.settings.victims || 1;
    let card;
    if (t) {
      const run = t.status === 'run', rn = t.rescued_n || 0, all = rn >= V;
      card = `<section class="p" style="margin-top:14px"><div class="row sp"><div><div class="biglabel">${run ? 'Inzet loopt' : 'Afrondtijd waarnemers'}</div><div class="nm" style="font-size:24px">${esc(t.name)}</div></div>
        <div class="center"><div class="biglabel" data-tlabel></div><div class="mono" style="font-size:34px;color:var(--cy)" data-obs-timer>--:--</div></div></div>
        <div class="steps" style="margin-top:10px"><div class="ok">✓ Start</div><div class="${all ? 'ok' : 'cur'}">${all ? '✓ ' : ''}Slachtoffer${V > 1 ? 's' : ''} ${V > 1 ? rn + '/' + V : ''}</div><div class="${run ? '' : 'ok'}">${run ? '' : '✓ '}Einde</div></div>
        ${run ? `<button class="btn pri big" data-bact="rescued" data-tid="${t.id}" ${all ? 'disabled' : ''}>${all ? '✓ ' + (V > 1 ? 'Alle slachtoffers bevrijd' : 'Slachtoffer bevrijd') : V > 1 ? `Slachtoffer bevrijd (${rn + 1} van ${V})` : 'Slachtoffer bevrijd'}</button>
          <button class="btn dng big" data-bact="end" data-tid="${t.id}">■ Einde inzet</button>
          ${rn ? `<button class="btn sm" data-bact="unrescue" data-tid="${t.id}" style="margin-top:8px">Laatste bevrijding ongedaan maken</button>` : ''}`
          : '<p class="ink2">De inzet is afgelopen. Beoordelingen kunnen nog aangepast worden zolang de afrondtijd loopt.</p>'}
        <div style="margin-top:16px"><div class="biglabel">Incidentcode</div>
         <input type="range" min="0" max="3" step="1" value="${t.code || 0}" data-code="${t.id}" aria-label="Incidentcode" style="margin-top:6px">
         <div class="row sp mono" style="padding:0 4px;color:var(--ink2)"><span>0</span><span>1</span><span>2</span><span>3</span></div>
         <div class="hint" data-codelbl>${(t.code || 0) === 0 ? 'Code 0: incident meester' : `Code ${t.code}: incident niet meester (geen compensatie voor afbouw)`}</div></div></section>`;
    } else if (n) {
      card = `<section class="p center" style="margin-top:14px"><h2 style="justify-content:center"><span>Volgende ploeg</span></h2><div class="nm">${esc(n.name)}</div>
        <div class="row" style="justify-content:center;margin:8px 0"><span class="chip"><i class="dot ${n.gemeld_at ? '' : 'm'}"></i>${n.gemeld_at ? 'Aanwezig' : 'Nog niet aanwezig'}</span><span class="chip"><i class="dot ${n.ready_at ? 'w' : 'm'}"></i>${n.ready_at ? 'Klaar' : 'Niet klaar'}</span></div>
        <div class="cd" data-cdn="${esc(n.start || '')}">--:--</div><div class="cdl">tot geplande start ${esc(n.start || '')}</div>
        <button class="btn big ${n.ready_at ? 'ok' : ''}" data-mark="ready" data-tid="${n.id}" data-on="${n.ready_at ? 0 : 1}" style="margin-top:14px">${n.ready_at ? '✓ Ploeg is klaar op de baan' : '⚡ Ploeg is klaar op de baan'}</button>
        <button class="btn pri big" data-bact="start" data-tid="${n.id}" data-aanwezig="${n.gemeld_at ? 1 : 0}" ${S.day.phase === 'locked' ? 'disabled' : ''}>▶ Start inzet</button></section>`;
    } else {
      card = '<section class="p center" style="margin-top:14px"><h2 style="justify-content:center"><span>Geen ploegen meer</span></h2><p class="ink2">Alle ploegen zijn gespeeld of vervallen.</p></section>';
    }
    const chk = t && S.checklist && S.checklist.length ? checklist() : '';
    if (!t || !S.baan.length) return card + chk;
    if (baanRole == null || !S.baan.some((r) => r.id === baanRole)) baanRole = S.baan[0].id;
    const r = curRole();
    return `${card}${chk}<section class="p" style="margin-top:14px"><h2><span>Beoordelingen aanpassen</span></h2>
      <p class="hint" style="margin-top:0">Je kunt de beoordelingen van alle functies van de lopende ploeg wijzigen, bijvoorbeeld als een waarnemer problemen heeft. Wijzigingen worden gelogd.</p>
      <div class="seg" style="width:100%">${S.baan.map((x) => `<button class="${x.id === r.id ? 'on' : ''}" data-brole="${x.id}">${esc(x.name)} <span class="mono">${x.done}/${x.total}</span></button>`).join('')}</div>
      <div class="hint" style="margin:8px 0 0">${r.observer ? `<i class="dot ${r.observer.online ? '' : 'm'}" style="margin-right:6px"></i>${esc(r.observer.name)} · ${r.observer.online ? 'online' : 'offline'}` : '<span style="color:var(--bad)">Geen waarnemer gekoppeld aan deze functie</span>'}${r.finished ? ' · afgerond door waarnemer' : ''}</div></section>${legend()}${list(windowOpen())}`;
  }

  // Checklist meldkamer (door de organisatie gespeeld): afvinken wat gedaan is. Geen punten.
  const checklist = () => {
    const n = S.checklist.filter((c) => c.done).length;
    return `<section class="p" style="margin-top:14px"><h2><span>Checklist meldkamer</span><span class="mono mut">${n}/${S.checklist.length}</span></h2>
      <p class="hint" style="margin-top:0">Vink af wat de meldkamer (organisatie) heeft gedaan of wat de ploeg heeft doorgegeven. Hier worden geen punten voor gegeven.</p>
      ${S.checklist.map((c) => `<button class="chk ${c.done ? 'on' : ''}" data-chk="${c.idx}" data-tid="${S.team.id}" data-done="${c.done ? 0 : 1}" aria-pressed="${c.done}"><span class="box">${c.done ? '✓' : ''}</span><span>${esc(c.text)}</span></button>`).join('')}</section>`;
  };

  /* ----- waarnemer ----- */
  const legend = () => `<details class="p" style="margin-top:14px"><summary style="cursor:pointer;font-weight:600">Betekenis van KO, O, V en G</summary>
    ${S.levels.map((l) => `<div class="row" style="margin-top:8px;flex-wrap:nowrap;align-items:flex-start"><span class="lvl lv-${l.code} on">${l.short}</span><div><b>${esc(l.label)}</b> <span class="mono">${l.points}</span><div class="hint">${esc(l.text)}</div></div></div>`).join('')}
    <p class="hint">Toelichting is verplicht bij KO, O en G. Bij KO: stem eerst af met de teamleider om de noodzaak te toetsen en een domino-effect te voorkomen.</p></details>`;

  function scoring() {
    const t = S.team, open = windowOpen();
    const its = items();
    if (idx == null) { const f = its.findIndex((i) => itemState(i) !== 'ok' && !(i.comp && itemState(i) === 'open')); idx = f < 0 ? its.length : f; }
    idx = Math.min(idx, its.length);
    const dots = its.map((i, n) => { const s = itemState(i); return `<button class="dotb ${s === 'ok' ? 'ok' : s === 'miss' ? 'miss' : s === 'part' ? 'part' : ''} ${n === idx ? 'cur' : ''}" data-go="${n}" aria-label="Punt ${n + 1}: ${esc(i.name)}"></button>`; }).join('');
    const banner = `<section class="p" style="margin-top:14px"><div class="row sp"><div><div class="biglabel">Nu aan de beurt</div><div class="nm" style="font-size:24px">${esc(t.name)}</div></div>
      <div class="center"><div class="biglabel" data-tlabel></div><div class="mono" style="font-size:30px;color:var(--cy)" data-obs-timer>--:--</div></div></div>
      ${S.finished ? '<div class="note" style="margin-top:10px">✓ Je beoordeling is afgerond en vergrendeld.</div>' : !open ? '<div class="warn" style="margin-top:10px">Het beoordelingsvenster is gesloten. Wijzigingen zijn niet meer mogelijk.</div>' : ''}
      <div class="seg" style="margin-top:10px"><button class="${mode === 'card' ? 'on' : ''}" data-m="card">Eén per scherm</button><button class="${mode === 'list' ? 'on' : ''}" data-m="list">Alles in lijst</button></div>
      ${mode === 'card' ? `<div class="dots">${dots}<button class="dotb sum ${idx === its.length ? 'cur' : ''}" data-go="${its.length}" aria-label="Overzicht">Σ</button></div>` : ''}</section>${legend()}`;
    if (mode === 'list') return banner + list(open);
    if (idx === its.length) return banner + summary(its, open);
    return banner + card(its[idx], open, its.length);
  }

  /* Eén rij knoppen voor één persoon (KO/O/V/G of Ja/Nee). */
  const levelBtns = (it, p, open, big) => {
    const v = val(it.id, p);
    const opts = isCheck(it) ? [{ points: 1, short: 'Ja', code: 'V', label: 'Gedaan' }, { points: 2, short: 'Nee', code: 'K', label: 'Niet gedaan' }] : S.levels;
    return opts.map((l) => `<button class="lvl lv-${l.code} ${v === l.points ? 'on' : ''} ${big ? 'big' : ''}" data-sc="${it.id}" data-p="${p}" data-v="${l.points}" ${open ? '' : 'disabled'} aria-pressed="${v === l.points}" aria-label="${esc(l.label)}">${esc(l.short)}${big && !isCheck(it) ? `<small>${l.points}</small>` : ''}</button>`).join('');
  };
  const personLabel = (p) => { const l = curPersons()[p]; return curPersons().length > 1 ? l || `Persoon ${p + 1}` : ''; };
  const noteBox = (it, p, open) => {
    const e = curScores()[mk(it.id, p)];
    if (!e || e.value == null || isCheck(it)) return '';
    const need = needsNote(it, p);
    if (!need && !(e.note || '') && !e._open) return open ? `<button class="btn sm" data-addnote="${it.id}" data-p="${p}" style="margin-top:6px">+ opmerking</button>` : '';
    const lv = lvl(e.value);
    return `${e.value === -15 ? '<div class="warn" style="margin:8px 0 0">KO: stem af met de teamleider om de noodzaak te toetsen en een domino-effect te voorkomen.</div>' : ''}<textarea data-note="${it.id}" data-p="${p}" class="${need && !(e.note || '').trim() ? 'bad' : ''}" rows="2" style="margin-top:6px" placeholder="${need ? `Toelichting (verplicht bij ${lv ? lv.short : ''})` : 'Opmerking (optioneel)'}" ${open ? '' : 'disabled'}>${esc(e.note || '')}</textarea>`;
  };

  function card(it, open, total) {
    const state = itemState(it), blocked = state === 'miss' || (state !== 'ok' && !it.comp);
    const ps = cellsOf(it);
    return `<section class="p" style="margin-top:14px"><div class="hint">${esc(it.cat)} · ${idx + 1} van ${total}${it.comp ? ' · compensatievraag' : ''}${isCheck(it) ? ' · controlevraag (geen punten)' : ''}</div>
      <h2 style="font-size:20px;line-height:1.3;margin:6px 0 14px;letter-spacing:normal;text-transform:none;color:var(--ink)">${esc(it.name)}</h2>
      ${ps.map((p) => `<div style="margin-bottom:14px">${personLabel(p) ? `<div class="biglabel" style="margin-bottom:6px">${esc(personLabel(p))}</div>` : ''}
        <div class="lvls">${levelBtns(it, p, open, true)}</div>
        ${val(it.id, p) != null && !isCheck(it) ? `<div class="hint" style="margin-top:4px"><b>${esc(lvl(val(it.id, p)).label)}</b> · ${esc(lvl(val(it.id, p)).text)}</div>` : ''}${noteBox(it, p, open)}</div>`).join('')}
      ${it.comp ? '<p class="hint">Compensatievraag: laat je deze leeg omdat er niet is opgeruimd, dan krijgt de ploeg compensatiepunten.</p>' : ''}
      <div class="row sp" style="margin-top:8px"><button class="btn" data-nav="-1" ${idx === 0 ? 'disabled' : ''}>← Vorige</button>
       <button class="btn pri" data-nav="1" ${!blocked || (it.comp && state === 'open') ? '' : 'disabled'}>${state === 'open' && it.comp ? 'Overslaan →' : idx === total - 1 ? 'Overzicht →' : 'Volgende →'}</button></div></section>`;
  }
  function summary(its, open) {
    const first = its.findIndex((i) => { const s = itemState(i); return s !== 'ok' && !(i.comp && s === 'open'); });
    return `<section class="p" style="margin-top:14px"><h2><span>Overzicht</span></h2><div class="scroll"><table><tbody>${its.map((i, n) => {
      const s = itemState(i);
      const vals = cellsOf(i).map((p) => { const v = val(i.id, p); return v == null ? '–' : lvlLabel(i, v); }).join(' · ');
      return `<tr style="cursor:pointer" data-go="${n}"><td class="mono mut">${n + 1}</td><td>${esc(i.name)}<div class="hint">${esc(i.cat)}${i.comp ? ' · compensatie' : ''}</div></td><td class="n mono"><b>${vals}</b></td><td>${s === 'ok' ? '✓' : s === 'miss' ? '⚠ toelichting' : s === 'open' && i.comp ? 'compensatie' : '⚠ open'}</td></tr>`;
    }).join('')}</tbody></table></div>
      ${first >= 0 && open ? `<button class="btn pri" style="margin-top:12px" data-go="${first}">Naar eerstvolgend open punt</button>` : ''}
      <p class="hint">Tik op een regel om een score te wijzigen.</p></section>`;
  }
  function list(open) {
    return curCriteria().map((c) => `<section class="p" style="margin-top:14px"><h2><span>${esc(c.name)}</span></h2>${c.items.map((i) => {
      const ps = cellsOf(i);
      return `<div style="padding:10px 0;border-top:1px solid var(--line2)"><div style="font-weight:600;margin-bottom:8px;line-height:1.35">${esc(i.name)}${i.comp ? ' <span class="hint">(compensatie)</span>' : ''}</div>
        ${ps.map((p) => `<div class="row" style="flex-wrap:nowrap;gap:8px;margin-bottom:6px">${personLabel(p) ? `<span class="mono" style="width:38px;color:var(--ink2)">${esc(personLabel(p))}</span>` : ''}<div class="lvls" style="flex:1">${levelBtns(i, p, open, false)}</div></div>${noteBox(i, p, open)}`).join('')}</div>`;
    }).join('')}</section>`).join('');
  }

  function footer() {
    const st = stat(), open = windowOpen();
    const ok = open && st.reqOpen === 0 && st.miss === 0 && st.total > 0;
    return `<div class="obsfoot"><div style="flex:1;min-width:0"><div class="row" style="flex-wrap:nowrap"><div class="bar" style="flex:1"><i class="${st.reqOpen === 0 ? 'ok' : ''}" style="width:${st.total ? st.done / st.total * 100 : 0}%"></i></div><span class="mono">${st.done}/${st.total}</span></div>
      <div class="hint">${S.finished ? 'Afgerond' : !open ? 'Venster gesloten' : st.miss ? `${st.miss} toelichting(en) ontbreken` : st.reqOpen ? `Nog ${st.reqOpen} te beoordelen` : 'Klaar om af te ronden'}</div></div>
      ${S.finished ? '<span class="chip"><i class="dot"></i>Afgerond</span>' : `<button class="btn pri" data-finish ${ok ? '' : 'disabled'}>Afronden</button>`}</div>`;
  }

  /* ---------- tikken ---------- */
  function tick() {
    const now = snow();
    const t = S && S.team;
    const tm = $('[data-obs-timer]', root);
    if (tm && t) {
      const lbl = $('[data-tlabel]', root);
      if (t.status === 'wrap' || (t.ended_at && now > t.ended_at)) { tm.textContent = fmtMs(Math.max(0, t.wrap_end - now)); lbl.textContent = 'afrondtijd'; if (now > t.wrap_end && windowOpen()) draw(); }
      else { tm.textContent = fmtMs(now - t.started_at); lbl.textContent = 'werktijd'; }
    }
    const cd = $('[data-cdn]', root);
    if (cd && cd.dataset.cdn) {
      const [h, m] = cd.dataset.cdn.split(':').map(Number);
      const d = new Date(now); d.setHours(h, m, 0, 0);
      const diff = d - now, a = Math.abs(diff);
      cd.textContent = (diff < 0 ? '+' : '') + fmtMs(a);
      cd.classList.toggle('late', diff < 0);
    }
  }

  /* ---------- bediening ---------- */
  const rolePart = () => (S.mode === 'baan' ? { role_id: curRole().id } : {});
  const sendNote = debounce((id, p) => {
    const e = curScores()[mk(id, p)];
    if (e && e.value != null && windowOpen()) enqueue({ type: 'score', team_id: S.team.id, criterion_id: +id, person: +p, value: e.value, note: e.note || '', ...rolePart() });
  }, 700);
  const baanAct = async (id, action) => { await api('POST', `/observer/team/${id}/action`, { action }, H); await load(); };

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button,tr[data-go]');
    if (!b) return;
    const d = b.dataset;
    try {
      if (d.leave !== undefined) {
        if (!(await confirmBox('Afmelden', 'Je wordt afgemeld op dit toestel.', 'Afmelden', true))) return;
        try { await api('POST', '/observer/leave', {}, H); } catch { /* al weg */ }
        setObserver(null); write(QK, []); go('/join'); return;
      }
      if (d.m) { mode = d.m; sessionStorage.setItem('vt_obs_mode', mode); draw(); return; }
      if (d.go !== undefined) { idx = +d.go; draw(); scrollTo(0, 0); return; }
      if (d.nav) { idx = (idx || 0) + +d.nav; draw(); scrollTo(0, 0); return; }
      if (d.brole) { baanRole = +d.brole; draw(); return; }
      if (d.sc) {
        if (!windowOpen()) return;
        const id = +d.sc, p = +d.p, v = +d.v, sc = curScores(), key = mk(id, p), cur = sc[key] || { note: '' };
        const it = items().find((x) => x.id === id);
        sc[key] = { value: v, note: cur.note || '' };
        enqueue({ type: 'score', team_id: S.team.id, criterion_id: id, person: p, value: v, note: cur.note || '', ...rolePart() });
        try { navigator.vibrate && navigator.vibrate(15); } catch { /* niet ondersteund */ }
        draw();
        // Eén per scherm: ga door zodra alle personen beoordeeld zijn en er geen toelichting nodig is (bijvoorbeeld bij V).
        if (S.mode === 'scoring' && mode === 'card' && it && itemState(it) === 'ok') { const at = idx; setTimeout(() => { if (idx === at && !typing(root)) { idx = at + 1; draw(); scrollTo(0, 0); } }, 380); }
        return;
      }
      if (d.addnote) { const e2 = curScores()[mk(+d.addnote, +d.p)]; if (e2) e2._open = true; draw(); const ta = $(`[data-note="${d.addnote}"][data-p="${d.p}"]`, root); if (ta) ta.focus(); return; }
      if (d.finish !== undefined) {
        if (!(await confirmBox('Beoordeling afronden', 'Na afronden kun je je scores niet meer wijzigen. Compensatievragen die je leeg liet, krijgen compensatiepunten.', 'Afronden'))) return;
        S.finished = true; enqueue({ type: 'finish', team_id: S.team.id }); draw(); return;
      }
      if (d.chk !== undefined) {
        await api('POST', `/observer/team/${d.tid}/check`, { index: +d.chk, done: d.done === '1' }, H); await load(); return;
      }
      if (d.mark) {
        await api('POST', `/observer/team/${d.tid}/mark`, { what: d.mark, on: d.on === '1' }, H); await load(); return;
      }
      if (d.bact) {
        const a = d.bact;
        if (a === 'start') {
          const warn = d.aanwezig === '0' ? ' Let op: deze ploeg is nog niet als aanwezig gemarkeerd.' : '';
          if (!(await confirmBox('Start inzet', `De klok loopt direct en de beoordeling opent voor alle waarnemers.${warn}`, 'Start inzet'))) return;
        }
        if (a === 'end' && !(await confirmBox('Einde inzet', `De werktijd stopt nu en de waarnemers krijgen ${S.settings.wrapMin} minuten om af te ronden.`, 'Einde inzet', true))) return;
        if (a === 'unrescue' && !(await confirmBox('Ongedaan maken', 'De laatste bevrijding wordt teruggedraaid.', 'Ongedaan maken'))) return;
        await baanAct(d.tid, a);
        try { navigator.vibrate && navigator.vibrate(30); } catch { /* niet ondersteund */ }
        return;
      }
    } catch (err) { fail(err); }
  });
  root.addEventListener('input', (e) => {
    const rg = e.target.closest('[data-code]');
    if (rg) { const v = +rg.value, l = $('[data-codelbl]', root); if (l) l.textContent = v === 0 ? 'Code 0: incident meester' : `Code ${v}: incident niet meester (geen compensatie voor afbouw)`; return; }
    const ta = e.target.closest('[data-note]');
    if (!ta) return;
    const id = +ta.dataset.note, p = +ta.dataset.p, sc = curScores(), key = mk(id, p);
    if (!sc[key]) return;
    sc[key].note = ta.value;
    const it = items().find((x) => x.id === id);
    ta.classList.toggle('bad', !!it && needsNote(it, p) && !ta.value.trim());
    sendNote(id, p);
    if (S.mode === 'scoring') { const f = $('.obsfoot', root); if (f) f.outerHTML = footer(); }
    const nb = root.querySelector('[data-nav="1"]');
    if (nb && it && mode === 'card') nb.disabled = !(itemState(it) === 'ok' || (it.comp && itemState(it) === 'open'));
  });

  root.addEventListener('change', async (e) => {
    const rg = e.target.closest('[data-code]');
    if (!rg) return;
    try { await api('POST', `/observer/team/${rg.dataset.code}/code`, { code: +rg.value }, H); toast('Incidentcode ' + rg.value, 'ok'); await load(); } catch (err) { fail(err); await load(); }
  });

  /* ---------- realtime ---------- */
  const reload = debounce(() => { if (!typing(root)) load(); }, 150);
  const closeSse = sse(`/api/observer/stream?token=${encodeURIComponent(me.token)}`, reload, (ok) => { if (!ok) { online = false; if (S) draw(); } });
  const timers = [setInterval(tick, 250), setInterval(() => { if (!typing(root)) load(); }, 10000)];
  const onOnline = () => { load(); };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', () => { online = false; if (S) draw(); });

  await load();
  void clockOf;
  return () => { closeSse(); timers.forEach(clearInterval); window.removeEventListener('online', onOnline); };
}
