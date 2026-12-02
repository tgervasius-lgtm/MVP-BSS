# BSS Design System v1.0

Status: **FROZEN za BSS Frontend v1.0.0**

Release baseline: `91323c7cdbbbbf7b965c4926c94a11af6d31bf62`

Jezik sučelja: hrvatski

Podržane teme: svijetla i tamna

Svijetla tema aplikacije koristi vlasnički prihvaćenu v94 „Srebro i safir”.

Živi vodič: `/design-system/`

Product scope authority for the later Design Foundation, Figma and Storybook work is
the explicitly owner-approved, frozen `BSS_V1_PRODUCT_CONTRACT.md`. Design artifacts
may express that contract but must not invent roles, workflows, states or scope.

## 1. Svrha i granice

BSS Design System definira zajednički vizualni i interakcijski jezik za evidenciju radnog vremena, odsutnosti, odobravanja, izvještaje i RFID terminal. U ovoj fazi ne mijenja poslovnu logiku niti dodaje module.

Design System v1.0 obuhvaća:

- semantičke boje i svijetlu/tamnu temu;
- tipografsku skalu;
- razmake, radijuse, sjene i trajanja animacija;
- gumbe, kartice, oznake, obrasce, tablice i navigaciju;
- interakcijska stanja;
- responsive pravila;
- pristupačnost;
- smjernice za ikone;
- živi HTML vodič i pravila korištenja tokena.

Brand Book v1.0 i njegova SVG biblioteka dovršeni su. Strukturni Refactor v1 R6, UX/UI Cleanup v1.1 i završna accessibility provjera dovršeni su bez promjene Design System ugovora. Backend integracija smije mijenjati izvor podataka i mrežna stanja, ali ne i ove zaključane vizualne i interakcijske temelje bez zasebne odluke.

## 2. Načela

1. **Jasno prije gustoće.** Najvažniji status i sljedeća radnja moraju biti vidljivi bez uputa.
2. **Uloga određuje pogled.** Radnik vidi sebe, voditelj dodijeljene odjele, administrator cijelu tvrtku.
3. **Status nije samo boja.** Tekst, ikona ili oblik uvijek prenose isto značenje.
4. **Mobilno je radno okruženje.** Telefon je primarni operativni ekran, a ne umanjeni desktop.
5. **Jedan izvor istine.** Poslovni CSS koristi tokene iz `design-system/tokens.css`.
6. **Predvidljivost prije efekta.** Animacija potvrđuje promjenu; ne smije usporavati rad.

## 3. Tokeni

### 3.1. Razina tokena

- **Primitive** opisuju vrijednost: `--bss-color-brand-600`, `--bss-space-4`.
- **Semantički tokeni** opisuju namjenu: `--bss-color-bg-surface`, `--bss-color-text-muted`.
- **Poslovni slojevi** koriste isključivo semantička `--bss-*` imena; privremeni Demo 3.0 aliasi uklonjeni su u Refactoru v1 R5.

Nova komponenta ne smije izravno koristiti primitive ako postoji odgovarajući semantički token.

```css
.component {
  padding: var(--bss-space-4);
  color: var(--bss-color-text);
  background: var(--bss-color-bg-surface);
  border: 1px solid var(--bss-color-border);
  border-radius: var(--bss-radius-lg);
}
```

### 3.2. Brand

Svijetla tema koristi srebrnu radnu plohu `#f0f3f6`, navigaciju `#e4ecf4` i zaglavlje `#f8fafc`. Oznaka BSS je grafitna `#17212b`, a glavna radnja safirna `#1546a5`. Navigacija, oznaka i glavna radnja imaju vlastite uloge u datoteci tokena.

Tekstualni naglasak u svijetloj temi koristi `#275ba8`. Kontrast se provjerava za stvarni par teksta i površine u obje teme.

### 3.3. Statusi

| Značenje | Token teksta | Token površine | Primjeri |
| --- | --- | --- | --- |
| Uspjeh | `--bss-color-success` | `--bss-color-success-soft` | prisutan, odobreno, sinkronizirano |
| Upozorenje | `--bss-color-warning` | `--bss-color-warning-soft` | na čekanju, kašnjenje, provjera |
| Greška | `--bss-color-danger` | `--bss-color-danger-soft` | odbijeno, blokirano, offline |
| Informacija | `--bss-color-info` | `--bss-color-info-soft` | kontekst i obavijest |

