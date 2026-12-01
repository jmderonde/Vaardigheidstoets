import { $, $$, api, ask, confirmBox, esc, fail, toast } from '../lib.js';
import { go, header, requireLogin, wireLogout } from '../router.js';

/* Beheer van één wedstrijddag: algemeen, ploegen, juryleden, beoordeling (welke punten) en toegang voor waarnemers. */
export async function setupView(root, [dayId]) {
  const me = await requireLogin();
  if (!me) return;
  if (me.role !== 'admin') { go(`/day/${dayId}`, true); return; }
  let cfg = await api('GET', `/days/${dayId}/config`);
  let tab = sessionStorage.getItem('vt_setup_tab') || 'algemeen';
  const open = new Set(JSON.parse(sessionStorage.getItem('vt_setup_open') || '[]'));
  const started = () => cfg.teams.some((t) => t.started);
  const reload = async () => { cfg = await api('GET', `/days/${dayId}/config`); draw(); };
  const act = (fn) => async (...a) => { try { await fn(...a); } catch (e) { fail(e); } };

  const tabs = [['algemeen', 'Algemeen'], ['ploegen', 'Ploegen'], ['jury', 'Juryleden'], ['criteria', 'Beoordeling'], ['toegang', 'Toegang']];

  function draw() {
    const y = scrollY;
    const body = { algemeen, ploegen, jury, criteria, toegang }[tab]();
    root.innerHTML = `${header(me, `<a class="btn sm pri" href="/day/${dayId}" data-link>Naar de console</a>`)}
     <div style="max-width:1100px;margin:0 auto"><h1 style="font-size:22px;margin:0 0 4px">${esc(cfg.day.title)}</h1><p class="hint" style="margin-top:0">${esc(cfg.day.date || '')} ${esc(cfg.day.place || '')}</p>
     <nav class="tabs">${tabs.map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</nav>${body}</div>`;
    wireLogout(root);
    $$('[data-tab]', root).forEach((b) => (b.onclick = () => { tab = b.dataset.tab; sessionStorage.setItem('vt_setup_tab', tab); draw(); scrollTo(0, 0); }));
    wire[tab] && wire[tab]();
    scrollTo(0, y);
  }

  /* ----- algemeen ----- */
  const algemeen = () => {
    const s = cfg.settings;
    return `<section class="p"><h2><span>Wedstrijddag</span></h2><form id="gf"><div class="fg">
      <label class="f">Naam<input name="title" value="${esc(cfg.day.title)}" required></label><label class="f">Datum<input name="date" type="date" value="${esc(cfg.day.date || '')}"></label>
      <label class="f">Organiserende post<input name="place" value="${esc(cfg.day.place || '')}"></label><label class="f">Wisselbeker<input name="trophy" value="${esc(cfg.day.trophy || '')}"></label></div>
      <h3>Wedstrijdregels</h3><div class="fg">
      <label class="f">Aantal slachtoffers<input name="victims" type="number" min="1" max="10" value="${s.victims || 1}" ${started() ? 'disabled' : ''}></label>
      <label class="f">Maximale werktijd (min)<input name="maxSpeelMin" type="number" min="1" step="0.5" value="${s.maxSpeelMin}"></label>
      <label class="f">Afrondtijd waarnemers (min)<input name="wrapMin" type="number" min="0" max="60" value="${s.wrapMin}"></label>
      <label class="f">Compensatiepunten per niet-beoordeelde compensatievraag<input name="compPoints" type="number" min="0" max="50" value="${s.compPoints}"></label></div>
      <p class="hint">Scores: KO −15 · O 3 · V 6 (norm) · G 10. Toelichting is verplicht bij KO, O en G. Redtijd en bonus worden <b>per slachtoffer</b> bepaald; het aantal slachtoffers staat vast zodra de eerste inzet start. Een volgende inzet kan pas starten als de afrondtijd van de vorige voorbij is. Bij gelijke stand wint de minste werktijd.</p>
      <h3>Checklist meldkamer (baanleider)</h3>
      <label class="f">Eén punt per regel<textarea name="checklist" rows="8" spellcheck="false" ${started() ? 'disabled' : ''}>${esc(s.checklist)}</textarea></label>
      <p class="hint">De meldkamer wordt door de organisatie gespeeld en niet beoordeeld. De baanleider vinkt deze punten per ploeg af op zijn scherm; er zijn geen punten mee te verdienen.</p>
      <h3>Bonificatietabellen (rekenmodel ABWC)</h3>
      <div class="grid"><div class="c6"><label class="f">Bonificatie technisch totaal<textarea name="techTable" rows="10" spellcheck="false" style="font:13px var(--mono)">${esc(s.techTable)}</textarea></label>
        <p class="hint">Eén klasse per regel: <span class="mono">van-tot=punten</span>. Onder de eerste klasse volgt geen bonificatie; boven de laatste klasse 20% van de bovengrens (per 25 punten).</p><button type="button" class="btn sm" data-reset="techTable">Standaard herstellen</button></div>
       <div class="c6"><label class="f">Bonificatie redtijd (per slachtoffer, in minuten)<textarea name="redTable" rows="10" spellcheck="false" style="font:13px var(--mono)">${esc(s.redTable)}</textarea></label>
        <p class="hint">Bijvoorbeeld <span class="mono">1,01-2,00=118</span>. Een slachtoffer dat niet gered wordt, levert niets op.</p><button type="button" class="btn sm" data-reset="redTable">Standaard herstellen</button></div></div>
      <div style="margin-top:14px"><button class="btn pri">Opslaan</button></div></form></section>
     <section class="p" style="margin-top:14px"><h2><span>Gevaarlijke zone</span></h2><button class="btn dng" id="del">Wedstrijddag verwijderen</button><p class="hint">Verwijdert ook alle ploegen, scores en aanmeldingen. Dit kan niet ongedaan gemaakt worden.</p></section>`;
  };

  /* ----- ploegen ----- */
  const ploegen = () => `<section class="p"><h2><span>Ploegen (${cfg.teams.length}/10)</span></h2>
    <p class="hint" style="margin-top:0">De volgorde is de speelvolgorde. Meld- en starttijd als uu:mm. Tijden zijn later ook in de console aan te passen.</p>
    <table><thead><tr><th>#</th><th>Naam</th><th>Meldtijd</th><th>Starttijd</th><th></th></tr></thead><tbody>${cfg.teams.map((t, i) => `<tr>
      <td class="mono mut">${i + 1}</td><td><input data-t="${t.id}" data-f="name" value="${esc(t.name)}" aria-label="Naam"></td>
      <td><input class="tm" data-t="${t.id}" data-f="meld" value="${esc(t.meld)}" ${t.started ? 'disabled' : ''} aria-label="Meldtijd"></td>
      <td><input class="tm" data-t="${t.id}" data-f="start" value="${esc(t.start)}" ${t.started ? 'disabled' : ''} aria-label="Starttijd"></td>
      <td class="n" style="white-space:nowrap"><button class="btn sm" data-up="${t.id}" ${i === 0 || t.started || cfg.teams[i - 1].started ? 'disabled' : ''} aria-label="Eerder">↑</button> <button class="btn sm" data-down="${t.id}" ${i === cfg.teams.length - 1 || t.started || cfg.teams[i + 1].started ? 'disabled' : ''} aria-label="Later">↓</button> <button class="btn sm dng" data-del="${t.id}" ${t.started ? 'disabled' : ''} aria-label="Verwijder">✕</button></td></tr>`).join('')}</tbody></table>
    ${cfg.teams.length < 10 ? `<form id="tf" class="row" style="margin-top:12px"><input name="name" placeholder="Naam van de post" required style="max-width:260px"><input class="tm" name="meld" placeholder="meld" maxlength="5"><input class="tm" name="start" placeholder="start" maxlength="5"><button class="btn pri">+ Ploeg toevoegen</button></form>` : '<p class="hint">Het maximum van 10 ploegen is bereikt.</p>'}</section>`;

  /* ----- juryleden: selecteren uit de pool ----- */
  const jury = () => {
    const chosen = new Set(cfg.jury.map((u) => u.id));
    return `<section class="p"><h2><span>Juryleden voor deze dag</span><a class="btn sm" href="/admin/users" data-link>Pool beheren</a></h2>
      <p class="hint" style="margin-top:0">Selecteer wie van de pool meedoet aan deze wedstrijddag. Juryleden kunnen tegelijk in de console werken. Beheerders hebben altijd toegang.</p>
      ${cfg.pool.length ? cfg.pool.map((u) => `<label class="sw-row" style="cursor:pointer"><input type="checkbox" data-pick="${u.id}" ${chosen.has(u.id) ? 'checked' : ''}><span><b>${esc(u.name || '')}</b><span class="hint" style="margin-left:8px">${esc(u.email)}</span></span></label>`).join('') : '<p class="ink2">De pool is nog leeg. Voeg juryleden toe via <a href="/admin/users" data-link>Pool beheren</a>.</p>'}
      <h3>Nieuw jurylid (komt in de pool en doet mee aan deze dag)</h3><form id="jf" class="fg"><label class="f">Naam<input name="name"></label><label class="f">E-mailadres<input name="email" type="email" required></label>
       <label class="f">Wachtwoord (min. 8 tekens)<input name="password" type="text" autocomplete="off"></label><div style="align-self:end"><button class="btn pri">Toevoegen</button></div></form></section>`;
  };

  /* ----- beoordeling: welke punten worden beoordeeld ----- */
  const lock = () => (started() ? 'disabled' : '');
  const catCount = (c) => ({ on: c.items.filter((i) => i.active).length, all: c.items.length });
  const scoredCells = () => {
    // aantal te beoordelen cellen per functie (zonder controlelijsten), voor een indruk van de omvang
    const out = {};
    cfg.categories.filter((c) => c.active).forEach((c) => c.items.filter((i) => i.active && i.kind !== 'check').forEach((i) => i.roles.forEach((rid) => {
      const r = cfg.roles.find((x) => x.id === rid); if (r) out[rid] = (out[rid] || 0) + r.persons.length;
    })));
    return out;
  };
  const chips = [['Kerntaak brand', 'Kerntaak 1: Brand'], ['Kerntaak THV', 'Kerntaak 2: Technische hulpverlening'], ['Kerntaak gevaarlijke stoffen', 'Kerntaak 3: Gevaarlijke stoffen']];
  const criteria = () => {
    const cells = scoredCells();
    const totalCells = Object.values(cells).reduce((a, b) => a + b, 0);
    return `${started() ? '<div class="warn">De wedstrijd is begonnen: welke punten beoordeeld worden en de opzet van functies is vergrendeld. Omschrijvingen kun je nog wel aanpassen.</div>' : ''}
    <section class="p"><h2><span>Scenario: welke onderdelen worden beoordeeld?</span><span class="mono mut">${totalCells} te beoordelen cellen (zonder controlelijst)</span></h2>
     <p class="hint" style="margin-top:0">Kies de kerntaken die bij het scenario passen. Alles wat uitstaat verdwijnt voor alle functies, zodat je de wedstrijd kunt versimpelen.</p>
     <div class="row">${chips.map(([short, label]) => { const c = cfg.categories.find((x) => x.short === short); return c ? `<label class="sw ${c.active ? 'on' : ''}" data-chip="${c.id}" tabindex="0" role="switch" aria-checked="${c.active}"><i></i>${esc(label)}</label>` : ''; }).join('')}</div>
     <div class="row" style="margin-top:12px">${cfg.roles.map((r) => `<span class="chip">${esc(r.name)}: <b class="mono">${cells[r.id] || 0}</b></span>`).join('')}</div></section>
    <section class="p" style="margin-top:14px"><h2><span>Functies en personen</span></h2>
     <p class="hint" style="margin-top:0">Elke functie heeft één waarnemer. Per persoon geeft die waarnemer een eigen score (bijvoorbeeld aanvalsploeg 111 en 112).</p>
     ${cfg.roles.map((r) => `<div class="row" style="margin-bottom:6px"><input data-role="${r.id}" data-f="name" value="${esc(r.name)}" style="max-width:280px" aria-label="Functie"><input data-role="${r.id}" data-f="persons" value="${esc(r.persons.join(', '))}" placeholder="personen, gescheiden door komma's" style="max-width:260px" aria-label="Personen"><button class="btn sm dng" data-delrole="${r.id}" ${lock()}>✕</button></div>`).join('')}
     <button class="btn sm" id="addrole" ${lock()}>+ functie</button></section>
    <section class="p" style="margin-top:14px"><h2><span>Beoordelingspunten</span><span class="mono mut">${cfg.categories.reduce((n, c) => n + catCount(c).on, 0)} actief van ${cfg.categories.reduce((n, c) => n + c.items.length, 0)}</span></h2>
     <p class="hint" style="margin-top:0">Per categorie en per punt aan- of uitzetten. <b>Comp</b> = compensatievraag (blijft de vraag leeg, dan krijgt de ploeg compensatiepunten). <b>Controle</b> = ja/nee-vraag zonder punten.</p>
     ${cfg.categories.map((c) => {
       const n = catCount(c);
       return `<details class="catbox" data-cat-open="${c.id}" ${open.has(c.id) ? 'open' : ''} style="margin-bottom:8px"><summary style="cursor:pointer;display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--line2)">
        <input type="checkbox" data-cat-active="${c.id}" ${c.active ? 'checked' : ''} ${lock()} aria-label="${esc(c.name)} meetellen" onclick="event.stopPropagation()"><b>${esc(c.name)}</b><span class="hint">${n.on}/${n.all} actief</span></summary>
        <div style="margin:6px 0 10px 28px"><div class="row" style="margin-bottom:8px"><input data-cat="${c.id}" data-f="name" value="${esc(c.name)}" style="flex:2;min-width:200px" aria-label="Categorie"><input data-cat="${c.id}" data-f="short" value="${esc(c.short || '')}" placeholder="korte naam" style="flex:1;min-width:120px" aria-label="Korte naam"><button class="btn sm dng" data-delcat="${c.id}" ${lock()}>Categorie verwijderen</button></div>
        <div class="scroll"><table class="matrix"><thead><tr><th></th><th>Beoordelingspunt</th>${cfg.roles.map((r) => `<th class="c" title="${esc(r.name)}">${esc(r.name.slice(0, 4))}</th>`).join('')}<th class="c">Comp</th><th class="c">Controle</th><th></th></tr></thead><tbody>
        ${c.items.map((i) => `<tr><td><input type="checkbox" data-crit-active="${i.id}" ${i.active ? 'checked' : ''} ${lock()} aria-label="Meetellen"></td><td><input data-crit="${i.id}" value="${esc(i.name)}" aria-label="Omschrijving"></td>
          ${cfg.roles.map((r) => `<td class="c"><input type="checkbox" data-cr="${i.id}:${r.id}" ${i.roles.includes(r.id) ? 'checked' : ''} ${lock()} aria-label="${esc(i.name.slice(0, 40))} voor ${esc(r.name)}"></td>`).join('')}
          <td class="c"><input type="checkbox" data-crit-comp="${i.id}" ${i.comp ? 'checked' : ''} ${lock()} aria-label="Compensatievraag"></td><td class="c"><input type="checkbox" data-crit-check="${i.id}" ${i.kind === 'check' ? 'checked' : ''} ${lock()} aria-label="Controlevraag"></td>
          <td><button class="btn sm dng" data-delcrit="${i.id}" ${lock()}>✕</button></td></tr>`).join('')}
        </tbody></table></div><button class="btn sm" data-addcrit="${c.id}" ${lock()} style="margin-top:8px">+ beoordelingspunt</button></div></details>`;
     }).join('')}
     <div style="margin-top:12px"><button class="btn sm" id="addcat" ${lock()}>+ categorie</button></div></section>`;
  };

  /* ----- toegang ----- */
  const toegang = () => `<div class="grid"><section class="p c6"><h2><span>Waarnemers aanmelden</span></h2>
     <p class="ink2" style="margin-top:0">Waarnemers, de coördinator (aanwezigheid op de basislocatie) en de baanleider (inzet bedienen) gaan op hun telefoon naar <b>${esc(location.host)}/join</b> en vullen de code in, of scannen de QR-code. Daarna koppelt de jury ze aan een functie.</p>
     <div class="code" id="jc">${esc(cfg.day.join_code)}</div>
     <div style="margin:14px 0"><span class="qr"><img src="/api/days/${dayId}/qr.svg?v=${esc(cfg.day.join_code)}" alt="QR-code om aan te melden"></span></div>
     <div class="row"><button class="btn sm" id="cpj">Link kopiëren</button><button class="btn sm" id="prn">Afdrukken</button><button class="btn sm dng" id="rgn">Nieuwe code</button></div>
     <p class="hint">${esc(cfg.joinUrl)}</p></section>
    <section class="p c6"><h2><span>Groot scherm</span></h2><p class="ink2" style="margin-top:0">Open deze link op het scherm in de zaal. Er is geen login nodig; wie de link kent kan meekijken. Scores zijn alleen zichtbaar als de jury dat toestaat.</p>
     <div class="note mono" style="word-break:break-all">${esc(cfg.displayUrl)}</div>
     <div class="row"><a class="btn sm pri" href="${esc(cfg.displayUrl)}" target="_blank" rel="noopener">Openen</a><button class="btn sm" id="cpd">Link kopiëren</button><button class="btn sm dng" id="rgd">Nieuwe link</button></div></section></div>`;

  /* ----- koppelingen per tab ----- */
  const patchThen = (url, body) => act(async () => { await api('PATCH', url, body); await reload(); });
  const wire = {
    algemeen() {
      $$('[data-reset]', root).forEach((b) => (b.onclick = () => { $(`[name="${b.dataset.reset}"]`, root).value = cfg.defaults[b.dataset.reset]; }));
      $('#gf', root).onsubmit = act(async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        await api('PATCH', `/days/${dayId}`, { title: f.title, date: f.date, place: f.place, trophy: f.trophy,
          settings: { maxSpeelMin: f.maxSpeelMin, wrapMin: f.wrapMin, compPoints: f.compPoints, victims: f.victims, techTable: f.techTable, redTable: f.redTable, checklist: f.checklist } });
        toast('Opgeslagen', 'ok'); await reload();
      });
      $('#del', root).onclick = act(async () => {
        const v = await ask({ title: 'Wedstrijddag verwijderen', text: `Typ <b>${esc(cfg.day.title)}</b> om te bevestigen.`, ok: 'Definitief verwijderen', danger: true, fields: [{ name: 'naam', label: 'Naam van de wedstrijddag', required: true }] });
        if (!v) return;
        if (v.naam !== cfg.day.title) return toast('De naam komt niet overeen', 'bad');
        await api('DELETE', `/days/${dayId}`); go('/days');
      });
    },
    ploegen() {
      $$('[data-t]', root).forEach((i) => (i.onchange = act(async () => {
        try { await api('PATCH', `/teams/${i.dataset.t}`, { [i.dataset.f]: i.value }); toast('Opgeslagen', 'ok'); } catch (e) { fail(e); } await reload();
      })));
      const swap = (id, d) => act(async () => {
        const i = cfg.teams.findIndex((t) => t.id === +id), j = i + d;
        await api('POST', `/days/${dayId}/swap`, { a: cfg.teams[i].id, b: cfg.teams[j].id }); await reload();
      });
      $$('[data-up]', root).forEach((b) => (b.onclick = swap(b.dataset.up, -1)));
      $$('[data-down]', root).forEach((b) => (b.onclick = swap(b.dataset.down, 1)));
      $$('[data-del]', root).forEach((b) => (b.onclick = act(async () => {
        if (!(await confirmBox('Ploeg verwijderen', 'Weet je het zeker?', 'Verwijderen', true))) return;
        await api('DELETE', `/teams/${b.dataset.del}`); await reload();
      })));
      const tf = $('#tf', root);
      if (tf) tf.onsubmit = act(async (e) => { e.preventDefault(); await api('POST', `/days/${dayId}/teams`, Object.fromEntries(new FormData(tf))); await reload(); });
    },
    jury() {
      $$('[data-pick]', root).forEach((i) => (i.onchange = act(async () => {
        if (i.checked) await api('POST', `/days/${dayId}/jury`, { user_id: +i.dataset.pick });
        else await api('DELETE', `/days/${dayId}/jury/${i.dataset.pick}`);
        await reload();
      })));
      $('#jf', root).onsubmit = act(async (e) => { e.preventDefault(); await api('POST', `/days/${dayId}/jury`, Object.fromEntries(new FormData(e.target))); toast('Jurylid opgeslagen', 'ok'); await reload(); });
    },
    criteria() {
      const keepOpen = () => sessionStorage.setItem('vt_setup_open', JSON.stringify([...open]));
      $$('[data-cat-open]', root).forEach((d) => d.addEventListener('toggle', () => { d.open ? open.add(+d.dataset.catOpen) : open.delete(+d.dataset.catOpen); keepOpen(); }));
      const toggleChip = act(async (el) => { await api('PATCH', `/categories/${el.dataset.chip}`, { active: !el.classList.contains('on') }); await reload(); });
      $$('[data-chip]', root).forEach((el) => { el.onclick = () => toggleChip(el); el.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleChip(el); } }; });
      $$('[data-role]', root).forEach((i) => (i.onchange = act(async () => { await api('PATCH', `/roles/${i.dataset.role}`, { [i.dataset.f]: i.value }); await reload(); })));
      $$('[data-cat]', root).forEach((i) => (i.onchange = act(async () => { await api('PATCH', `/categories/${i.dataset.cat}`, { [i.dataset.f]: i.value }); await reload(); })));
      $$('[data-cat-active]', root).forEach((i) => (i.onchange = patchThen(`/categories/${i.dataset.catActive}`, { active: i.checked }).bind(null)));
      $$('[data-crit]', root).forEach((i) => (i.onchange = act(async () => { await api('PATCH', `/criteria/${i.dataset.crit}`, { name: i.value }); await reload(); })));
      $$('[data-crit-active]', root).forEach((i) => (i.onchange = act(async () => { await api('PATCH', `/criteria/${i.dataset.critActive}`, { active: i.checked }); await reload(); })));
      $$('[data-crit-comp]', root).forEach((i) => (i.onchange = act(async () => { await api('PATCH', `/criteria/${i.dataset.critComp}`, { comp: i.checked }); await reload(); })));
      $$('[data-crit-check]', root).forEach((i) => (i.onchange = act(async () => { await api('PATCH', `/criteria/${i.dataset.critCheck}`, { kind: i.checked ? 'check' : 'score' }); await reload(); })));
      $$('[data-cr]', root).forEach((i) => (i.onchange = act(async () => {
        const [cid] = i.dataset.cr.split(':');
        const roles = $$(`[data-cr^="${cid}:"]`, root).filter((x) => x.checked).map((x) => +x.dataset.cr.split(':')[1]);
        await api('PATCH', `/criteria/${cid}`, { roles }); await reload();
      })));
      const del = (path, what) => act(async (id) => {
        if (!(await confirmBox(`${what} verwijderen`, 'Weet je het zeker?', 'Verwijderen', true))) return;
        await api('DELETE', `${path}/${id}`); await reload();
      });
      $$('[data-delrole]', root).forEach((b) => (b.onclick = () => del('/roles', 'Functie')(b.dataset.delrole)));
      $$('[data-delcat]', root).forEach((b) => (b.onclick = () => del('/categories', 'Categorie')(b.dataset.delcat)));
      $$('[data-delcrit]', root).forEach((b) => (b.onclick = () => del('/criteria', 'Beoordelingspunt')(b.dataset.delcrit)));
      $$('[data-addcrit]', root).forEach((b) => (b.onclick = act(async () => {
        const v = await ask({ title: 'Nieuw beoordelingspunt', fields: [{ name: 'name', label: 'Omschrijving', type: 'textarea', required: true }] });
        if (!v) return;
        open.add(+b.dataset.addcrit); keepOpen();
        await api('POST', `/categories/${b.dataset.addcrit}/criteria`, { name: v.name, roles: [] }); await reload();
      })));
      $('#addrole', root).onclick = act(async () => {
        const v = await ask({ title: 'Nieuwe functie', fields: [{ name: 'name', label: 'Naam', required: true }, { name: 'persons', label: "Personen (gescheiden door komma's, bijvoorbeeld 111, 112)" }] });
        if (!v) return; await api('POST', `/days/${dayId}/roles`, { name: v.name, persons: v.persons }); await reload();
      });
      $('#addcat', root).onclick = act(async () => {
        const v = await ask({ title: 'Nieuwe categorie', fields: [{ name: 'name', label: 'Naam', required: true }, { name: 'short', label: 'Korte naam (voor grafieken)' }] });
        if (!v) return; await api('POST', `/days/${dayId}/categories`, v); await reload();
      });
    },
    toegang() {
      const copy = (txt) => navigator.clipboard.writeText(txt).then(() => toast('Gekopieerd', 'ok'), () => toast(txt));
      $('#cpj', root).onclick = () => copy(cfg.joinUrl);
      $('#cpd', root).onclick = () => copy(cfg.displayUrl);
      $('#prn', root).onclick = () => window.print();
      $('#rgn', root).onclick = act(async () => {
        if (!(await confirmBox('Nieuwe dagcode', 'De oude code en QR-code werken daarna niet meer. Al aangemelde waarnemers blijven aangemeld.', 'Nieuwe code'))) return;
        await api('POST', `/days/${dayId}/regen`, {}); await reload();
      });
      $('#rgd', root).onclick = act(async () => {
        if (!(await confirmBox('Nieuwe schermlink', 'De oude link naar het groot scherm werkt daarna niet meer.', 'Nieuwe link'))) return;
        await api('POST', `/days/${dayId}/regen`, { which: 'display' }); await reload();
      });
    },
  };
  draw();
}
