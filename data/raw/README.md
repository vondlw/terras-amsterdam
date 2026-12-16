# Ruwe data – Terras GIS

Gedownload op **2026-12-16** van de DSO REST API van de gemeente Amsterdam (`https://api.data.amsterdam.nl/v1/`), alle pagina's gevolgd tot compleet.
Opnieuw downloaden: `python _download.py <doelmap>` (vereist `requests`).

Elke geolaag staat er twee keer:
- `*_wgs84.geojson` – EPSG:4326 / CRS84 (lon/lat), voor de webviewer
- `*_rd.geojson` – EPSG:28992 (RD New, meters), voor oppervlakteberekening en spatial join

## Bestanden

| Bestand | Bron (endpoint) | Records | Kernvelden |
|---|---|---|---|
| `horeca_exploitatievergunning_{wgs84,rd}.geojson` | `/v1/horeca/exploitatievergunning/?_format=geojson` | 4292 | `zaaknummer`, `zaaknaam`, `adres`, `postcode`, `zaakCategorie`, `statusVergunning`, `begindatum`, `einddatum`, **`terrasgeometrie`** (MultiPolygon in properties); feature-geometrie = `locatie` (Point) |
| `gebieden_buurten_{wgs84,rd}.geojson` | `/v1/gebieden/buurten/?_format=geojson` | 518 | **`code`** (bv. `AA01`), `naam`, `cbsCode` (`BU0363AA01`), `identificatie`, `ligtInWijkId`, `ligtInGgwgebiedId`, `eindGeldigheid` (alle null = actueel) |
| `gebieden_wijken_{wgs84,rd}.geojson` | `/v1/gebieden/wijken/?_format=geojson` | 110 | `code`, `naam`, `identificatie`, `ligtInStadsdeelId` |
| `gebieden_ggwgebieden_{wgs84,rd}.geojson` | `/v1/gebieden/ggwgebieden/?_format=geojson` | 25 | `code`, `naam` (gebiedsgerichtwerken-gebieden) |
| `gebieden_stadsdelen_{wgs84,rd}.geojson` | `/v1/gebieden/stadsdelen/?_format=geojson` | 9 | `code`, `naam` |
| `bbga_bevtotaal_all.{json,csv}` | `/v1/bbga/kerncijfers/?indicatorDefinitieId=BEVTOTAAL` | 16951 | `jaar`, `gebiedcode15` (= buurt/wijk/stadsdeel-code), `waarde` (inwoners) – alle jaren, alle gebiedsniveaus |
| `bbga_def_bevtotaal.json` | `/v1/bbga/indicatoren_definities/BEVTOTAAL/` | 1 | definitie: inwoners in BRP op 1 januari (bron BRP, O&S) |

## Aandachtspunten

- **Geen oppervlakteveld** in horeca: terras-m² moet berekend worden uit `terrasgeometrie` (gebruik het `_rd` bestand). 2407 van 4292 vergunningen hebben een terrasgeometrie; samen ±141.200 m² (mediaan 20 m², max 5.099 m²).
- **Geen buurtcode** op terrassen → spatial join nodig (terraspolygoon of `locatie`-punt in buurtpolygoon). 82 terrassen hebben geen `locatie`-punt; gebruik dan het zwaartepunt van de terrasgeometrie.
- 84 vergunningen hebben een `einddatum` vóór 2026-12-16; `statusVergunning` is 3887× "Verleend", 387× leeg.
- **BBGA**: meest recente jaar = **2026** (peildatum 1-1-2026). Alle 518 buurtcodes uit gebieden komen voor in BBGA 2026 (0 mismatches); som buurten = 941.873 = waarde `STAD`. 19 buurten hebben 0 inwoners, 62 minder dan 50 (let op bij m²/inwoner).
- BBGA bevat extra 4-tekencodes die geen buurt zijn (`GA01`…`GT24` = gebiedsgerichtwerken-gebieden, `STAD`, `ZX99`) – filter op de buurtcodes uit gebieden.
- Wijken (110), ggw-gebieden (25) en stadsdelen (9) matchen ook 100% met BBGA-codes.
