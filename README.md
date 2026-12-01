# Vaardigheidstoets

Webapp voor het digitaal beoordelen van brandweer-vaardigheidstoetsen. Een organiserende post zet een scenario op, maximaal 10 posten doen dezelfde inzet na elkaar, waarnemers beoordelen per functie, en aan het eind van de dag volgt een prijsuitreiking met grafieken en rapportage.

## Rollen

| Rol | Hoe | Wat |
|---|---|---|
| **Beheerder** | e-mail + wachtwoord | Maakt wedstrijddagen aan; richt ploegen, criteria, functies en tijdregels in; beheert gebruikers (extra beheerders en de pool van juryleden) en selecteert per dag welke juryleden meedoen |
| **Jury** | e-mail + wachtwoord | Stuurt de dag aan in de console (meerdere juryleden tegelijk): start en stopt inzetten, koppelt waarnemers, past de planning aan, corrigeert scores (met toelichting), bedient de prijsuitreiking |
| **Waarnemer** | dagcode of QR-code + naam | Beoordeelt één functie van de ploeg die nu speelt, ook zonder verbinding |
| **Coördinator** | als waarnemer, gekoppeld door de jury | Zit op de basislocatie en markeert ploegen als *aanwezig* |
| **Baanleider** | als waarnemer, gekoppeld door de jury | Staat op de locatie van het incident: markeert *ploeg klaar*, bedient **start inzet**, **slachtoffer bevrijd** en **einde inzet**, en kan de beoordelingen van alle functies van de lopende ploeg aanpassen (wordt gelogd) |
| **Groot scherm** | geheime link, geen login | Live status, planning, tussenstand en prijsuitreiking voor in de zaal |

## Spelregels in de app (ABWC-model)

- **Beoordeling per punt:** KO (kardinaal onvoldoende) −15 · O (onvoldoende) 3 · V (voldoende, de norm) 6 · G (goed) 10. Toelichting is verplicht bij KO, O en G. Bij KO moet worden afgestemd met de teamleider.
- **Per persoon:** een functie kan meerdere personen hebben (standaard Bevelvoerder, Aanvalsploeg 111/112, Waterploeg 113/114 en Chauffeur-voertuigbedienaar 119). De waarnemer van die functie scoort elke persoon apart.
- **Punten kiezen:** de standaardlijst is de ABWC-waarnemingslijst klasse 112. Bij *Beoordeling* kies je per wedstrijddag welke onderdelen meetellen (kerntaak brand, technische hulpverlening, gevaarlijke stoffen, controlelijst meldkamer) en kun je categorieën en losse punten aan- of uitzetten, om de wedstrijd te versimpelen. Dit staat vast zodra de eerste inzet start.
- **Eindscore (verzamelstaat):** technisch totaal + bonificatie technisch totaal + compensatie niet opgeruimd materiaal + bonificatie redtijd(en). De tabellen voor de bonificaties staan standaard volgens het ABWC-rekenmodel en zijn per wedstrijddag aan te passen.
- **Compensatie afbouw en nazorg:** afbouw- en nazorgpunten (de compensatievragen, 16 in de standaardlijst) mogen leeg blijven als de ploeg er niet aan toekomt. Alleen een ploeg met **incidentcode 0** (incident meester) krijgt voor de niet-beoordeelde punten een onvoldoende (3 punten per vraag, instelbaar), zodra de beoordeling is afgerond. Bij code 1, 2 of 3 krijgt de ploeg voor die punten geen score. De baanleider stelt de incidentcode in met een schuifje (0 t/m 3) op zijn scherm tijdens de inzet; de jury kan hem achteraf aanpassen (tabblad Scorebladen, met toelichting).
- **Meldkamer:** wordt door de organisatie gespeeld en is geen te beoordelen functie. De baanleider houdt per ploeg een checklist bij op zijn scherm (de punten zijn per wedstrijddag aan te passen bij Algemeen). Hiervoor zijn geen punten te verdienen; de checklist staat wel op de verzamelstaat.
- **Controlevragen** (ja/nee-vragen zonder punten) zijn mogelijk in de lijst, maar de standaardlijst gebruikt ze niet.
- **Redtijd per slachtoffer:** elke redding heeft een eigen tijd en bonificatie; het aantal slachtoffers stel je in bij Algemeen. Bij gelijke stand wint de minste werktijd.
- Beoordelen kan alleen terwijl de inzet loopt, plus een afrondtijd (standaard 5 minuten) na het einde. De server dwingt dit af, ook voor de offline wachtrij (op basis van het tijdstip van invoer). Een volgende inzet kan pas starten als de afrondtijd van de vorige voorbij is.
- Een ploeg kan vervallen (reden verplicht); de planning is aan te passen (tijden, volgorde, alles verschuiven).
- De jury kan achteraf scores en tijden corrigeren; een toelichting is altijd verplicht en alles komt in het logboek.
- Tijdens de prijsuitreiking stuurt de server alleen de gegevens van reeds onthulde plekken naar het groot scherm.
- Per ploeg is een afdrukbare verzamelstaat beschikbaar (opslaan als PDF) en er is een CSV-export van de hele dag.