Status mora imati čitljiv naziv. Sama zelena, žuta ili crvena površina nije dovoljan signal.

Opis ispod naziva statusa nasljeđuje pripadajuću statusnu boju teksta. Neutralni `--bss-color-text-muted` nije zamjena za taj token na obojenim statusnim površinama jer ti parovi ne zadovoljavaju AA kontrast.

## 4. Tipografija

Primarni font je sistemski sans-serif niz definiran tokenom `--bss-font-sans`. Time sučelje radi bez vanjskog font servisa i brzo se prikazuje i na terminalu.

| Razina | Token | Veličina | Primjena |
| --- | --- | --- | --- |
| 3xl | `--bss-font-size-3xl` | 32 px | glavni naslov ekrana |
| 2xl | `--bss-font-size-2xl` | 24 px | istaknuti sažetak |
| xl | `--bss-font-size-xl` | 18 px | naslov kartice |
| md | `--bss-font-size-md` | 14 px | osnovni tekst |
| sm | `--bss-font-size-sm` | 12 px | pomoćni tekst |
| xs | `--bss-font-size-xs` | 10 px | oznake i meta-podaci |

Naslovi koriste tijesan prored i negativan razmak slova samo na većim veličinama. Dulji tekst koristi `--bss-line-height-relaxed`.

## 5. Razmaci, oblik i dubina

Razmaci slijede bazu od 4 px: 4, 8, 12, 16, 20, 24, 32, 40 i 48 px. Vrijednost izvan skale dopuštena je samo za precizno poravnanje postojeće komponente i mora se ukloniti u refaktoru.

- `--bss-radius-sm`: male interne oznake;
- `--bss-radius-md`: kontrole i gumbi;
- `--bss-radius-lg`: kompaktne kartice;
- `--bss-radius-xl`: glavne kartice i paneli;
- `--bss-radius-full`: statusne oznake i prekidači.

Sjena ne označava status. Koristi se samo za hijerarhiju površina i aktivne slojeve.

## 6. Komponente

### Gumb

- Jedna primarna radnja po lokalnom kontekstu.
- Destruktivna radnja mora imati jasan glagol, crvenu semantiku i potvrdu ako je nepovratna.
- Onemogućeni gumb ne zamjenjuje objašnjenje zašto radnja nije moguća.
- Minimalna visina glavnih kontrola: 44 px.

### Kartica

- Kartica grupira jedan zadatak ili jednu smislenu cjelinu.
- Ugniježđene kartice izbjegavati; koristiti suptilnu površinu ili razdjelnik.
- Cijela kartica može biti klikabilna samo kada ima jednu očekivanu destinaciju.

### Statusna oznaka

- Tekst je obvezan.
- Koristiti kratke, dogovorene statuse: `Odobreno`, `Na čekanju`, `Odbijeno`, `Poništeno`, `Sinkronizirano`.
- Ne uvoditi sinonime za isti status na različitim ekranima.

### Obrazac

- Oznaka ostaje vidljiva iznad polja; placeholder nije oznaka.
- Greška objašnjava što treba ispraviti.
- Datum i vrijeme koriste nativnu kontrolu gdje je pouzdana, uz hrvatski prikaz rezultata.

### Tablica

- Zaglavlje ostaje vidljivo pri okomitom pomaku gdje je to korisno.
- Na mobitelu se tablica pomiče vodoravno i ima vidljivu uputu.
- Primarna informacija ne smije biti dostupna isključivo u skrivenom desnom stupcu.

### Navigacija

- Mobilni prikaz koristi donju navigaciju za najčešće zadatke.
- Desktop koristi stalnu bočnu navigaciju grupiranu po poslovnom smislu.
- Aktivna stavka ima `aria-current="page"`.

## 7. Interakcijska stanja

Svaka interaktivna komponenta mora imati: default, hover gdje postoji pokazivač, focus-visible, active/selected, disabled ako je primjenjivo te loading kada radnja traje.

