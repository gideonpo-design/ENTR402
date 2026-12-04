"""Course geometry for the searchable courses (not U-M) from OpenStreetMap downloads.

Source: © OpenStreetMap contributors (ODbL). For each course, download its area with the OSM API
(api.openstreetmap.org/api/0.6/map?bbox=...) to <dir>/<id>.osm, then run:
    python3 tools_osm_courses.py <dir>
It writes geo/<id>_osm.json (same shape as geo/um_osm.json) and prints a check for every course.
Holes come from golf=hole ways; greens, tees and fairways from OSM polygons near each hole.
Nothing is inferred from imagery: a course whose holes are not mapped in OSM gets no holes."""
import json, math, os, re, sys, xml.etree.ElementTree as ET

# which OSM feature is the course, and which holes belong to it when a site has several courses
SPEC = {
    "arcadia":       {"course": ("way", "293247442")},
    "augusta":       {"course": ("way", "871993734"), "pick": "longest"},                          # the par-3 course shares numbers 1-9
    "bethpage":      {"course": ("way", "29468839"), "ref": r"^Black - (\d+)$"},
    "crystal":       {"course": ("way", "293247450")},
    "huron-hills":   {"course": ("way", "128640271")},
    "leslie":        {"course": ("relation", "3534224")},
    "muirfield":     {"course": ("relation", "337418")},
    "oakland-hills": {"course": ("relation", "14059170"), "exclude": [("way", "1053337533")]},   # South course; North course excluded
    "pebble":        {"course": ("relation", "3741806"), "exclude": [("way", "1065983050")]},    # OSM names it "Us open" (wikidata: Pebble Beach Golf Links); The Hay excluded
    "pinehurst":     {"course": ("way", "1358696570"), "ref": r"^(\d+) - #2$"},
    "radrick":       {"course": ("way", "116041117")},
    "sawgrass":      {"course": ("relation", "1783123"), "name": r"^Stadium (\d+)$"},
    "torrey":        {"course": ("relation", "21909524")},
    "whistling":     {"course": ("way", "205111637"), "pick": "lakeside"},                       # Straits (along Lake Michigan), not Irish
}


def dist(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def pip(pt, poly):
    x, y = pt; ins = False
    for i in range(len(poly)):
        x1, y1 = poly[i]; x2, y2 = poly[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: ins = not ins
    return ins


def cen(poly):
    return [sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly)]


def seg_dist(p, a, b):
    k = math.cos(math.radians(p[0]))
    P, A, B = [(q[1] * k, q[0]) for q in (p, a, b)]
    dx, dy = B[0] - A[0], B[1] - A[1]
    t = max(0, min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / (dx * dx + dy * dy or 1)))
    return math.hypot(P[0] - A[0] - t * dx, P[1] - A[1] - t * dy) * 111320


class OSM:
    def __init__(self, path):
        x = ET.parse(path).getroot()
        self.nodes = {n.get("id"): (float(n.get("lat")), float(n.get("lon"))) for n in x.iter("node") if n.get("lat")}
        self.node_tags = {n.get("id"): self.tags(n) for n in x.iter("node") if n.find("tag") is not None}
        self.ways = {w.get("id"): w for w in x.iter("way")}
        self.rels = {r.get("id"): r for r in x.iter("relation")}

    @staticmethod
    def tags(e):
        return {t.get("k"): t.get("v") for t in e.findall("tag")}

    def line(self, w):
        return [[round(self.nodes[n.get("ref")][0], 7), round(self.nodes[n.get("ref")][1], 7)] for n in w.findall("nd") if n.get("ref") in self.nodes]

    def rings(self, kind, id_):
        """Outer rings of a closed way or multipolygon relation (way pieces joined end to end)."""
        if kind == "way":
            return [self.line(self.ways[id_])]
        parts = [self.line(self.ways[m.get("ref")]) for m in self.rels[id_].findall("member")
                 if m.get("type") == "way" and m.get("role") in ("outer", "") and m.get("ref") in self.ways]
        parts = [p for p in parts if len(p) > 1]
        rings = []
        while parts:
            ring = parts.pop(0)
            while ring[0] != ring[-1]:
                nxt = next((p for p in parts if p[0] == ring[-1] or p[-1] == ring[-1]), None)
                if nxt is None: break
                parts.remove(nxt)
                ring += (nxt if nxt[0] == ring[-1] else nxt[::-1])[1:]
            if len(ring) > 3: rings.append(ring)
        return rings

    def polys(self, golf):
        """Polygons tagged golf=<golf> (closed ways and multipolygons)."""
        out = []
        for w in self.ways.values():
            t = self.tags(w)
            if t.get("golf") == golf:
                p = self.line(w)
                if len(p) > 3 and p[0] == p[-1]: out.append(p)
        for r in self.rels.values():
            if self.tags(r).get("golf") == golf: out += self.rings("relation", r.get("id"))
        return out


