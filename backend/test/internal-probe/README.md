# BSS interna softverska proba

Proba u Chromiumu uvozi ogledne radnike kroz BSS. Fastify zatim provjerava
potpisane događaje simuliranog terminala, odobravanja, izračun i izvoze
na izdvojenom PostgreSQL-u. Pokretanje stvara novu bazu i ulogu bez
ovlasti za zaobilaženje pravila tenant izolacije. Svaki scenarij ima vlastitu
bazu. Skripta na kraju potvrđuje gašenje privremenog klastera.

## Pokretanje

Na Linuxu instaliraj postojeće root i backend pakete naredbom `npm ci`.
Potrebni su Node iz `package.json`, PostgreSQL 16 s alatima `initdb` i
`pg_ctl`, Playwright Chromium i `pdftotext` za provjeru PDF-a.

Iz korijena repozitorija pokreni sljedeću naredbu s lokalnom kopijom
prihvaćenog oglednog JSON-a.

```bash
node scripts/verify-internal-probe.cjs \
  --pg-bin /path/to/postgresql/bin \
  --week-fixture /path/to/BSS_Ogledni_tjedan_testni_podaci.json \
  --output /path/to/probe-evidence
```

Zadano pokretanje prelazi s tjedna na mjesec nakon prolaza tjedna.
`--scenario week` ili `--scenario month` omogućuju ciljano ponavljanje.
Za pripremljeni lokalni Chromium koristi `--browser /path/to/chromium`.

Zadani put uvoza koristi Linux parser sa zaštitom. Ako host ne može
pokrenuti zaštitu, `--fixture-parser` provjerava rad uvoza i baze uz
prepoznate bajtove generiranog sintetičkog CSV-a. Taj način označen je
u rezultatu kao `exact-synthetic-fixture`.

## Dokaz

U izlaznoj mapi su `week/result.json` i `month/result.json` s očekivanim
i stvarnim zbrojevima, identitetom testa i podacima o zaključanim izvozima.
Snimke v94 pokazuju Evidenciju na 1366 px i početnu Radnika na 360 px.
Svaki prolaz generira svoje identitete spremljenih verzija i izvoza.
Za provjeru očuvanja izračun uspoređuje bajtove iste datoteke unutar
jednog prolaza, prije i poslije ponovnog otvaranja mjeseca.
