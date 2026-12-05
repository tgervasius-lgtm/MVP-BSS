# BSS Cloudflare Pages sigurnosna ograda

| Postavka | Vrijednost |
| --- | --- |
| Pages projekt | `mvp-bss` |
| Produkcijska grana | `main` |
| Build naredba | `npm run build` |
| Izlazna mapa | `dist` |
| Root direktorij | repozitorij |

## Pravila objave

1. Svaka razvojna promjena ide kroz `agent/*` granu i Cloudflare branch preview.
2. GitHub Actions samo gradi i testira; nema naredbu za Cloudflare produkcijski deploy.
3. `main` se ne spaja automatski i produkcija se ne mijenja bez odobrenja Product Ownera.
4. Preview mora učitati aplikaciju, Design System i Brand Book te proći mobilni i desktop smoke.
5. Build izlaz je deterministički `dist/`; `wrangler.toml` ne sadrži tajne, account ID ni API token.
6. Cloudflare varijable i pristupne politike ostaju u dashboardu i nikada se ne zapisuju u repozitorij.

## Ručna kontrola prije spajanja

- GitHub quality workflow je zelen;
- branch je usklađen s `main`;
- Cloudflare preview nema 4xx/5xx assete ni konzolne greške;
- administrator vidi cijelu firmu, voditelj svoj opseg, radnik sebe, knjigovođa read-only podatke;
- nema promjene zamrznutog MVP opsega.

## Zaštićena proba radničkog upisa

Grana `agent/bss-ogled` ima adresu `https://agent-bss-ogled.mvp-bss.pages.dev`. Postojeći Cloudflare Access provjerava vlasnika. U okruženju Preview postaviti `BSS_PREVIEW_API_ORIGIN` na odobreni HTTPS ulaz izdvojenog Fastifyja. Pages prosljeđuje pozive `/api/v1/*` samo s te adrese. Aplikacijski origin provjerava potpis, izdavatelja, publiku, vrijeme i identitet vlasnika iz postojećeg Access tokena. BSS sesija koristi odvojene sigurne kolačiće.

Ogledni API koristi izdvojeni PostgreSQL, migratora i odvojenu ograničenu runtime ulogu. Skripta `backend/scripts/start-cloudflare-preview.mjs` pokreće provjerenu sintetičku postavu s uključenim web upisom. U toj firmi radnik ima 12 sati početnog oglednog konta i zasebne radničke, voditeljske i administratorske račune.

Prije korištenja provjeriti anonimno odbijanje izravnog API-ja, prijavu oglednog radnika preko Cloudflarea, jedan dolazak i odlazak, izvor web te odobrenje zahtjeva za korištenje prekovremenih. Javni Pages demo koristi postojeći način rada na glavnoj adresi.
