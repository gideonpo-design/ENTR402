"""Convert an Overpass JSON export of golf features into geo/um_osm.json.
Source: OpenStreetMap contributors (ODbL). Re-run: python3 tools_osm.py <overpass.json>"""
import json, math, sys

def pip(pt, poly):
    x, y = pt; ins = False
    for i in range(len(poly)):
        x1, y1 = poly[i]; x2, y2 = poly[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: ins = not ins
    return ins

def cen(poly):
    return [sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly)]

def dist(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))

def seg_dist(p, a, b):
    k = math.cos(math.radians(p[0]))
    P, A, B = [(q[1] * k, q[0]) for q in (p, a, b)]
    dx, dy = B[0] - A[0], B[1] - A[1]
    t = max(0, min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / (dx * dx + dy * dy or 1)))
    return math.hypot(P[0] - A[0] - t * dx, P[1] - A[1] - t * dy) * 111320

d = json.load(open(sys.argv[1]))
geom = lambda e: [[round(g["lat"], 7), round(g["lon"], 7)] for g in e.get("geometry", []) if g]
course = next(e for e in d["elements"] if e.get("tags", {}).get("name") == "University of Michigan Golf Course")
bnd = geom(course)
inside = lambda poly: pip(cen(poly), bnd)
holes = []
for e in d["elements"]:
    t = e.get("tags", {})
    if t.get("golf") == "hole":
        holes.append({"number": int(t["ref"]), "par": int(t.get("par", 4)), "line": geom(e), "osm_id": e["id"]})
holes.sort(key=lambda h: h["number"])
out = {"source": "© OpenStreetMap contributors (ODbL) — Overpass export", "boundary": bnd, "holes": holes,
       "greens": [], "tees": [], "fairways": [], "bunkers": [], "water": [], "cartpaths": [], "pins": []}

def near_hole(pt, which):
    if which == "green":
        return min(holes, key=lambda h: dist(pt, h["line"][-1]))["number"]
    if which == "tee":
        return min(holes, key=lambda h: dist(pt, h["line"][0]))["number"]
    return min(holes, key=lambda h: min(seg_dist(pt, h["line"][i], h["line"][i + 1]) for i in range(len(h["line"]) - 1)))["number"]

for e in d["elements"]:
    t = e.get("tags", {}); g = t.get("golf")
    polys = []
    if e["type"] == "way":
        polys = [geom(e)]
    elif e["type"] == "relation":
        polys = [[[round(p["lat"], 7), round(p["lon"], 7)] for p in m.get("geometry", [])] for m in e.get("members", []) if m.get("role") == "outer"]
    polys = [p for p in polys if len(p) > 2]
    if g == "pin" and e["type"] == "node":
        pt = [e["lat"], e["lon"]]
        if pip(pt, bnd): out["pins"].append({"hole": near_hole(pt, "green"), "pt": pt})
        continue
    if g == "cartpath":
        ln = geom(e)
        if ln and pip(ln[0], bnd): out["cartpaths"].append(ln)
        continue
    for p in polys:
        if not inside(p): continue
        c = cen(p)
        if g == "green": out["greens"].append({"hole": near_hole(c, "green"), "poly": p})
        elif g == "tee": out["tees"].append({"hole": near_hole(c, "tee"), "poly": p})
        elif g == "fairway": out["fairways"].append({"hole": near_hole(c, "fw"), "poly": p})
        elif g == "bunker": out["bunkers"].append(p)
        elif g == "water_hazard": out["water"].append(p)
# keep only the green closest to each hole end (others = practice greens)
best = {}
for gr in out["greens"]:
    h = holes[gr["hole"] - 1]; dd = dist(cen(gr["poly"]), h["line"][-1])
    if dd < 45 and (gr["hole"] not in best or dd < best[gr["hole"]][0]): best[gr["hole"]] = (dd, gr)
practice = [gr["poly"] for gr in out["greens"] if all(gr is not b[1] for b in best.values())]
out["greens"] = [b[1] for b in sorted(best.values(), key=lambda x: x[1]["hole"])]
out["practice_greens"] = practice
json.dump(out, open("geo/um_osm.json", "w"))
print({k: len(v) for k, v in out.items() if isinstance(v, list)})
print("holes missing green:", [h["number"] for h in holes if h["number"] not in best])
print("fairways per hole:", sorted({f["hole"] for f in out["fairways"]}))
