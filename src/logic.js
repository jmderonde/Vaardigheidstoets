import { all, get, run } from './db.js';
import { code, rid } from './util.js';

/* ---------- ABWC-scoremodel ---------- */
// Per beoordelingspunt: KO (kardinaal onvoldoende), O (onvoldoende), V (voldoende = norm), G (goed).
export const LEVELS = [
  { code: 'K', short: 'KO', points: -15, label: 'Kardinaal onvoldoende', text: 'Werkzaamheden en samenwerking onveilig of fout. Negeert opdrachten en doelstellingen. Brengt de veiligheid in gevaar; gevaren worden niet herkend.' },
  { code: 'O', short: 'O', points: 3, label: 'Onvoldoende', text: 'Onder de norm: fouten en slordigheden, maar wel veilig gewerkt.' },
  { code: 'V', short: 'V', points: 6, label: 'Voldoende (norm)', text: 'De norm: wat je van een beginnend beroepsbeoefenaar mag verwachten.' },
  { code: 'G', short: 'G', points: 10, label: 'Goed', text: 'Bovenmatig: ruim boven de norm.' },
];
export const VALID_POINTS = LEVELS.map((l) => l.points);
export const NOTE_POINTS = [-15, 3, 10]; // toelichting verplicht bij KO, O en G
export const CHECK_VALUES = [1, 2]; // controlevragen: 1 = ja / gedaan, 2 = nee / niet gedaan
export const validValue = (crit, v) => (crit.kind === 'check' ? CHECK_VALUES.includes(v) : VALID_POINTS.includes(v));

/* ---------- bonificatietabellen (rekenmodel ABWC) ---------- */
export function defaultTechTable() {
  const rows = [];
  let from = 500;
  for (let to = 525; to <= 1550; to += 25) {
    if (to === 625) to = 675; // 601 t/m 675 is één klasse
    rows.push(`${from}-${to}=${Math.round(to * 0.2)}`);
    from = to + 1;
  }
  return rows.join('\n');
}
export function defaultRedTable() {
  const fm = (n) => n.toFixed(2).replace('.', ',');
  const rows = [];
  for (let i = 1; i <= 60; i++) rows.push(`${fm(i === 1 ? 0 : i - 1 + 0.01)}-${fm(i)}=${122 - 2 * i}`);
  return rows.join('\n');
}
export function parseTable(text) {
  const rows = [];
  for (const [i, raw] of String(text || '').split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([\d.,]+)\s*(?:-|–|t\/m)\s*([\d.,]+)\s*=\s*(-?\d+(?:[.,]\d+)?)$/.exec(line);
    if (!m) throw new Error(`Regel ${i + 1} ("${line}") is geen geldige klasse. Gebruik bijvoorbeeld 500-525=105.`);
    const n = (s) => Number(String(s).replace(',', '.'));
    const row = { from: n(m[1]), to: n(m[2]), pts: n(m[3]) };
    if (row.to < row.from) throw new Error(`Regel ${i + 1}: de bovengrens is lager dan de ondergrens.`);
    rows.push(row);
  }
  rows.sort((a, b) => a.from - b.from);
  return rows;
}
export function techBonus(total, rows) {
  if (!rows.length || total < rows[0].from) return 0;
  for (const r of rows) if (total >= r.from && total <= r.to) return r.pts;
  // boven de tabel: 20% van de bovengrens van de klasse van 25 punten
  return Math.round(0.2 * Math.ceil(total / 25) * 25);
}
export function redBonus(ms, rows) {
  if (ms == null) return 0;
  const min = Math.round(ms / 60000 * 100) / 100;
  for (const r of rows) if (min >= r.from - 1e-9 && min <= r.to + 1e-9) return r.pts;
  return 0;
}

export const DEFAULT_SETTINGS = {
  maxSpeelMin: 30, // maximale werktijd (voor de klok en de planning)
  wrapMin: 5, lateSyncMin: 30,
  victims: 1, // aantal slachtoffers; redtijd en bonus per slachtoffer
  compPoints: 3, // punten per compensatievraag die niet beoordeeld is (niet opgeruimd materiaal)
};
export const parseSettings = (day) => {
  let s = {};
  try { s = JSON.parse(day.settings || '{}'); } catch { /* standaard */ }
  const out = { ...DEFAULT_SETTINGS, ...s };
  out.techTable = s.techTable || defaultTechTable();
  out.redTable = s.redTable || defaultRedTable();
  return out;
};

