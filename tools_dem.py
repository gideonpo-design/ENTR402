"""Sample USGS 3DEP elevations (EPQS, 1 m LiDAR-derived where available) on a grid → geo/um_dem.json."""
import json, math, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
S, N, W, E, STEP = 42.2522, 42.2648, -83.7505, -83.7395, 40.0
dlat = STEP / 111320; dlng = STEP / (111320 * math.cos(math.radians(42.258)))
lats = [S + i * dlat for i in range(int((N - S) / dlat) + 1)]
lngs = [W + j * dlng for j in range(int((E - W) / dlng) + 1)]
def q(ij):
    i, j = ij
    url = f"https://epqs.nationalmap.gov/v1/json?x={lngs[j]:.6f}&y={lats[i]:.6f}&units=Feet&wkid=4326&includeDate=true"
    for _ in range(3):
        try:
            r = json.load(urllib.request.urlopen(url, timeout=40))
            return ij, float(r["value"]), r.get("resolution"), (r.get("attributes") or {}).get("AcquisitionDate")
        except Exception:
            pass
    return ij, None, None, None
grid = [[None] * len(lngs) for _ in lats]; meta = {}
with ThreadPoolExecutor(24) as ex:
    for (i, j), v, res, acq in ex.map(q, [(i, j) for i in range(len(lats)) for j in range(len(lngs))]):
        grid[i][j] = v
        if res: meta = {"resolution_m": res, "acquired": acq}
json.dump({"source": "USGS 3DEP via EPQS (epqs.nationalmap.gov)", "units": "ft", "step_m": STEP, "south": S, "west": W,
           "dlat": dlat, "dlng": dlng, "rows": len(lats), "cols": len(lngs), "grid": grid, **meta}, open("geo/um_dem.json", "w"))
print("done", len(lats), len(lngs), sum(v is None for r in grid for v in r), "missing", meta)