Focus-visible koristi prsten od 3 px i odmak od 2 px. Fokus se ne uklanja bez jednakovrijedne zamjene.

Standardno trajanje je 180 ms. Veći prijelaz ekrana smije trajati do 280 ms. Kada korisnik traži smanjeno kretanje, animacije i glatki pomak se isključuju.

## 8. Svijetla i tamna tema

Tema se postavlja atributom `data-theme="light|dark"` na `<html>`. Odabir se sprema pod ključem `bss-theme-v1` i dijele ga aplikacija i živi vodič. Ako korisnik još nije odabrao temu, koristi se postavka operativnog sustava.

Prijava u tamnoj temi koristi `--bss-color-bg-canvas` uz semantičke boje teksta; svijetla fiksna pozadina ne smije ostati ispod teksta tamne teme. Mobilna navigacija koristi `--bss-color-bg-surface`, a zaglavlja tablica `--bss-color-text-muted` na svojoj semantičkoj površini.

Komponenta je spremna tek kada je pregledana u obje teme. U tamnoj temi ne invertira se cijela paleta; semantičke površine, rubovi i statusi imaju posebno podešene vrijednosti.

## 9. Responsive pravila

| Raspon | Pravilo |
| --- | --- |
| 0–619 px | jedan stupac, donja navigacija, 44 px kontrole |
| 620–959 px | dva stupca gdje sadržaj ostaje čitljiv |
| 960–1279 px | stalna bočna navigacija, višestupčani radni prikaz |
| 1280+ px | proširene mreže, sadržaj najviše 1380 px |

Breakpoint se koristi kada raspored više nije čitljiv, ne prema nazivu određenog uređaja.

## 10. Pristupačnost

Minimalni kriteriji:

- WCAG AA kontrast: 4.5:1 za redovni tekst i 3:1 za veliki tekst i važne grafičke elemente;
- puna tipkovnička dostupnost;
- vidljiv fokus;
- fokus ostaje u otvorenom modalnom sloju i vraća se na okidač;
- najmanje 44 × 44 px za glavne dodirne kontrole;
- status i greška nisu preneseni samo bojom;
- pravilni naslovi, oznake obrazaca i nazivi regija;
- `aria-live` samo za poruke koje se mijenjaju nakon radnje;
- `prefers-reduced-motion` i `prefers-contrast` imaju podršku.

## 11. Ikone

Produkcijska biblioteka treba biti jedan SVG skup:

- mreža 20 ili 24 px;
- potez 1.75–2 px;
- `fill="none"` i `stroke="currentColor"` za linijske ikone;
- dekorativna ikona ima `aria-hidden="true"`;
- ikona bez tekstualne oznake mora imati pristupačan naziv na gumbu;
- emoji u Demo 3.0 smatraju se privremenim prikazom, ne konačnim brand assetom.

## 12. Quality gate za novu komponentu

Prije prihvaćanja provjeriti:

1. koristi li semantičke tokene bez nove nasumične boje ili razmaka;
2. ima li sva potrebna interakcijska stanja;
3. radi li mišem, tipkovnicom i dodirom;
4. je li čitljiva u svijetloj i tamnoj temi;
5. radi li na 390 px, 768 px, 960 px i 1440 px;
6. poštuje li ulogu i opseg podataka;
7. koristi li dogovoreni hrvatski naziv;
8. prolaze li automatski i vizualni regresijski testovi.

## 13. Refactor i Frontend Freeze

Refactor v1 R5 dovršio je prijelaz na semantičke `--bss-*` tokene, a R6 je zaključao registryje prikaza i događaja te razdvojio poslovni CSS na slojeve za osnovu, rasporede, komponente, ekrane, navigaciju, teme i responzivna pravila. UX/UI Cleanup v1.1 sveo je početni dashboard na najviše četiri klikabilna KPI-ja, zadržao tablične operativne prikaze i dopustio samo kompaktne kružne sažetke mjesečnih sati i godišnjeg fonda. Tjedni i dekorativni grafovi nisu dio Frontend v1.0.0.

Design System je nakon taga `frontend-v1.0.0` zamrznut. Backend PR smije dodati nužna `loading`, `empty`, `error`, `forbidden` i `stale` stanja koristeći postojeće tokene i komponente, ali ne smije uvoditi novi vizualni sustav ili mijenjati zaključanu hijerarhiju ekrana.
# Contextual help — 2026-10-05