/* ---------- sjabloon: ABWC waarnemingslijst klasse 112 ---------- */
// Rollen: 0 Bevelvoerder, 1 Aanvalsploeg, 2 Waterploeg, 3 Chauffeur-voertuigbedienaar, 4 Meldkamer
const B = [0], A = [1], W = [2], C = [3], AW = [1, 2], AWC = [1, 2, 3];
export const TEMPLATE = {
  roles: [
    { name: 'Bevelvoerder', persons: ['Bev'] },
    { name: 'Aanvalsploeg', persons: ['111', '112'] },
    { name: 'Waterploeg', persons: ['113', '114'] },
    { name: 'Chauffeur-voertuigbedienaar', persons: ['119'] },
    { name: 'Meldkamer', persons: [''] },
  ],
  // [naam, korte naam, actief, [[omschrijving, rollen, opties]]]
  cats: [
    ['Voorbereiden op de inzet', 'Voorbereiden', 1, [
      ['Verzamelt relevante informatie, raadpleegt informatiebronnen en selecteert realistische scenario\'s na analyse van de eerste informatie aan de hand van het kenmerkenschema.', B],
      ['Maakt een reële inschatting van de escalatiemogelijkheid/heden, besluit zo nodig tot opschaling en inschakelen van kennis en middelen en motiveert dit.', B],
      ['Deelt risico\'s scenario, de daarbij behorende beheersmaatregelen en de voorlopige aanpak (inclusief het kwadrant waarin wordt ingezet) met de ploeg.', B],
      ['Zorgt ervoor dat persoonlijke beschermingsmiddelen inzet gereed zijn.', AW],
      ['Zorgt ervoor dat de hulpmiddelen inzet gereed zijn (denk aan portofoon, warmtebeeldcamera, handlamp en meters e.d.).', AW],
      ['Controleert en corrigeert indien nodig ploegleden op persoonlijke beschermingsmiddelen en hulpmiddelen.', AW],
      ['Rijdt op veilige, effectieve en efficiënte wijze naar de plaats incident.', C],
      ['Heeft oog voor de veiligheid van ploegleden (bv. gordels dragen, ademlucht omhangen).', C]]],
    ['Verkenning', 'Verkenning', 1, [
      ['Bepaalt een veilige opstelplaats, rekening houdend met incident / omgeving / aanrijdende eenheden.', B],
      ['Verstrekt een passende verkenningsopdracht.', B],
      ['Verzamelt actuele feiten en aanvullende informatie en is actief op zoek naar "wat is er anders dan ik had verwacht?".', B],
      ['Besluit tot een inzettactiek verwoord in een definitief inzetplan (inclusief keuze kwadrant), passend bij de inzetdoelen waarin juiste prioriteiten worden gesteld en risico\'s zo veel als mogelijk worden beperkt.', B],
      ['Benoemt de relevante prioriteiten en gevaren, maakt een reële inschatting van de omvang en de escalatiemogelijkheid/heden en deelt deze met de ploeg.', B],
      ['Verzamelt informatie door het uitvoeren van een verkenning.', AW],
      ['Koppelt de gevonden informatie helder en eenduidig terug volgens het CAN-rapport (waargenomen Condities, Acties die je doet en of je nog wat Nodig hebt).', AW],
      ['Maakt bij de verkenning op de juiste manier gebruik van hulpmiddelen die passen bij de situatie.', AW],
      ['Maakt bij de verkenning op de juiste manier gebruik van persoonlijke beschermingsmiddelen.', AW],
      ['Toepassen incidentmanagement passend bij de locatie.', C],
      ['Kiest in overeenstemming met de bevelvoerder een passende opstelplaats voor het voertuig.', C],
      ['Creëert een veilige werkomgeving passend bij de locatie.', C],
      ['Borgt de persoonlijke veiligheid voor zichzelf door het toepassen van de PBM\'s.', C]]],
    ['Inzet: besluit', 'Inzet besluit', 1, [
      ['Zorgt voor een overzichtelijke en efficiënte indeling van het werkgebied.', B],
      ['Vertaalt de gekozen tactiek in concrete opdrachten voor manschappen en eventuele ondersteunende eenheden.', B],
      ['Maakt efficiënt gebruik van beschikbare kennis, kunde, voertuigen en materialen.', B],
      ['Borgt de persoonlijke veiligheid van zichzelf en zijn ploeg door te reageren op signalen en waarneming en gebruik te maken van (meet)apparatuur en juiste PBM\'s.', B],
      ['Houdt rekening met de ontwikkelingen van het incident en het mogelijk ontstaan van schade in de omgeving (effectgebied).', B],
      ['Neemt besluiten die in relatie staan tot de dynamiek (tijd-tempo) van het incident.', B],
      ['Draagt zorg voor het toepassen van de antiventilatie tijdens inzet wanneer dat nodig is (alleen bij brand).', B]]],
    ['Inzet: communicatie', 'Inzet communicatie', 1, [
      ['Geeft duidelijke en uitvoerbare opdrachten aan de manschappen.', B],
      ['Geeft op het juiste moment duidelijke nadere berichten en een SITRAP aan de meldkamer.', B],
      ['Werkt samen met b.v. 2e bevelvoerder, OvD, AGS, andere hulpdiensten en betrokken partijen en weet wie waarvoor verantwoordelijk is (situatie, wat gedaan, wat nog loopt en wat te doen).', B],
      ['Deelt nieuwe essentiële informatie direct met zijn ploeg en andere belanghebbenden.', B]]],
    ['Inzet: monitoring', 'Monitoring', 1, [
      ['Controleert of opdrachten door manschappen worden uitgevoerd en stelt zo nodig bij.', B],
      ['Controleert of inzetdoel wordt bereikt en stelt zo nodig bij, passend bij de dynamiek van het incident.', B],
      ['Overziet consequenties van zijn inzet en stelt prioriteiten/handelswijze bij als de situatie daarom vraagt (b.v. bij een eventuele escalatie).', B],
      ['Monitort het veilig optreden tijdens de inzet, heeft aandacht voor risico\'s voor personeel, gewonden en omgeving.', B]]],
    ['Kerntaak 1: Inzet brand', 'Kerntaak brand', 1, [
      ['Legt de straal af en test straalpijp op druk en kegelhoek.', AW],
      ['Verricht na het vinden van het slachtoffer handelingen die passen bij de situatie en verwondingen van het slachtoffer.', AW],
      ['Verricht na het vinden van gevaarlijke materialen handelingen die passen bij de situatie.', AW],
      ['Kiest de materialen bij de door de bevelvoerder gegeven blusopdracht.', AW],
      ['Voert de brandbestrijdingstechniek uit passend bij het gekozen kwadrant/inzetdoel.', AW],
      ['Maakt bij de inzet op de juiste manier gebruik van hulpmiddelen die passen bij de situatie.', AW],
      ['Maakt bij de inzet op de juiste manier gebruik van persoonlijke beschermingsmiddelen.', AW],
      ['Past snelheid van werken aan op het gekozen inzetdoel.', AW],
      ['Bouwt de waterwinning (eventueel met hulp van manschappen) op een juiste wijze op.', C],
      ['Controleert of de waterwinning correct opgebouwd is en corrigeert indien nodig.', C],
      ['Hanteert de juiste druk bij het vullen van de slangen en beperkt de reactiekracht voor de straalpijpvoerder.', C],
      ['Bedient de afsluiters op een rustige wijze of voert het toerental op om waterslag te voorkomen bij afname van water.', C],
      ['Houdt de pomp operationeel tijdens de inzet.', C],
      ['Denkt actief mee in het incident en deelt relevante waarnemingen met zijn ploeg.', C],
      ['Zorgt voor het beheer en de uitgifte van materialen op het voertuig.', C],
      ['Houdt zich aan de gedragsregels van arbeidshygiëne.', C]]],
    ['Kerntaak 2: Inzet technische hulpverlening', 'Kerntaak THV', 0, [
      ['Maakt het benodigde materiaal gereed voor de inzet.', AWC],
      ['Anticipeert op gesignaleerde gevaren zodat veilig gewerkt kan worden.', AW],
      ['Stabiliseert het object op een correcte wijze.', AW],
      ['Kiest hulpverleningsmateriaal passend bij de opdracht.', AW],
      ['Zet het hulpverleningsmateriaal op een correcte wijze in.', AW],
      ['Verricht na het vinden van het slachtoffer handelingen die passen bij de situatie en verwondingen van het slachtoffer.', AW],
      ['Denkt actief mee in het incident en deelt relevante waarnemingen met zijn ploeg.', C],
      ['Zorgt voor het beheer en de uitgifte van materialen op het voertuig.', C],
      ['Houdt zich aan de gedragsregels van arbeidshygiëne.', C]]],
    ['Kerntaak 3: Inzet gevaarlijke stoffen', 'Kerntaak gevaarlijke stoffen', 0, [
      ['Maakt het benodigde materiaal gereed voor de inzet.', AWC],
      ['Richt het werkgebied in (hot-, warm- en coldzone).', AW],
      ['Anticipeert op gesignaleerde gevaren zodat veilig gewerkt kan worden.', AW],
      ['Neemt beperkende maatregelen m.b.t. gevaar/verspreiding.', AW],
      ['Vermijdt het contact met de stof zoveel als mogelijk.', AW],
      ['Kan de meetapparatuur toepassen en waardes op de juiste wijze interpreteren.', AW],
      ['Verzamelt gegevens om de stof(fen) te identificeren.', AW],
      ['Verricht na het vinden van het slachtoffer handelingen die passen bij de situatie en verwondingen van het slachtoffer.', AW],
      ['Voert, indien nodig, op de juiste wijze een (nood)ontsmetting uit.', AW],
      ['Ondersteunt bij de inrichting van het werkveld.', C],
      ['Denkt actief mee in het incident en deelt relevante waarnemingen met zijn ploeg.', C],
      ['Zorgt voor het beheer en de uitgifte van materialen op het voertuig.', C],
      ['Houdt zich aan de gedragsregels van arbeidshygiëne.', C]]],
    ['Afbouw en nazorg', 'Afbouw', 1, [
      ['Zorgt voor afronding van de inzet (bijvoorbeeld nacontrole, CO-meting, ventileren e.d.).', B, { comp: 1 }],
      ['Ziet er op toe dat de uitgangspunten en arbeidshygiëne worden toegepast.', B, { comp: 1 }],
      ['Draagt relevante aspecten van zijn inzetvak over aan b.v. OvD en/of andere betrokken partijen.', B, { comp: 1 }],
      ['Houdt zich aan de gedragsregels van arbeidshygiëne.', AW, { comp: 1 }],
      ['Ruimt de gebruikte hulpmiddelen en materialen zorgvuldig op.', AW, { comp: 1 }],
      ['Ruimt de gebruikte persoonlijke beschermingsmiddelen zorgvuldig op.', AW, { comp: 1 }],
      ['Schakelt de pomp in de juiste volgorde uit na het commando inpakken (alleen bij brand).', C],
      ['Maakt de toevoerslangen drukloos of belucht de zuigslang voordat de slangen worden ontkoppeld (alleen bij brand).', C],
      ['Neemt uitgegeven materialen in en zorgt ervoor dat het voertuig compleet is.', C, { comp: 1 }]]],
    ['Communiceren', 'Communiceren', 1, [
      ['Koppelt relevante informatie kort en duidelijk terug aan de bevelvoerder.', AWC],
      ['Deelt essentiële informatie kort en duidelijk met ploegleden.', AWC],
      ['Geeft aan of een opdracht begrepen wordt en handelt daar ook naar.', AWC]]],
    ['Samenwerken', 'Samenwerken', 1, [
      ['Stemt techniek en uitvoering onderling af met ploegleden.', AWC],
      ['Voert samen met ploegleden de opdracht uit.', AWC],
      ['Werkt samen met overige hulpverleners.', AWC],
      ['Heeft een proactieve werkhouding en ondersteunt waar nodig.', C]]],
    ['Human factors', 'Human factors', 1, [
      ['Blijft effectief functioneren bij tijdsdruk, tegenslag, agressie of teleurstelling in relatie tot eigen ploeg.', B],
      ['Blijft effectief functioneren bij tijdsdruk, tegenslagen, agressie of teleurstellingen en samenwerking met multi-partners en andere betrokkenen.', B]]],
    ['Specifieke aandachtspunten scenario', 'Aandachtspunten', 1, [
      ['Specifieke aandachtspunten m.b.t. het scenario', [0, 1, 2, 3]]]],
    ['Waarneming meldkamer (controlelijst, geen punten)', 'Meldkamer', 0, [
      ['Uitgerukt naar:', [4], { kind: 'check' }],
      ['Informatie gevraagd over soort/aard incident en mogelijke (aantal) slachtoffer(s).', [4], { kind: 'check' }],
      ['Politie', [4], { kind: 'check' }],
      ['Ter plaatse gemeld.', [4], { kind: 'check' }],
      ['Ambulance / dokter / E.H.B.O. gevraagd.', [4], { kind: 'check' }],
      ['Klein / middel / groot / zeer groot incident', [4], { kind: 'check' }],
      ['Gevraagd: deskundige voor o.a. nutsbedrijven.', [4], { kind: 'check' }],
      ['Bedrijfsdeskundige / BHV', [4], { kind: 'check' }],
      ['Situatierapport > meldkamer', [4], { kind: 'check' }],
      ['Incident meester.', [4], { kind: 'check' }],
      ['Salvage.', [4], { kind: 'check' }],
      ['Keren terug naar post / kazerne.', [4], { kind: 'check' }]]],
  ],
};

