"""
build_data.py
=============
Converts the input data in a local clone of rolsmith/MIDAS-Madagascar into a
single JSON bundle (public/data/midas.json) for the browser visualiser.

Usage:
    python -I scripts/build_data.py <path-to-MIDAS-Madagascar-clone>

Standard library only. Reads:
    Data/Mada Admin 2/Admin_2_lat_lon.shp/.dbf   region boundaries (22 ADM2)
    Data/1985_MDG_GHSPop_totals_by_region.csv    1985 population per region
    Data/CEDA_SPEI_SSP2.csv, CEDA_SPEI_SSP5.csv  SPEI-6 monthly 1981-2085
    Data/GRMA_yield_{crop}_{SSP}.csv             yield factors 1985-2085
    Data/utility_layers_v1.csv                   ways of earning a living
    Data/survival_{SSP}.csv, fertility_{SSP}.csv national demography
and, from this repo:
    calibration/census/regional_population_1993_2018.csv
                                                 1985 population per region estimated
                                                 from the 1993 census (pop1985Census)
"""

import csv
import io
import json
import math
import os
import struct
import subprocess
import sys

SSPS = ["SSP2", "SSP5"]
CROPS = ["rice", "maize", "cassava"]


# ---------------------------------------------------------------- shapefile
def read_dbf(path):
    with open(path, "rb") as f:
        data = f.read()
    n_rec = struct.unpack("<I", data[4:8])[0]
    hdr_len, rec_len = struct.unpack("<HH", data[8:12])
    fields = []
    pos = 32
    while data[pos] != 0x0D:
        name = data[pos:pos + 11].split(b"\x00")[0].decode("latin-1")
        flen = data[pos + 16]
        fields.append((name, flen))
        pos += 32
    rows = []
    for i in range(n_rec):
        off = hdr_len + i * rec_len + 1  # skip deletion flag
        row = {}
        for name, flen in fields:
            row[name] = data[off:off + flen].decode("utf-8", "replace").strip()
            off += flen
        rows.append(row)
    return rows


def read_shp_polygons(path):
    """Return list (one per record) of list-of-rings, each ring [(x, y), ...]."""
    with open(path, "rb") as f:
        data = f.read()
    pos = 100
    out = []
    while pos < len(data):
        _, content_len = struct.unpack(">II", data[pos:pos + 8])
        pos += 8
        content = data[pos:pos + content_len * 2]
        pos += content_len * 2
        shape_type = struct.unpack("<i", content[0:4])[0]
        if shape_type not in (5, 15, 25):
            out.append([])
            continue
        num_parts, num_points = struct.unpack("<ii", content[36:44])
        parts = list(struct.unpack("<%di" % num_parts, content[44:44 + 4 * num_parts]))
        pts_off = 44 + 4 * num_parts
        pts = [struct.unpack("<dd", content[pts_off + 16 * i:pts_off + 16 * i + 16])
               for i in range(num_points)]
        parts.append(num_points)
        out.append([pts[parts[i]:parts[i + 1]] for i in range(num_parts)])
    return out


def ring_area(ring):
    a = 0.0
    for i in range(len(ring) - 1):
        a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return a / 2.0


def simplify(points, tol):
    """Douglas-Peucker (iterative)."""
    if len(points) < 4:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        s, e = stack.pop()
        (x1, y1), (x2, y2) = points[s], points[e]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy) or 1e-12
        best, idx = 0.0, -1
        for i in range(s + 1, e):
            x0, y0 = points[i]
            d = abs(dy * x0 - dx * y0 + x2 * y1 - y2 * x1) / norm
            if d > best:
                best, idx = d, i
        if best > tol and idx > 0:
            keep[idx] = True
            stack.append((s, idx))
            stack.append((idx, e))
    return [p for p, k in zip(points, keep) if k]


def shp_to_features(shp_path, dbf_path, tol=0.004):
    shapes = read_shp_polygons(shp_path)
    attrs = read_dbf(dbf_path)
    feats = []
    for rings, attr in zip(shapes, attrs):
        # Shapefile: outer rings clockwise (negative signed area), holes CCW.
        polys = []
        for ring in rings:
            # A closed ring starts and ends on the same point, which defeats
            # Douglas-Peucker; simplify the two halves separately.
            mid = len(ring) // 2
            r = simplify(ring[:mid + 1], tol)[:-1] + simplify(ring[mid:], tol)
            if len(r) < 4:
                continue
            r = [[round(x, 4), round(y, 4)] for x, y in r]
            # ADM2 regions have no holes worth keeping: treat every ring as an
            # outer ring, oriented counter-clockwise as GeoJSON prefers.
            if ring_area(r) < 0:
                r = r[::-1]
            polys.append([r])
        # drop tiny islets to keep the file small
        polys = [p for p in polys if abs(ring_area(p[0])) > 0.0005] or polys
        feats.append({"attrs": attr, "geometry": {"type": "MultiPolygon", "coordinates": polys}})
    return feats


