"""Bereken m2 terras per inwoner per buurt (Amsterdam).

Gebruik:  .venv/Scripts/python scripts/bereken_buurten.py [PEILDATUM]
Invoer:   data/raw/  (zie data/raw/README.md)
Uitvoer:  data/processed/buurten_terras_wgs84.geojson, buurten_terras.csv,
          terrassen_wgs84.geojson, samenvatting.json

Keuzes:
- Terrassen: vergunningen met terrasgeometrie; einddatum < PEILDATUM eruit;
  lege statusVergunning blijft erin (alle overige statussen ook).
- Vergunningen in data/uitsluitingen.csv (kolom id) tellen niet mee
  (bv. geen publiek terras).
- Oppervlakte: make_valid(terrasgeometrie), area in RD New (EPSG:28992).
- Buurt: representative_point van het terras binnen buurtpolygoon;
  zo niet gevonden, dan het locatie-punt.
- Inwoners: BBGA BEVTOTAAL, jaar 2026 (gebieden.code = bbga.gebiedcode15).
- m2_per_inwoner = null (n.v.t.) bij < 100 inwoners; terras_m2 blijft.
- Per terras 'biertje' (alcohol toegestaan), zie alcohol_toegestaan(); de viewer
  filtert daarop (standaard aan). De buurtbestanden bevatten ALLE terrassen.
"""
import json
import re
import sys
from pathlib import Path

import geopandas as gpd
import pandas as pd
from shapely import make_valid
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data" / "raw", ROOT / "data" / "processed"
OUT.mkdir(parents=True, exist_ok=True)
PEILDATUM = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16"
JAAR = 2026
MIN_INW = 100
RD, WGS = "EPSG:28992", "EPSG:4326"


# Mag er alcohol geschonken worden? (Horeca 1 = alcoholvrije / fastservice-horeca: nee)
# De vergunningsdata heeft geen apart alcoholveld; we leiden het af uit zaakCategorie,
# en bij categorie 'Onbekend' uit zaakSpecificatie.
GEEN_ALCOHOL_CATEGORIE = {"Alcoholvrij", "Fastfood", "Coffeeshop"}
GEEN_ALCOHOL_SPECIFICATIE = {"Lunchroom", "Snackbar", "Fastfood", "Fastfood restaurant", "Grillroom",
                             "IJssalon", "Tearoom", "Coffeeshop", "Broodjeszaak", "Koffiehuis",
                             "Afhaalrestaurant", "Cafetaria"}


def alcohol_toegestaan(categorie, specificatie):
    if categorie in GEEN_ALCOHOL_CATEGORIE:
        return False
    if categorie == "Onbekend" and specificatie in GEEN_ALCOHOL_SPECIFICATIE:
        return False
    return True


# Publiek toegankelijk? Niet-publiek = terras van een vereniging/club of besloten sociëteit:
# - categorie Sociëteit
# - Additionele horeca met specificatie Kantine of Clubgebouw (sportkantines, clubhuizen)
# - Additionele horeca waarvan de naam op een vereniging/club wijst
# Twijfelgevallen (buurthuizen, theater-/museumfoyers, zalenverhuur) tellen als publiek.
# Handmatige uitzonderingen: data/uitsluitingen.csv.
NIET_PUBLIEK_SPECIFICATIE = {"Kantine", "Clubgebouw"}
NIET_PUBLIEK_NAAM = re.compile(r"vereniging|verening|\bclub\b|clubhuis|\bf\.?c\.?\b|\ba\.?f\.?c\.?\b|\bv\.?v\.?\b", re.I)


def publiek_toegankelijk(categorie, specificatie, naam):
    if categorie == "Sociëteit":
        return False
    if categorie == "Additionele horeca":
        if specificatie in NIET_PUBLIEK_SPECIFICATIE or NIET_PUBLIEK_NAAM.search(naam or ""):
            return False
    return True


def load(name):
    return json.loads((RAW / name).read_text(encoding="utf-8"))


# ---------- terrassen
rows = []
for f in load("horeca_exploitatievergunning_rd.geojson")["features"]:
    p = f["properties"]
    tg = p.get("terrasgeometrie")
    if not tg:
        continue
    rows.append({
        "id": p["id"], "zaaknummer": p["zaaknummer"], "naam": p["zaaknaam"], "adres": p["adres"],
        "categorie": p["zaakCategorie"], "specificatie": p["zaakSpecificatie"],
        "biertje": alcohol_toegestaan(p["zaakCategorie"], p["zaakSpecificatie"]),
        "publiek": publiek_toegankelijk(p["zaakCategorie"], p["zaakSpecificatie"], p["zaakNaam"] if "zaakNaam" in p else p["zaaknaam"]),
        "status": p["statusVergunning"],
        "begindatum": p["begindatum"], "einddatum": p["einddatum"],
        "geometry": make_valid(shape(tg)),
        "locatie": shape(f["geometry"]) if f["geometry"] else None,
    })