Core screens may show a short role-aware instruction that users can hide and
restore via “Pomoć za ovaj ekran”. Longer help uses the existing accessible modal.
Dismissal is a local display preference per role/screen; it must never suppress
validation errors, operational notices or decision confirmations. Static help
must describe only actions already available to the active role. See
`docs/ux/CONTEXTUAL_HELP_2026-10-05.md` (issue #254).

## Personal documents pattern — 2026-10-06 (#256)

Use a readable list with document title, type/month and direct PDF download. Worker sees personal published documents only. Admin/accountant preparation is a separate draft/review/publish flow that always displays worker name and code before publication. Provide loading, empty, disabled, error and stale-state recovery; every action supports keyboard/focus and narrow screens. Never label a download as confirmed reading or acceptance. Existing color tokens remain in use.

## Design audit refinement — 09.10.2026.

Month-period controls display Croatian month names plus a numeric year independently of the browser's locale. Their underlying value remains `YYYY-MM`; existing filters and API contracts are unchanged. Optional document-period filters can be cleared. Date controls show Croatian months and time controls use 24-hour hours/minutes; app-rendered calendar headings and dates use `hr-HR`.

Primary request and daily-attendance action columns remain visible inside horizontally scrollable tables. Surface text uses semantic text tokens in both themes, including terminal titles and status labels. The public synthetic scenario uses the clearly labelled demo date 10.07.2026.; API sessions retain the organization-timezone clock supplied by hydration.

### Hrvatski odabir pojedinačnog datuma

Vrijeme u korekcijama i obrascima smjena koristi označeni 24-satni izbor sati (00–23) i minuta (00–59), neovisan o jeziku preglednika. Vrijednosti ostaju `HH:mm`; ponoć i noćne smjene zadržavaju postojeću poslovnu validaciju. Izvorni time input i njegova ograničenja ostaju autoritet za vrijednost, a nedopušten izbor prikazuje hrvatsku poruku i ne šalje valjanu vrijednost.

Statusne oznake tablice odobrenja u tamnoj temi koriste odgovarajuće semantičke statusne tokene umjesto fiksnih boja za svijetlu temu; čitljivost se provjerava i na radničkim korekcijama.

Datumi u korekcijama, godišnjem i neradnim danima koriste označene kontrole za dan, hrvatski mjesec i godinu. Izvorna ISO vrijednost i ograničenja datuma ostaju očuvani. Nepostojeći ili nedopušten datum prikazuje hrvatsku poruku i ne daje valjanu vrijednost za slanje. Mjesečni filtri obrađuju se zasebno u #262.

Dnevni birač preuzima početno zaključano stanje izvornog polja (`disabled` ili `readOnly`). Vanjska promjena vrijednosti uz događaj `change`, uključujući brisanje, usklađuje sve tri prikazane kontrole i uklanja zastarjelu pogrešku prethodnog korisničkog izbora. Nevaljan korisnički izbor ostaje vidljiv za ispravak; ne briše se zbog vlastitog delegiranog događaja. Sve tri kontrole označavaju nevaljan izbor za pomoćnu tehnologiju.

## Import/onboarding UX candidate — 2026-10-09 (#237)

Status: **ACCEPTED UX DIRECTION / SYNTHETIC PREVIEW ONLY** (owner review 2026-10-09), not an accepted production screen or H2-2 API integration. Review `/design-system/import-onboarding.html` independently of the application navigation. Reuse semantic tokens, labelled 44px controls, keyboard focus, text-backed statuses and bounded horizontal table regions in both themes.

The import proposal separates source selection, explicit mapping, whole-batch preview and approval. One blocked row blocks the whole batch. Editing mapping or refreshing a stale review clears approval. An uncertain commit offers read-back before any new import; commit success remains separate from user invitations and RFID assignment. Onboarding distinguishes verified prerequisites, computed readiness and separate operator approval; visited screens never certify readiness. See [review scope and acceptance](docs/ux/IMPORT_ONBOARDING_UX_PREVIEW_2026-10-09.md).