# ---------------------------------------------------------------- csv helpers
ROLAND_BRANCH = "origin/Livestock_implementation"


def git_show(repo, branch, path):
    """Read a file from a branch of the clone without checking it out."""
    return subprocess.run(["git", "-C", repo, "show", "%s:%s" % (branch, path)],
                          check=True, capture_output=True, text=True, encoding="utf-8").stdout.lstrip("﻿")


def same_region(a, b):
    """Region names differ in spelling across files ("Atsimo Atsinanana" vs
    the shapefile's truncated "Atsimo-Atsinana"): compare letters only, allowing
    one to be a prefix of the other."""
    na = "".join(c for c in a.lower() if c.isalpha())
    nb = "".join(c for c in b.lower() if c.isalpha())
    return na.startswith(nb) or nb.startswith(na)


def parse_layers(rows):
    hdr = rows[0]
    layers = []
    for r in rows[1:]:
        if not r:
            continue
        d = dict(zip(hdr, r))

        def f(k, default=None):
            v = d.get(k, "")
            if v == "":
                return default
            try:
                return float(v)
            except ValueError:
                return v
        layers.append({
            "name": r[0],
            "meanUtility": f("mean_utility"),
            "agricultural": f("localOnly") == 1,
            "time": [f("timeQ%d" % q) for q in range(1, 5)],
            "income": [f("incomeQ%d" % q) for q in range(1, 5)],
            "durationMin": f("duration_min"),
            "accessCost": d["access_cost_param"] or None,
            "prereq": d["prereq"] or None,
            "nExpectedFrac": f("nExpected_frac"),
            "hardSlot": f("hard_slot") == 1,
            "restrictTo": None if d["restrict_to"] == "ALL" else d["restrict_to"].split("|"),
            "droughtMinYield": f("drought_min_yield"),
            "harvestMonth": f("drought_harvest_month"),
            "crop": d["grma_crop"] or None,
            "subsistenceFraction": f("subsistence_fraction", 0.0),
        })
    return layers


