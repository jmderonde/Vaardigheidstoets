import { api, clockOf, esc, f1, fmtMs, fmtN } from '../lib.js';
import { requireLogin } from '../router.js';

const dec = (ms) => (ms == null ? '–' : (Math.round(ms / 60000 * 100) / 100).toFixed(2).replace('.', ','));

/* Verzamelstaat per ploeg (zoals de ABWC-verzamelstaat), bedoeld om af te drukken of als PDF op te slaan. */
export async function reportView(root, [dayId, teamId]) {
  const me = await requireLogin();
  if (!me) return;
  let d;
  try { d = await api('GET', `/teams/${teamId}/sheet`); } catch (e) { root.innerHTML = `<div class="p" style="max-width:520px;margin:60px auto"><p>${esc(e.message)}</p></div>`; return; }
  const { team: t, roles, categories: cats, verz: V } = d;
  const lv = (v) => d.levels.find((l) => l.points === v);
  const pts = { K: -15, O: 3, V: 6, G: 10 };
  const cnt = (k) => V.columns.map((c) => `<td style="text-align:center">${c[k]} × ${pts[k]} = ${c[k] * pts[k]}</td>`).join('');
  const tot = (k) => V.columns.reduce((n, c) => n + c[k] * pts[k], 0);

  // toelichtingen bij KO, O, G en opmerkingen
  const notes = [];
  cats.forEach((c) => c.items.filter((i) => i.active).forEach((i) => i.roles.forEach((rid) => {
    const role = roles.find((r) => r.id === rid);
    if (!role) return;
    for (let p = 0; p < (i.kind === 'check' ? 1 : role.persons.length); p++) {
      const e = d.cells[`${i.id}|${rid}|${p}`];
      if (e && e.value != null && e.note && i.kind !== 'check') notes.push({ role: role.name, who: role.persons.length > 1 ? role.persons[p] : '', crit: i.name, level: (lv(e.value) || { short: e.value }).short, note: e.note });
    }
  })));

  const bars = cats.map((c) => {
    const mine = d.catAvg[c.id], all = d.allAvg[c.id];
    if (mine == null) return '';
    const pc = (v) => Math.max(0, Math.min(100, v / 10 * 100));
    return `<tr><td style="width:34%">${esc(c.short || c.name)}</td><td><div class="barx"><i style="width:${pc(mine)}%"></i>${all != null ? `<u style="left:${pc(all)}%"></u>` : ''}</div></td><td style="width:120px;text-align:right">${f1(mine)}${all != null ? ` <span style="color:#777">(gem. ${f1(all)})</span>` : ''}</td></tr>`;
  }).join('');

  root.innerHTML = `<div class="noprint row" style="max-width:900px;margin:0 auto 12px"><a class="btn sm" href="/day/${dayId}/scoreblad" data-link>← Console</a><button class="btn pri sm" onclick="window.print()">Afdrukken / opslaan als PDF</button></div>
   <div class="report">
    <div style="color:#0e7490;font-weight:700;letter-spacing:.1em;text-transform:uppercase;font-size:12px">Verzamelstaat · ${esc(d.day.title)} · ${esc(d.day.date || '')} ${esc(d.day.place || '')}</div>
    <h1>${esc(t.name)}</h1>
    <div class="big3"><div><span>Plek</span><b>${t.rank ? t.rank + ' van ' + d.ranked : '–'}</b></div><div><span>Totaal aantal punten</span><b>${fmtN(t.total)}</b></div><div><span>Technisch totaal</span><b>${fmtN(t.crit)}</b></div><div><span>Werktijd</span><b>${fmtMs(t.speelMs)}</b></div></div>

    <h2>Verzamelstaat</h2>
    <table><thead><tr><th></th>${V.columns.map((c) => `<th style="text-align:center">${esc(c.label)}</th>`).join('')}<th style="text-align:right">Totaal</th></tr></thead><tbody>
     <tr><td>Onvoldoende</td>${cnt('O')}<td style="text-align:right">${tot('O')}</td></tr>
     <tr><td>Voldoende [NORM]</td>${cnt('V')}<td style="text-align:right">${tot('V')}</td></tr>
     <tr><td>Goed</td>${cnt('G')}<td style="text-align:right">${tot('G')}</td></tr>
     <tr><td>Kardinale onvoldoende</td>${cnt('K')}<td style="text-align:right">${tot('K')}</td></tr>
     <tr style="font-weight:700"><td>Eindtotaal</td>${V.columns.map((c) => `<td style="text-align:center">${c.sum}</td>`).join('')}<td style="text-align:right">${V.tech}</td></tr></tbody></table>

    <h2>Overzicht redtijden en bonificaties</h2>
    <table><tbody>
     <tr><td>Technisch totaal</td><td style="text-align:right">${fmtN(V.tech)} punten</td></tr>
     <tr><td>Bonificatie technisch totaal</td><td style="text-align:right">+ ${fmtN(V.techBonus)}</td></tr>
     <tr><td>Compensatie niet opgeruimd materiaal (${V.compN} × ${V.compPoints}${V.code ? `; incidentcode ${V.code}: geen compensatie` : ''})</td><td style="text-align:right">+ ${fmtN(V.comp)}</td></tr>
     ${Array.from({ length: V.victims }, (_, i) => `<tr><td>${i + 1}e slachtoffer: ${V.redTimes[i] != null ? dec(V.redTimes[i]) + ' minuten' : 'niet gered'}</td><td style="text-align:right">${V.redTimes[i] != null ? '+ ' + fmtN(V.redBonuses[i] ?? 0) : '0'} punten</td></tr>`).join('')}
     <tr><td>Bonificatie redtijd(en)</td><td style="text-align:right">+ ${fmtN(V.red)} punten</td></tr>
     <tr><td>Werktijd</td><td style="text-align:right">${dec(V.speelMs)} minuten</td></tr>
     <tr style="font-weight:700"><td>Totaal aantal punten</td><td style="text-align:right">${fmtN(V.total)}</td></tr></tbody></table>
    <p style="margin-top:12px;font-weight:700">${V.code === 0 ? '**** Het incident meester ****' : `**** Incident niet meester (code ${V.code}) ****`}${t.rescued_n < t.victims ? '<br>**** NIET alle slachtoffers gered ****' : ''}</p>

    ${d.checklist && d.checklist.length ? `<h2>Checklist meldkamer (geen punten)</h2><table><tbody>${d.checklist.map((c) => `<tr><td>${c.done ? '✓ wel gedaan' : '✗ niet gedaan'}</td><td${c.done ? '' : ' style="text-decoration:line-through"'}>${esc(c.text)}</td></tr>`).join('')}</tbody></table>` : ''}
    <h2>Gemiddelde score per onderdeel</h2><p style="color:#555;font-size:12px;margin:0 0 6px">Balk = deze ploeg (gemiddelde punten, V = 6, G = 10), oranje streep = gemiddelde van alle ploegen.</p><table>${bars}</table>

    ${notes.length ? `<h2>Toelichting op KO, O en G en opmerkingen</h2><table><thead><tr><th style="text-align:left">Functie</th><th style="text-align:left">Beoordelingspunt</th><th>Score</th><th style="text-align:left">Toelichting</th></tr></thead><tbody>${notes.map((n) => `<tr><td>${esc(n.role)}${n.who ? ' ' + esc(n.who) : ''}</td><td>${esc(n.crit)}</td><td style="text-align:center"><b>${esc(n.level)}</b></td><td>${esc(n.note)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${d.corrections.length ? `<h2>Correcties door de jury</h2><table>${d.corrections.map((k) => `<tr><td>${clockOf(k.at)}</td><td>${esc(k.role || '')} · ${esc((k.criterion || '').slice(0, 70))}</td><td>${k.old_value ?? '–'} → ${k.new_value}</td><td>${esc(k.reason)}</td></tr>`).join('')}</table>` : ''}
    <p style="color:#777;font-size:11px;margin-top:24px">Score −15 (KO) = kardinaal onvoldoende (onveilig of fout, negeert opdrachten en doelstellingen). Score 3 (O) = onvoldoende (onder de norm, maar wel veilig). Score 6 (V) = voldoende, de norm. Score 10 (G) = goed (bovenmatig). Toelichting is verplicht bij KO, O en G.</p>
   </div>`;
}
