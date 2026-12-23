# Skummaren – projektdokument

Byggd 19 dec 2026. Bevakar favoritbryggerier på Systembolaget och skickar notis när något nytt dyker upp.

- App: https://kittykatten.github.io/skummaren/
- Repo: https://github.com/kittykatten/skummaren (publikt)
- Databas: Supabase, projekt `skummaren` (gratisnivå), inloggning med GitHub
- Kollen: GitHub Action "Kolla Systembolaget", var tredje timme

## Vad appen gör

- **Nytt**: nyheter från bevakade bryggerier, varor som kommit till dina butiker och tips.
- **Bryggerier**: sök bland alla öl- och ciderbryggerier på Systembolaget och bevaka. Bryggerier som inte finns i sortimentet just nu kan bevakas ändå. De matchas på namn, så en vara räknas om bryggeriets namn innehåller det du skrev.
- **Butiker**: välj valfritt antal butiker och webbutiken.
- **Smak**: tips baserade på Systembolagets ölstilar, ord du gillar, ord du vill undvika och högsta sötma.
- **Jag**: notiser på och av, testnotis och byte av namn.

Varje person väljer sitt namn. Det finns ingen inloggning, och var och en har sina egna bevakningar. Appen fungerar på Android och i Chrome på datorn. Den är inte gjord för iPhone.

Den första kollen av ett nytt bryggeri, en ny butik eller nya tips är tyst. Den sparar bara det som redan finns, så att du inte får en notis för hela sortimentet. Därefter skickas notiser bara för sådant som är nytt.

En vara räknas som ny bara om den är okänd sedan tidigare och dessutom ska släppas eller släpptes för högst 30 dagar sedan. Varor som Systembolaget visar som "Varan har utgått" tas bort helt. I deras data betyder det att varan är helt slut i lager efter lanseringen. Kommande varor som inte kommit in i lager än räknas inte som utgångna.

## Hur det hänger ihop

1. **GitHub Action** (`.github/workflows/check.yml`) kör `tools/check.mjs` var tredje timme. Den går också att starta för hand under Actions → Kolla Systembolaget → Run workflow.
2. Kollen hämtar data från Systembolagets egen sök-API. API:et är inofficiellt, men det är samma som sajten använder. Nyckeln läses av från sajten automatiskt.
3. En gång per dygn uppdateras listorna över bryggerier, butiker och ölstilar i `docs/data/`. Actionen committar dem bara om de har ändrats.
4. Nya varor sparas i Supabase, och notiser skickas med web push. Nycklarna för notiserna skapas och sparas automatiskt i databasen.
5. Appen (`docs/`) är ren HTML och JS utan byggsteg. Den läser och skriver bara den egna användarens data, med Supabases publika nyckel.

Systembolaget tillåter inte att andra sajter anropar deras API direkt från webbläsaren. Därför går all hämtning via Actionen.

## Inställningar och nycklar

- `docs/config.js`: Supabase-adressen och den publika nyckeln. Den publika nyckeln får synas.
- GitHub → Settings → Secrets → Actions: `SUPABASE_URL` och `SUPABASE_SERVICE_ROLE_KEY`. Den sistnämnda är hemlig och har bara kopierats in där.
- Databasen skapas med `supabase/schema.sql`, som körs i Supabase SQL Editor. Reglerna där bestämmer vad appen får läsa och skriva.

## Saker som håller igång sig själva

- Supabase pausar gratisprojekt som inte används på en vecka. Kollen använder databasen var tredje timme, så det händer inte.
- GitHub stänger av schemalagda Actions i repon som inte har ändrats på 60 dagar. Kollen gör därför en liten commit om det gått 25 dagar sedan förra.

## Om något slutar fungera

- Misslyckas kollen skickar GitHub ett mejl. Loggen finns under Actions → Kolla Systembolaget → senaste körningen → check → Kolla.
- Den troligaste orsaken är att Systembolaget har ändrat sin sajt. Då måste `tools/check.mjs` lagas.
- Kommer inga notiser: öppna appen, gå till **Jag**, slå av och på notiser och tryck på **Testnotis**.

## Hur vi arbetar

- Inga ändringar utan Kittys bekräftelse. Visa innan du bygger.
- Inga förklarande etiketter i gränssnittet. Inga emojis i texter och notiser. Datum skrivs som "19 dec 2026".
- Repot är publikt, så committa aldrig personuppgifter eller hemliga nycklar.
- Ändringar laddas upp via GitHubs webbsida (Add file → Upload files). Inga verktyg är installerade lokalt.

## Historik

- **19 dec 2026**, version 1.0:
  - Första versionen med bevakning, butiker, webbutik, tips och notiser.
  - Samma dag: Actionen flyttades till Node 22, eftersom Supabase-biblioteket kräver det. Flikraden doldes på välkomstsidan. Det blev möjligt att bevaka bryggerier som inte finns i sortimentet (testfall: La Malpolon).
- **23 dec 2026**:
  - Sju gamla Åre-varor visades som nya. Första kollen hade missat dem, och nästa koll trodde därför att de var nya.
  - Utgångna varor kom med, eftersom "utgått" på sajten motsvaras av "helt slut i lager" i datan och inte av "avregistrerad".
  - Rättelse: nytt kräver att varan släppts för högst 30 dagar sedan eller ska släppas. Utgångna varor tas bort. Felaktiga nyheter städas bort automatiskt.