def chain_pick(cands, side):
    """Two courses share a site: follow each 18-hole route (green of n to tee of n+1), keep the one on <side>."""
    routes = []
    for start in cands.get(1, []):
        route = [start]
        for n in range(2, 19):
            opts = cands.get(n, [])
            if not opts: break
            route.append(min(opts, key=lambda h: dist(route[-1]["line"][-1], h["line"][0])))
        routes.append(route)
    if side == "longest":  # the full course, not a par-3 course sharing the site
        return max(routes, key=lambda r: sum(dist(h["line"][i], h["line"][i + 1]) for h in r for i in range(len(h["line"]) - 1)))
    if side == "lakeside":  # Lake Michigan is to the east: the route with the larger mean longitude
        return max(routes, key=lambda r: sum(p[1] for h in r for p in h["line"]) / sum(len(h["line"]) for h in r))
    raise ValueError(side)


def build(cid, osm):
    sp = SPEC[cid]
    bnd = osm.rings(*sp["course"])
    excl = [r for e in sp.get("exclude", []) for r in osm.rings(*e)]
    inside = lambda pt: any(pip(pt, r) for r in bnd) and not any(pip(pt, r) for r in excl)
    cands = {}
    for w in osm.ways.values():
        t = osm.tags(w)
        if t.get("golf") != "hole": continue
        line = osm.line(w)
        if len(line) < 2: continue
        if "ref" in sp:
            m = re.match(sp["ref"], t.get("ref", "")); n = m and int(m.group(1))
        elif "name" in sp:
            m = re.match(sp["name"], t.get("name", "")); n = m and int(m.group(1))
        else:
            n = int(t["ref"]) if t.get("ref", "").isdigit() else None
            if n and not any(inside(p) for p in line): n = None
        if not n or not 1 <= n <= 18: continue
        try: par = int(t.get("par", "4"))
        except ValueError: par = 4
        cands.setdefault(n, []).append({"number": n, "par": par, "line": line, "osm_id": int(w.get("id"))})
    if sp.get("pick"):
        holes = chain_pick(cands, sp["pick"])
    else:
        holes = [min(v, key=lambda h: h["osm_id"]) if len(v) > 1 else v[0] for n, v in sorted(cands.items())]
        dup = [n for n, v in cands.items() if len(v) > 1]
        if dup: print(f"  {cid}: more than one hole tagged {dup}; kept the oldest OSM way")
    holes.sort(key=lambda h: h["number"])
    # the course outline also covers the holes we picked, even where OSM's outline is drawn short
    near = lambda pt, lim=80: any(seg_dist(pt, h["line"][i], h["line"][i + 1]) < lim for h in holes for i in range(len(h["line"]) - 1))

    def nearest(pt, which):
        if which == "green": return min(holes, key=lambda h: dist(pt, h["line"][-1]))
        if which == "tee": return min(holes, key=lambda h: dist(pt, h["line"][0]))
        return min(holes, key=lambda h: min(seg_dist(pt, h["line"][i], h["line"][i + 1]) for i in range(len(h["line"]) - 1)))

    out = {"source": "© OpenStreetMap contributors (ODbL) — OSM API download", "course_osm": "/".join(sp["course"]),
           "boundary": max(bnd, key=len) if bnd else [], "holes": holes, "greens": [], "tees": [], "fairways": [], "bunkers": [], "water": []}
    if not holes: return out
    best = {}
    for p in osm.polys("green"):
        c = cen(p); h = nearest(c, "green"); d = dist(c, h["line"][-1])
        if d < 45 and (h["number"] not in best or d < best[h["number"]][0]): best[h["number"]] = (d, p)
    out["greens"] = [{"hole": n, "poly": p} for n, (d, p) in sorted(best.items())]
    for p in osm.polys("tee"):
        c = cen(p); h = nearest(c, "tee")
        if dist(c, h["line"][0]) < 120: out["tees"].append({"hole": h["number"], "poly": p})
    for p in osm.polys("fairway"):
        c = cen(p)
        if near(c, 60): out["fairways"].append({"hole": nearest(c, "fw")["number"], "poly": p})
    out["bunkers"] = [p for p in osm.polys("bunker") if near(cen(p))]
    out["water"] = [p for g in ("water_hazard", "lateral_water_hazard") for p in osm.polys(g) if near(cen(p))]
    return out


def check(cid, o):
    hs = o["holes"]; nums = [h["number"] for h in hs]
    gaps = [round(dist(hs[i]["line"][-1], hs[i + 1]["line"][0])) for i in range(len(hs) - 1)]
    pts = [p for h in hs for p in h["line"]]
    c = [sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)] if pts else None
    print(f"{cid:14} holes {len(hs):2} {'1-18 ok' if nums == list(range(1, 19)) else 'MISSING ' + str(sorted(set(range(1, 19)) - set(nums)))}"
          f" | greens {len(o['greens']):2} tees {len(o['tees']):3} fairways {len(o['fairways']):2} bunkers {len(o['bunkers']):3}"
          f" | longest green-to-next-tee {max(gaps) if gaps else '-'} m | par {sum(h['par'] for h in hs)} | centre {c and [round(v, 5) for v in c]}")


if __name__ == "__main__":
    src = sys.argv[1]
    here = os.path.dirname(os.path.abspath(__file__))
    for cid in SPEC:
        f = os.path.join(src, cid + ".osm")
        if not os.path.exists(f): print(cid, "no download"); continue
        o = build(cid, OSM(f))
        check(cid, o)
        json.dump(o, open(os.path.join(here, "geo", f"{cid}_osm.json"), "w"))