t = gpd.GeoDataFrame(rows, geometry="geometry", crs=RD)
n_met_geom = len(t)

# handmatige uitsluitingen (bv. geen publiek terras): data/uitsluitingen.csv, kolom 'id'
uitsl_file = ROOT / "data" / "uitsluitingen.csv"
uitsl = pd.read_csv(uitsl_file, sep=";", dtype={"id": "int64"}) if uitsl_file.exists() else pd.DataFrame(columns=["id"])
is_uitgesloten = t["id"].isin(uitsl["id"])
n_uitgesloten = int(is_uitgesloten.sum())
t = t[~is_uitgesloten].copy()
verlopen = t["einddatum"].notna() & (t["einddatum"] < PEILDATUM)
t = t[~verlopen].copy()
t["area_m2"] = t.geometry.area
n_nul = int((t["area_m2"] <= 0).sum())
t = t[t["area_m2"] > 0].copy()

# ---------- buurten + wijk/stadsdeel namen
b = gpd.read_file(RAW / "gebieden_buurten_rd.geojson").set_crs(RD, allow_override=True)
w = gpd.read_file(RAW / "gebieden_wijken_rd.geojson")[["identificatie", "code", "naam", "ligtInStadsdeelId"]]
s = gpd.read_file(RAW / "gebieden_stadsdelen_rd.geojson")[["identificatie", "code", "naam"]]
w = w.rename(columns={"identificatie": "ligtInWijkId", "code": "wijkcode", "naam": "wijknaam"})
s = s.rename(columns={"identificatie": "ligtInStadsdeelId", "code": "stadsdeelcode", "naam": "stadsdeelnaam"})
b = b[["code", "naam", "ligtInWijkId", "geometry"]].rename(columns={"code": "buurtcode", "naam": "buurtnaam"})
b = b.merge(w, on="ligtInWijkId", how="left").merge(s, on="ligtInStadsdeelId", how="left")
b = b.drop(columns=["ligtInWijkId", "ligtInStadsdeelId"])

# ---------- spatial join: representative_point, fallback locatie
pts = gpd.GeoDataFrame({"id": t["id"].values}, geometry=t.geometry.representative_point().values, crs=RD)
j = gpd.sjoin(pts, b[["buurtcode", "geometry"]], how="left", predicate="within").drop_duplicates("id")
code = dict(zip(j["id"], j["buurtcode"]))
t["buurtcode"] = t["id"].map(code)
t["koppeling"] = t["buurtcode"].notna().map({True: "terras", False: None})
miss = t["buurtcode"].isna() & t["locatie"].notna()
n_fallback = 0
if miss.any():
    lp = gpd.GeoDataFrame({"id": t.loc[miss, "id"].values}, geometry=list(t.loc[miss, "locatie"]), crs=RD)
    jl = gpd.sjoin(lp, b[["buurtcode", "geometry"]], how="left", predicate="within").drop_duplicates("id")
    lc = dict(zip(jl["id"], jl["buurtcode"]))
    fill = t.loc[miss, "id"].map(lc)
    t.loc[miss, "buurtcode"] = fill
    t.loc[miss & t["buurtcode"].notna(), "koppeling"] = "locatie"
    n_fallback = int(fill.notna().sum())
n_unmatched = int(t["buurtcode"].isna().sum())
t = t.merge(b[["buurtcode", "buurtnaam"]], on="buurtcode", how="left")

# ---------- inwoners
bb = pd.DataFrame(load("bbga_bevtotaal_all.json"))
inw = bb[bb["jaar"] == JAAR].set_index("gebiedcode15")["waarde"]

# ---------- aggregatie per buurt
agg = t.dropna(subset=["buurtcode"]).groupby("buurtcode").agg(
    terras_m2=("area_m2", "sum"), aantal_terrassen=("id", "count"))