export async function createDay({ title, date, place, trophy, victims }) {
  const now = Date.now();
  const v = Math.max(1, Math.min(10, Math.round(Number(victims)) || 1));
  const r = await run(
    'INSERT INTO days(title,date,place,trophy,join_code,display_key,settings,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [title, date || '', place || '', trophy || 'De wisselbeker', code(6), rid(24), JSON.stringify({ victims: v }), now]);
  const dayId = r.id;
  const roleIds = [];
  for (const [i, ro] of TEMPLATE.roles.entries()) roleIds.push((await run('INSERT INTO roles(day_id,name,persons,sort) VALUES(?,?,?,?)', [dayId, ro.name, JSON.stringify(ro.persons), i])).id);
  for (const [ci, [name, short, active, items]] of TEMPLATE.cats.entries()) {
    const cid = (await run('INSERT INTO categories(day_id,name,short,active,sort) VALUES(?,?,?,?,?)', [dayId, name, short, active, ci])).id;
    for (const [ii, [iname, rs, opts = {}]] of items.entries()) {
      const id = (await run('INSERT INTO criteria(day_id,category_id,name,kind,comp,active,sort) VALUES(?,?,?,?,?,1,?)',
        [dayId, cid, iname, opts.kind || 'score', opts.comp ? 1 : 0, ii])).id;
      for (const ri of rs) await run('INSERT INTO criterion_roles(criterion_id,role_id) VALUES(?,?)', [id, roleIds[ri]]);
    }
  }
  return dayId;
}

/* ---------- laden ---------- */
const parsePersons = (t) => { try { const p = JSON.parse(t); return Array.isArray(p) && p.length ? p.map(String) : ['']; } catch { return ['']; } };
export async function loadConfig(dayId) {
  const day = await get('SELECT * FROM days WHERE id=?', [dayId]);
  if (!day) return null;
  const [roles, cats, crit, cr, teams] = await Promise.all([
    all('SELECT id,name,persons,sort FROM roles WHERE day_id=? ORDER BY sort,id', [dayId]),
    all('SELECT id,name,short,active,sort FROM categories WHERE day_id=? ORDER BY sort,id', [dayId]),
    all('SELECT id,category_id,name,kind,comp,active,sort FROM criteria WHERE day_id=? ORDER BY sort,id', [dayId]),
    all('SELECT cr.criterion_id,cr.role_id FROM criterion_roles cr JOIN criteria c ON c.id=cr.criterion_id WHERE c.day_id=?', [dayId]),
    all('SELECT * FROM teams WHERE day_id=? ORDER BY sort,id', [dayId]),
  ]);
  const roleList = roles.map((r) => ({ id: r.id, name: r.name, sort: r.sort, persons: parsePersons(r.persons) }));
  const roleSet = new Set(roleList.map((r) => r.id));
  const map = {};
  cr.forEach((x) => { if (roleSet.has(x.role_id)) (map[x.criterion_id] ||= []).push(x.role_id); });
  const categories = cats.map((c) => ({
    id: c.id, name: c.name, short: c.short, sort: c.sort, active: !!c.active,
    items: crit.filter((i) => i.category_id === c.id).map((i) => ({ id: i.id, name: i.name, kind: i.kind || 'score', comp: !!i.comp, active: !!i.active, roles: map[i.id] || [] })),
  }));
  return { day, settings: parseSettings(day), roles: roleList, categories, teams };
}
// De scores staan in de tabel "marks" (waarde per criterium, functie en persoon).
export const loadScores = (dayId) =>
  all('SELECT s.* FROM marks s JOIN teams t ON t.id=s.team_id WHERE t.day_id=?', [dayId]);
export const loadRescues = (dayId) =>
  all('SELECT r.* FROM rescues r JOIN teams t ON t.id=r.team_id WHERE t.day_id=? ORDER BY r.team_id,r.seq', [dayId]);
export const loadFinals = (dayId) =>
  all('SELECT f.* FROM finals f JOIN teams t ON t.id=f.team_id WHERE t.day_id=?', [dayId]);

/* ---------- tijd en status ---------- */
export function teamStatus(t, now, s) {
  if (t.out) return 'out';
  if (!t.started_at) return t.ready_at ? 'ready' : 'plan';
  if (!t.ended_at) return 'run';
  if (t.locked || now > t.ended_at + s.wrapMin * 60000) return 'done';
  return 'wrap';
}
export const wrapEnd = (t, s) => (t.ended_at ? t.ended_at + s.wrapMin * 60000 : null);
export function teamTimes(t, now) {
  return {
    speelLive: t.started_at ? (t.ended_at || now) - t.started_at : null,
    speel: t.started_at && t.ended_at ? t.ended_at - t.started_at : null,
    red: t.started_at && t.rescued_at ? t.rescued_at - t.started_at : null,
  };
}

/* Alle beoordeelbare cellen: actieve criteria × functies × personen. Controlevragen hebben één cel per functie. */
export function cellsOf(cfg) {
  const roleById = new Map(cfg.roles.map((r) => [r.id, r]));
  const cells = [];
  cfg.categories.forEach((c) => {
    if (!c.active) return;
    c.items.forEach((i) => {
      if (!i.active) return;
      i.roles.forEach((rid) => {
        const role = roleById.get(rid);
        if (!role) return;
        const n = i.kind === 'check' ? 1 : role.persons.length;
        for (let p = 0; p < n; p++) cells.push({ cat: c, crit: i, role: rid, person: p });
      });
    });
  });
  return cells;
}
export const cellKey = (c) => `${c.crit.id}|${c.role}|${c.person}`;

/* Resultaten per ploeg (verzamelstaat). Rangschikking alleen onder afgeronde ploegen (status "done"). */
export function computeResults(cfg, marks, finals, now, rescues = []) {
  const s = cfg.settings;
  const techRows = parseTable(s.techTable), redRows = parseTable(s.redTable);
  const cells = cellsOf(cfg);
  const required = cells.filter((c) => !c.comp && !c.crit.comp).length;
  const byTeam = {};
  marks.forEach((x) => { (byTeam[x.team_id] ||= {})[`${x.criterion_id}|${x.role_id}|${x.person}`] = x; });
  const fin = {};
  finals.forEach((f) => { (fin[f.team_id] ||= new Set()).add(f.role_id); });
  const resBy = {};
  rescues.forEach((r) => { (resBy[r.team_id] ||= []).push(r.at); });
  const res = cfg.teams.map((t) => {
    const sc = byTeam[t.id] || {};
    let tech = 0, have = 0, filled = 0, compMissing = 0;
    const roleSum = {}, roleHave = {}, catAgg = {}, levels = {};
    let incident = null;
    cells.forEach((c) => {
      const e = sc[cellKey(c)];
      if (c.crit.kind === 'check') {
        if (c.cat.short === 'Incident meester' || c.crit.name === 'Het incident is meester') incident = e && e.value ? e.value : incident;
        if (e && e.value) filled++;
        return;
      }
      if (e && e.value != null) {
        tech += e.value; have++;
        if (!c.crit.comp) filled++;
        roleSum[c.role] = (roleSum[c.role] || 0) + e.value;
        roleHave[c.role] = (roleHave[c.role] || 0) + 1;
        const a = (catAgg[c.cat.id] ||= { s: 0, n: 0 }); a.s += e.value; a.n++;
        const lv = (levels[`${c.role}|${c.person}`] ||= { '-15': 0, 3: 0, 6: 0, 10: 0 });
        lv[e.value] = (lv[e.value] || 0) + 1;
      } else if (c.crit.comp) compMissing++;
    });
    const status = teamStatus(t, now, s);
    const tm = teamTimes(t, now);
    const rs = resBy[t.id] || (t.rescued_at ? Array(s.victims || 1).fill(t.rescued_at) : []);
    const redTimes = t.started_at ? rs.map((at) => at - t.started_at) : [];
    const redBonuses = redTimes.map((ms) => redBonus(ms, redRows));
    const red = redBonuses.reduce((a, b) => a + b, 0);
    const tb = techBonus(tech, techRows);
    // Compensatie voor niet-beoordeelde afbouw- en nazorgvragen (niet opgeruimd materiaal): alleen voor ploegen met incidentcode 0
    // (incident meester) en pas zodra de beoordeling is afgerond. Bij code 1, 2 of 3 krijgt de ploeg voor die punten niets.
    const code = t.code || 0;
    const comp = status === 'done' && code === 0 ? compMissing * s.compPoints : 0;
    return {
      id: t.id, status, code, crit: tech, techBonus: tb, comp, compN: compMissing, red, redBonuses, total: tech + tb + comp + red,
      have: filled, need: required, speelMs: tm.speel, redMs: tm.red, redTimes, roleSum, roleHave, levels, incident,
      catAvg: Object.fromEntries(Object.entries(catAgg).map(([k, a]) => [k, a.s / a.n])),
      finishedRoles: [...(fin[t.id] || [])],
      complete: filled === required && tm.speel != null && (rs.length >= (s.victims || 1)),
    };
  });
  const ranked = res.filter((r) => r.status === 'done')
    .sort((a, b) => b.total - a.total || (a.speelMs ?? 1e15) - (b.speelMs ?? 1e15));
  ranked.forEach((r, i) => { r.rank = i + 1; });
  return res;
}

export async function logEvent(dayId, kind, tone, text) {
  await run('INSERT INTO events(day_id,at,kind,tone,text) VALUES(?,?,?,?,?)', [dayId, Date.now(), kind, tone, text]);
}

/* Voortgang van één functie (waarnemer) op de actuele ploeg. */
export function progressFor(cfg, marks, finals, teamId, roleId) {
  const cells = cellsOf(cfg).filter((c) => c.role === roleId);
  const mine = new Map(marks.filter((x) => x.team_id === teamId && x.role_id === roleId).map((x) => [`${x.criterion_id}|${x.person}`, x]));
  let done = 0, notesMissing = 0;
  cells.forEach((c) => {
    const e = mine.get(`${c.crit.id}|${c.person}`);
    if (e && e.value != null) {
      done++;
      if (c.crit.kind !== 'check' && NOTE_POINTS.includes(e.value) && !(e.note || '').trim()) notesMissing++;
    }
  });
  return { done, total: cells.length, notesMissing, finished: finals.some((f) => f.team_id === teamId && f.role_id === roleId) };
}

/* De ploeg waar nu beoordeeld wordt (lopend of in afrondtijd). */
export function activeTeam(cfg, now) {
  return cfg.teams.find((t) => { const st = teamStatus(t, now, cfg.settings); return st === 'run' || st === 'wrap'; }) || null;
}
