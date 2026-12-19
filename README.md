# Skummaren

Bevakar bryggerier på Systembolaget. https://kittykatten.github.io/skummaren/

- `docs/` – appen (GitHub Pages, ingen byggprocess). `docs/data/` skrivs av Actionen.
- `tools/check.mjs` – kollen, körs av `.github/workflows/check.yml` var tredje timme.
- `supabase/schema.sql` – databasen (klistras in i Supabase SQL Editor).

Actionen behöver två secrets: `SUPABASE_URL` och `SUPABASE_SERVICE_ROLE_KEY`.

Mer i [PROJEKT.md](PROJEKT.md). Öppna punkter i [TODO.md](TODO.md).

Data hämtas från systembolaget.se:s egen sök-API (inofficiell). Om Systembolaget ändrar sin sajt kan kollen behöva lagas.