## Lokaal draaien

Vereist Node 20 of nieuwer.

```bash
npm install
npm start              # http://localhost:3000
```

Zonder instellingen gebruikt de app een lokaal SQLite-bestand (`data/local.db`) en maakt de beheerder `admin@example.com` / `admin12345` aan (alleen buiten productie).

```bash
npm run demo           # demo-wedstrijddag "halverwege de dag" (alleen lokaal gebruiken)
npm test               # rooktest van de hele API (tijdelijke database)
```

## Deploy op Render met Turso

1. **Database (Turso)**
   ```bash
   turso db create vaardigheidstoets
   turso db show vaardigheidstoets --url        # TURSO_DATABASE_URL
   turso db tokens create vaardigheidstoets     # TURSO_AUTH_TOKEN
   ```
   De tabellen worden bij het opstarten automatisch aangemaakt.
2. **Render**: maak een *Blueprint* aan vanuit deze repository (`render.yaml`), of een *Web Service* met runtime **Docker** (de `Dockerfile` staat in de repo). Zonder Docker kan het ook als Node-service met build `npm ci` en start `npm start`. Het runtime-type kan na het aanmaken niet meer gewijzigd worden.
3. Vul in Render de omgevingsvariabelen in (zie `.env.example`): `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. `SESSION_SECRET` wordt gegenereerd; `BASE_URL` staat op `https://vaardigheidstoets.onrender.com`.
4. Log in met het beheerdersaccount, maak een wedstrijddag aan en volg de tabbladen: Algemeen → Ploegen → Juryleden → Criteria → Toegang.

> Een gratis Render-instantie valt na 15 minuten stil en heeft daarna ~1 minuut nodig om op te starten. Gebruik voor een wedstrijddag een betaald plan. Gegevens staan in Turso en gaan dus niet verloren bij een herstart.

## Op de wedstrijddag

1. Jury opent de console (`/day/<id>`); waarnemers gaan naar `/join` of scannen de QR-code (Inrichten → Toegang, of tabblad Dag in de console).
2. De jury koppelt iedere aanmelding aan een functie, of aan *Coördinator* of *Baanleider*.
3. Per ploeg: de coördinator markeert de ploeg als *aanwezig*, de baanleider als *klaar* en drukt op **Start inzet**, **Slachtoffer bevrijd** en **Einde inzet** (de jury kan dit ook). De waarnemers krijgen daarna afrondtijd.
4. Aan het eind: *Uitslag vergrendelen*, daarna *Prijsuitreiking* starten. Open het groot scherm (`/display/<sleutel>`) in de zaal.
5. Rapporten per ploeg (afdrukken/PDF) en een CSV-export staan onder *Dag*.

## Techniek

Node + Express, `@libsql/client` (SQLite/Turso), vanilla JavaScript-frontend zonder buildstap, realtime via Server-Sent Events. Wachtwoorden met scrypt, sessies als ondertekende cookies (HttpOnly, SameSite=Lax). Inlogpogingen en aanmeldingen zijn begrensd.

```
server.js          opstarten en routes
src/               database, logica, auth, routes, realtime-hub
public/            frontend (index.html, css, js/views)
test/smoke.mjs     rooktest van de API
scripts/demo.mjs   demodata
```
