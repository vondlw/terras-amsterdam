import json, sys, time, csv
from pathlib import Path
import requests

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
BASE = "https://api.data.amsterdam.nl/v1"
S = requests.Session()
S.headers["User-Agent"] = "terras-gis-download/1.0"


def get(url, headers=None):
    for i in range(5):
        try:
            r = S.get(url, headers=headers, timeout=120)
            r.raise_for_status()
            return r.json()
        except Exception as e:
            print("retry", i, url, e)
            time.sleep(2 * (i + 1))
    raise RuntimeError(url)


def geojson(path, crs, extra=""):
    url = f"{BASE}/{path}/?_format=geojson&_pageSize=1000{extra}"
    hdr = {"Accept-Crs": crs}
    feats, crsobj = [], None
    while url:
        d = get(url, hdr)
        crsobj = crsobj or d.get("crs")
        feats += d["features"]
        url = next((l["href"] for l in d.get("_links", []) if l.get("rel") == "next"), None)
    return {"type": "FeatureCollection", "crs": crsobj, "features": feats}


def jsonlist(path, key, extra=""):
    url = f"{BASE}/{path}/?_format=json&_pageSize=5000{extra}"
    rows = []
    while url:
        d = get(url)
        rows += d["_embedded"][key]
        url = d["_links"].get("next", {}).get("href")
    for r in rows:
        r.pop("_links", None)
    return rows


counts = {}
for path, name in [("horeca/exploitatievergunning", "horeca_exploitatievergunning"),
                   ("gebieden/buurten", "gebieden_buurten"),
                   ("gebieden/wijken", "gebieden_wijken"),
                   ("gebieden/ggwgebieden", "gebieden_ggwgebieden"),
                   ("gebieden/stadsdelen", "gebieden_stadsdelen")]:
    for crs, suf in [("EPSG:4326", "wgs84"), ("EPSG:28992", "rd")]:
        fc = geojson(path, crs)
        f = OUT / f"{name}_{suf}.geojson"
        f.write_text(json.dumps(fc, ensure_ascii=False), encoding="utf-8")
        counts[f.name] = len(fc["features"])
        print(f.name, len(fc["features"]))

# BBGA: BEVTOTAAL all years, all gebieden
rows = jsonlist("bbga/kerncijfers", "kerncijfers", "&indicatorDefinitieId=BEVTOTAAL")
(OUT / "bbga_bevtotaal_all.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
with open(OUT / "bbga_bevtotaal_all.csv", "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, fieldnames=["jaar", "gebiedcode15", "waarde", "indicatorDefinitieId", "id"])
    w.writeheader()
    for r in rows:
        w.writerow({k: r.get(k) for k in w.fieldnames})
counts["bbga_bevtotaal_all.csv"] = len(rows)
d = get(f"{BASE}/bbga/indicatoren_definities/BEVTOTAAL/")
d.pop("_links", None)
(OUT / "bbga_def_bevtotaal.json").write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
print("bbga rows", len(rows))
(OUT / "_counts.json").write_text(json.dumps(counts, indent=1))
