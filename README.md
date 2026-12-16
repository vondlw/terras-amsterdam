# Terras GIS – m² terras per inwoner per buurt (Amsterdam)

Een statische kaartviewer (MapLibre GL JS + OpenFreeMap) die per Amsterdamse buurt laat zien hoeveel m² vergund terras er is per inwoner.
Geïnspireerd door <https://nicovangog.github.io/terrasenm2adam/>.

## Opbouw

```
index.html, css/, js/            viewer (werkt als statische site, ook op GitHub Pages)
data/processed/                  invoer voor de viewer (+ buurten_terras.csv, samenvatting.json)
data/raw/                        ruwe downloads van api.data.amsterdam.nl (niet in git; zie data/raw/README.md)
scripts/bereken_buurten.py       berekening raw -> processed
```

## Methode

- Terrassen: horeca-exploitatievergunningen met terrasgeometrie; vergunningen met einddatum vóór de peildatum tellen niet mee.
- Handmatige uitsluitingen: vergunningen in `data/uitsluitingen.csv` (bv. geen publiek terras) tellen niet mee. Voeg een regel toe met het `id` van de vergunning (te vinden in `data/processed/terrassen_wgs84.geojson`) en draai het script opnieuw.
- Oppervlakte = oppervlakte van de terrasgeometrie in RD New (EPSG:28992).
- Elk terras hoort bij de buurt waarin het terrasvlak (representatief punt) ligt.
- Inwoners: BBGA `BEVTOTAAL` (1 januari 2026).
- Buurten met minder dan 100 inwoners: m² per inwoner = n.v.t. (terras-m² blijft zichtbaar).
- Biertje: per terras een vlag `biertje` (alcohol toegestaan). Horeca 1 (alcoholvrij/fastservice) telt niet; afgeleid uit zaakCategorie (Alcoholvrij, Fastfood, Coffeeshop) en bij Onbekend uit zaakSpecificatie, zie `alcohol_toegestaan()` in het script. De viewer toont standaard alleen biertjesterrassen.
- Publiek: per terras een vlag `publiek`. Niet publiek = Sociëteit, en Additionele horeca met specificatie Kantine/Clubgebouw of een vereniging/club in de naam; zie `publiek_toegankelijk()`. De viewer toont standaard alleen publieke terrassen.
- In de viewer kun je per type vergunning (zaakCategorie, bv. Restaurant, Café, Alcoholvrij) terrassen uitvinken; de cijfers per buurt worden dan in de browser opnieuw berekend.

## Data verversen

Vanuit deze map (PowerShell):

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install requests geopandas pandas shapely pyogrio
.venv\Scripts\python data\raw\_download.py data\raw
.venv\Scripts\python scripts\bereken_buurten.py 2026-12-16
```

Het argument van `bereken_buurten.py` is de peildatum (vergunningen die daarvóór verlopen zijn, tellen niet mee). Pas zo nodig ook de footer in `index.html` aan.

## Lokaal draaien

```powershell
.venv\Scripts\python -m http.server 8000
```

Open daarna <http://localhost:8000>. Direct dubbelklikken op `index.html` werkt niet, omdat de browser dan de GeoJSON-bestanden niet mag laden.

## Bronnen

- Horeca exploitatievergunningen, Gebieden en BBGA: <https://api.data.amsterdam.nl/v1/> (gemeente Amsterdam)
- Achtergrondkaart: OpenFreeMap, © OpenStreetMap-bijdragers

## Nieuwe versie publiceren

GitHub Pages laat browsers bestanden tot 10 minuten bewaren. Verhoog bij elke update het versienummer op alle plekken tegelijk:
`version.json`, `var V` en de `?v=` achter css/js in `index.html`, en de `?v=` achter de databestanden in `js/app.js`.
Bezoekers met een oude pagina in hun cache worden dan automatisch naar de nieuwe versie doorgestuurd.
