"""Per-zone terrain from USGS 3DEP (EPQS point service, 1 m LiDAR-derived DEM where available).

For every zone polygon built by seed.build_um() this samples elevations on a regular grid inside the
polygon, fits a plane (least squares) to get mean grade % and aspect, and compares the zone's mean
elevation with the surrounding 40 m grid (geo/um_dem.json, from tools_dem.py) to flag low spots that
collect runoff (topographic position index). Writes geo/um_zone_terrain.json, which the seed reads.

Run (network needed once):  python3 tools_dem.py && python3 tools_terrain.py
"""
import json
import math
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import seed

ROOT = os.path.dirname(os.path.abspath(__file__))
P, Q = seed._geo()
MAX_PTS = 24


def pip(pt, poly):
    x, y = pt
    ins = False
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            ins = not ins
    return ins


def sample_points(poly):
    xs, ys = [p[0] for p in poly], [p[1] for p in poly]
    area = seed._poly_area(poly)
    step = max(6.0, math.sqrt(area / MAX_PTS))
    pts = []
    y = min(ys) + step / 2
    while y < max(ys):
        x = min(xs) + step / 2
        while x < max(xs):
            if pip((x, y), poly):
                pts.append((x, y))
            x += step
        y += step
    if len(pts) < 4:  # tiny polygon: centroid + 4 points 4 m away
        c = seed._cen(poly)
        pts = [c] + [(c[0] + dx, c[1] + dy) for dx, dy in ((4, 0), (-4, 0), (0, 4), (0, -4))]
    return pts[: MAX_PTS * 2], step


def epqs(xy):
    lat, lng = P(*xy)
    url = f"https://epqs.nationalmap.gov/v1/json?x={lng:.7f}&y={lat:.7f}&units=Feet&wkid=4326"
    for _ in range(4):
        try:
            return float(json.load(urllib.request.urlopen(url, timeout=40))["value"])
        except Exception:
            pass
    return None


def plane(pts):
    """z = a x + b y + c by least squares; returns (a, b) in ft per metre."""
    n = len(pts)
    sx = sum(p[0] for p in pts); sy = sum(p[1] for p in pts); sz = sum(p[2] for p in pts)
    mx, my, mz = sx / n, sy / n, sz / n
    sxx = sum((p[0] - mx) ** 2 for p in pts); syy = sum((p[1] - my) ** 2 for p in pts)
    sxy = sum((p[0] - mx) * (p[1] - my) for p in pts)
    sxz = sum((p[0] - mx) * (p[2] - mz) for p in pts); syz = sum((p[1] - my) * (p[2] - mz) for p in pts)
    det = sxx * syy - sxy * sxy or 1e-9
    return (sxz * syy - syz * sxy) / det, (syz * sxx - sxz * sxy) / det


def grid_mean_around(dem, xy, radius_m=120):
    lat, lng = P(*xy)
    vals = []
    for i in range(dem["rows"]):
        for j in range(dem["cols"]):
            v = dem["grid"][i][j]
            if v is None:
                continue
            glat, glng = dem["south"] + i * dem["dlat"], dem["west"] + j * dem["dlng"]
            d = math.hypot((glat - lat) * 111320, (glng - lng) * 111320 * math.cos(math.radians(lat)))
            if d <= radius_m:
                vals.append(v)
    return sum(vals) / len(vals) if vals else None


def main():
    holes, zones, _ = seed.build_um()
    dem = json.load(open(os.path.join(ROOT, "geo", "um_dem.json")))
    jobs, meta = [], {}
    for z in zones:
        poly = [Q(p) for p in z["poly"]]
        pts, step = sample_points(poly)
        meta[z["id"]] = (pts, step)
        jobs += [(z["id"], k, p) for k, p in enumerate(pts)]
    print(len(zones), "zones,", len(jobs), "elevation samples")
    with ThreadPoolExecutor(24) as ex:
        elev = list(ex.map(lambda j: epqs(j[2]), jobs))
    by = {}
    for (zid, _, p), e in zip(jobs, elev):
        if e is not None:
            by.setdefault(zid, []).append((p[0], p[1], e))
    out = {}
    for zid, pts in by.items():
        a, b = plane(pts)
        grade = math.hypot(a, b) / 3.28084 * 100  # ft per m → rise/run %
        aspect = (math.degrees(math.atan2(-a, -b)) + 360) % 360  # downhill direction, 0 = north
        mean = sum(p[2] for p in pts) / len(pts)
        rel = grid_mean_around(dem, seed._cen([(p[0], p[1]) for p in pts]))
        tpi = mean - rel if rel is not None else None
        relief = max(p[2] for p in pts) - min(p[2] for p in pts)
        out[zid] = {"slope_pct": round(grade, 1), "aspect_deg": round(aspect), "elev_ft": round(mean, 1),
                    "relief_ft": round(relief, 1), "tpi_ft": round(tpi, 1) if tpi is not None else None,
                    "low_spot": bool(tpi is not None and tpi < -3.0), "n": len(pts), "spacing_m": round(meta[zid][1], 1)}
    json.dump({"source": "USGS 3DEP 1 m DEM via EPQS (epqs.nationalmap.gov); plane fit per zone; TPI vs 120 m neighbourhood of 40 m grid",
               "acquired": dem.get("acquired"), "resolution_m": dem.get("resolution_m"), "zones": out},
              open(os.path.join(ROOT, "geo", "um_zone_terrain.json"), "w"), indent=0)
    s = sorted(out.items(), key=lambda kv: -kv[1]["slope_pct"])
    print("steepest:", [(k, v["slope_pct"]) for k, v in s[:8]])
    print("low spots:", [k for k, v in out.items() if v["low_spot"]])
    print("missing:", [z["id"] for z in zones if z["id"] not in out])


if __name__ == "__main__":
    main()