def read_csv(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        return list(csv.reader(f))


def num(v, nd):
    x = float(v)
    if x < -900 or math.isnan(x):
        return None
    return round(x, nd)


def main(repo):
    D = os.path.join(repo, "Data")

    # --- regions (population file is in shapefile / model order) -----------
    pop_rows = read_csv(os.path.join(D, "1985_MDG_GHSPop_totals_by_region.csv"))
    h = pop_rows[0]
    regions = []
    for r in pop_rows[1:]:
        regions.append({
            "name": r[h.index("NAME_2")],
            "province": r[h.index("NAME_1")],
            "pcode": r[h.index("ADM2_PCODE")],
            "lat": float(r[h.index("Latitude")]),
            "lon": float(r[h.index("Longitude")]),
            "pop1985": round(float(r[h.index("1985_pop")])),
        })
    names = [r["name"] for r in regions]

    # --- census-based 1985 estimate (RGPH 1993, see calibration/census) -----
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    with open(os.path.join(here, "calibration", "census", "regional_population_1993_2018.csv"),
              newline="", encoding="utf-8") as f:
        census = {r["region"]: int(r["est1985"]) for r in csv.DictReader(f)}
    missing = [n for n in names if n not in census]
    if missing:
        raise SystemExit("No census population for " + ", ".join(missing))
    for reg in regions:
        reg["pop1985Census"] = census[reg["name"]]

    # --- boundaries ---------------------------------------------------------
    feats = shp_to_features(os.path.join(D, "Mada Admin 2", "Admin_2_lat_lon.shp"),
                            os.path.join(D, "Mada Admin 2", "Admin_2_lat_lon.dbf"))
    by_pcode = {}
    for f in feats:
        pc = next((v for k, v in f["attrs"].items() if "PCODE" in k.upper() and v.startswith("MDG") and len(v) == 7), None)
        by_pcode[pc] = f
    geo = {"type": "FeatureCollection", "features": []}
    for i, reg in enumerate(regions):
        f = by_pcode.get(reg["pcode"])
        if f is None:
            raise SystemExit("No boundary for " + reg["pcode"] + "; DBF fields: " + str(feats[0]["attrs"]))
        geo["features"].append({"type": "Feature", "id": i,
                                "properties": {"id": i, "name": reg["name"]},
                                "geometry": f["geometry"]})

    # --- SPEI-6 monthly 1981-01 .. 2085-12 ----------------------------------
    spei = {}
    for ssp in SSPS:
        rows = read_csv(os.path.join(D, "CEDA_SPEI_%s.csv" % ssp))
        hdr = rows[0]
        first = hdr[1].split(":")[1]  # MM-YYYY
        last = hdr[-1].split(":")[1]
        lookup = {r[0]: r for r in rows[1:]}
        spei[ssp] = [[num(v, 2) for v in lookup[n][1:]] for n in names]
    spei_meta = {"first": first, "last": last, "observedUntil": "12-2022"}

    # --- GRMA yield factors 1985..2085 --------------------------------------
    yields = {}
    for ssp in SSPS:
        yields[ssp] = {}
        for crop in CROPS:
            rows = read_csv(os.path.join(D, "GRMA_yield_%s_%s.csv" % (crop, ssp)))
            lookup = {r[0]: r for r in rows[1:]}
            yields[ssp][crop] = [[num(v, 3) for v in lookup[n][1:]] for n in names]
    yield_first = int(rows[0][1][1:])

    # --- ways of earning a living --------------------------------------------
    layers = parse_layers(read_csv(os.path.join(D, "utility_layers_v1.csv")))

    # --- Roland's 2026 job table and census town-job capacity ---------------
    # Read from his Livestock_implementation branch with `git show`, so the
    # clone's working tree is never touched. See calibration/matlab_review.md.
    layers_2026 = parse_layers(list(csv.reader(io.StringIO(
        git_show(repo, ROLAND_BRANCH, "Data/utility_layers_v1.csv")))))
    cap_rows = list(csv.reader(io.StringIO(
        git_show(repo, ROLAND_BRANCH, "Data/nonag_capacity_by_region.csv"))))
    cap_hdr = cap_rows[0]
    town_capacity = {}
    for n in names:
        match = [r for r in cap_rows[1:] if same_region(r[0], n)]
        if len(match) != 1:
            raise SystemExit("capacity file: %d matches for region %r" % (len(match), n))
        d = dict(zip(cap_hdr, match[0]))
        town_capacity[n] = {k: float(d[k]) for k in ("nonag_frac", "unskilled1", "unskilled2", "skilled")}

    # --- national demography -------------------------------------------------
    demog = {}
    for ssp in SSPS:
        surv = read_csv(os.path.join(D, "survival_%s.csv" % ssp))[1:]
        fert = read_csv(os.path.join(D, "fertility_%s.csv" % ssp))[1:]
        years = sorted({int(r[0]) for r in surv})
        maxAges = sorted({int(r[1]) for r in surv})
        mort = {"years": years, "maxAge": maxAges,
                "male": [[None] * len(maxAges) for _ in years],
                "female": [[None] * len(maxAges) for _ in years]}
        for r in surv:
            yi, ai = years.index(int(r[0])), maxAges.index(int(r[1]))
            mort["male"][yi][ai] = round(float(r[2]), 5)
            mort["female"][yi][ai] = round(float(r[3]), 5)
        fyears = sorted({int(r[0]) for r in fert})
        groups = sorted({(int(r[1]), int(r[2])) for r in fert})
        births = [[0] * len(groups) for _ in fyears]
        for r in fert:
            births[fyears.index(int(r[0]))][groups.index((int(r[1]), int(r[2])))] = round(float(r[3]), 2)
        demog[ssp] = {"mortality": mort,
                      "fertility": {"years": fyears, "groups": groups, "birthsPer1000": births}}

    out = {
        "source": "Derived from rolsmith/MIDAS-Madagascar Data/ folder",
        "regions": regions,
        "boundaries": geo,
        "spei": {"meta": spei_meta, **spei},
        "yields": {"firstYear": yield_first, **yields},
        "layers": layers,
        "layersRoland2026": layers_2026,
        "townCapacity": {"source": "%s:Data/nonag_capacity_by_region.csv" % ROLAND_BRANCH, "byRegion": town_capacity},
        "demography": demog,
    }
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    dest = os.path.join(here, "public", "data", "midas.json")
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("wrote", dest, os.path.getsize(dest) // 1024, "KB")
    print("SPEI", spei_meta, "months:", len(spei["SSP2"][0]))
    print("polygons points:", sum(len(r) for ft in geo["features"] for p in ft["geometry"]["coordinates"] for r in p))


if __name__ == "__main__":
    main(sys.argv[1])
