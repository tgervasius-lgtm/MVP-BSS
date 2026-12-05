# Evidencija bez terminala · interna izvedba

Vlasnik je 2.12.2026. odobrio zasebnu radnu granu i provjeru na sintetičkim podacima. Postojeći račun radnika otvara web evidenciju u oglednoj firmi s tri radnika. Aktivacija je zadano isključena. Podloga je GitHub `main` na `561e54334de1787042ed602eb17caefb879182d1` i ranija proba `b4d822a64b83302a07222feb1540e326fb1f80b3`.

## Pravila upisa

- Radnik na početnoj stranici odabire dolazak ili odlazak. Fastify utvrđuje firmu i radnika iz postojeće sesije te određuje izvor i vrijeme upisa. Radni datum prikazan radniku i vezivanje prikaza uz njegov račun služe za provjeru zastarjelog prikaza.
- Upis, izvori obračuna i audit spremaju se u jednoj transakciji. Ponovljeni zahtjev s istim ključem vraća staru potvrdu. Dva zahtjeva za istu radnju s različitim ključevima imaju najviše jedan učinak. Kod prekida veze radnik može dohvatiti potvrdu bez novog upisa.
- Odlazak unutar dopuštenog intervala do 16 sati pripada poslovnom datumu otvorene smjene. Odlazak zahtijeva prethodni dolazak. Zatvaranje mjeseca i web upis koriste isto zaključavanje. Radnik vidi svoje sate, a izvještaj čita isti obračun.
- U ovoj izvedbi web evidentiranje je isključivi kanal ogledne firme. Postojeći ili opozvani terminal sprječava web upis u toj organizaciji. Povezivanje terminala odbija se dok je web uključen i u organizaciji koja već ima web zapise.
- Isključenje postavke zaustavlja nove web upise i zadržava povijest. Migracija unatrag može proći prije prvog web upisa. Nakon upisa baza odbija povrat sheme koji bi izgubio evidentirano vrijeme.

## Ponovljivi dokaz

Izgraditi frontend s `npm run build`. U direktoriju `backend` pokrenuti donju provjeru. `BSS_TEST_DATABASE_URL` upućuje na namjenski privremeni PostgreSQL za sintetičke baze. `BSS_WEB_ATTENDANCE_BROWSER` upućuje na lokalni Playwright Chromium za provjeru preglednika.

```bash
node --import tsx --test test/integration/web-attendance.postgres.test.ts
```

| Scenarij | Očekivanje |
| --- | ---: |
| 08:00–16:00 uz 30 min pauze | 450 min u Moji sati i izvještaju |
| 22:00–06:15 uz 30 min pauze | 465 min na datumu dolaska |
| Dnevna i noćna smjena u veljači | 915 min prije korekcije |
| Odobrena korekcija dnevnog odlaska na 16:15 | 930 min u zaključanom mjesecu i tri formata izvoza |
| Potpisani terminal u drugoj firmi | 450 min i siguran ponovljeni paket |

Chromium koristi stvarnu prijavu, Fastify i PostgreSQL. Za ponovljivi tjedan i mjesec koristi se ogled iz `b4d822a6` na istom kodu kandidata. Mobilni pregled u Chromiumu pokriva širine 390 i 360 px. Fizički iPhone i Android imaju zasebnu prihvatnu probu.