b = b.merge(agg, left_on="buurtcode", right_index=True, how="left")
b["terras_m2"] = b["terras_m2"].fillna(0).round(1)
b["aantal_terrassen"] = b["aantal_terrassen"].fillna(0).astype(int)
b["inwoners"] = b["buurtcode"].map(inw).astype("Int64")
b["inwoners_jaar"] = JAAR
ok = b["inwoners"].fillna(0) >= MIN_INW
b["m2_per_inwoner"] = (b["terras_m2"] / b["inwoners"].astype(float)).where(ok).round(4)
b["m2_per_1000_inwoners"] = (b["m2_per_inwoner"] * 1000).round(1)
b["status"] = ok.map({True: "waarde", False: f"n.v.t. (< {MIN_INW} inwoners)"})
cols = ["buurtcode", "buurtnaam", "wijkcode", "wijknaam", "stadsdeelcode", "stadsdeelnaam", "inwoners",
        "inwoners_jaar", "aantal_terrassen", "terras_m2", "m2_per_inwoner", "m2_per_1000_inwoners", "status"]
b = b[cols + ["geometry"]].sort_values("buurtcode")

# ---------- schrijven
b.drop(columns="geometry").to_csv(OUT / "buurten_terras.csv", index=False, sep=";", encoding="utf-8-sig")
bw = b.to_crs(WGS)
f_b = OUT / "buurten_terras_wgs84.geojson"
bw.to_file(f_b, driver="GeoJSON", COORDINATE_PRECISION=6)
simplified = False
if f_b.stat().st_size > 5_000_000:
    b2 = b.copy(); b2["geometry"] = b2.geometry.simplify(1.0, preserve_topology=True)
    b2.to_crs(WGS).to_file(f_b, driver="GeoJSON", COORDINATE_PRECISION=6)
    simplified = True
tw = t.drop(columns=["locatie"]).copy()
tw["area_m2"] = tw["area_m2"].round(1)
tw = gpd.GeoDataFrame(tw, geometry="geometry", crs=RD).to_crs(WGS)
f_t = OUT / "terrassen_wgs84.geojson"
tw.to_file(f_t, driver="GeoJSON", COORDINATE_PRECISION=7)

# ---------- samenvatting
v = b[b["status"] == "waarde"]
tot_inw = int(b["inwoners"].fillna(0).sum())
q = v["m2_per_inwoner"].quantile([0, .1, .2, .25, .4, .5, .6, .75, .8, .9, .95, 1]).round(4)
sam = {
    "peildatum": PEILDATUM, "bbga_jaar": JAAR,
    "terrassen_met_geometrie": n_met_geom, "verlopen_uitgesloten": int(verlopen.sum()),
    "nul_oppervlak_uitgesloten": n_nul,
    "handmatig_uitgesloten": n_uitgesloten, "terrassen_gebruikt": len(t),
    "terrassen_zonder_alcohol": int((~t["biertje"]).sum()),
    "terrassen_niet_publiek": int((~t["publiek"]).sum()),
    "m2_niet_publiek": round(float(t.loc[~t["publiek"], "area_m2"].sum()), 1),
    "m2_zonder_alcohol": round(float(t.loc[~t["biertje"], "area_m2"].sum()), 1),
    "via_locatie_gekoppeld": n_fallback, "niet_gekoppeld": n_unmatched,
    "totaal_m2": round(float(t["area_m2"].sum()), 1),
    "totaal_m2_gekoppeld": round(float(b["terras_m2"].sum()), 1),
    "inwoners_totaal": tot_inw,
    "stad_m2_per_inwoner": round(float(b["terras_m2"].sum()) / tot_inw, 4),
    "buurten": len(b), "buurten_met_waarde": len(v), "buurten_nvt": int((b["status"] != "waarde").sum()),
    "buurten_met_waarde_zonder_terras": int((v["terras_m2"] == 0).sum()),
    "quantielen_m2_per_inwoner": {str(k): float(x) for k, x in q.items()},
    "top10": v.nlargest(10, "m2_per_inwoner")[["buurtcode", "buurtnaam", "stadsdeelnaam", "inwoners", "terras_m2", "m2_per_inwoner"]].to_dict("records"),
    "bottom5_met_terras": v[v["terras_m2"] > 0].nsmallest(5, "m2_per_inwoner")[["buurtcode", "buurtnaam", "stadsdeelnaam", "inwoners", "terras_m2", "m2_per_inwoner"]].to_dict("records"),
    "geometrie_vereenvoudigd": simplified,
    "bestanden_bytes": {p.name: p.stat().st_size for p in [f_b, OUT / "buurten_terras.csv", f_t]},
}
(OUT / "samenvatting.json").write_text(json.dumps(sam, ensure_ascii=False, indent=1, default=int), encoding="utf-8")
print(json.dumps(sam, ensure_ascii=False, indent=1, default=int))
