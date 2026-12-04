"""Deterministic demo seed. Everything here is labeled with provenance:
  source='as-built-1992-legend'   equipment models/naming read from the supplied 1992 as-built legend
  source='simulated'              demo placement / telemetry — NOT field data
  source='OpenStreetMap'            hole routing + turf polygons (© OpenStreetMap contributors, ODbL)
Pipe, head, valve and wire positions are simulated on top of the real OSM routing until traced from the drawings."""
from __future__ import annotations

import json
import math
import os

SCENARIO_DATE = "2026-07-15"
SCENARIO_NOW = "2026-07-15T06:00:00-04:00"

COURSES = [
    # id, name, city, aliases, lat, lng, flagship. Centres of the other courses are the middle of their OSM holes (geo/<id>_osm.json).
    ("um", "University of Michigan Golf Course", "Ann Arbor, MI", "UM golf, U-M GC, Michigan golf, Blue course, Alister MacKenzie", 42.2584, -83.7451, True),
    ("radrick", "Radrick Farms Golf Course", "Ann Arbor, MI", "Radrick, UM Radrick Farms, Pete Dye Ann Arbor", 42.28385, -83.6598, False),
    ("leslie", "Leslie Park Golf Course", "Ann Arbor, MI", "Leslie Park, Ann Arbor municipal", 42.30744, -83.72243, False),
    ("huron-hills", "Huron Hills Golf Course", "Ann Arbor, MI", "Huron Hills", 42.26869, -83.69573, False),
    ("pebble", "Pebble Beach Golf Links", "Pebble Beach, CA", "Pebble, Pebble Beach, PBGL", 36.56423, -121.93932, False),
    ("augusta", "Augusta National Golf Club", "Augusta, GA", "Augusta, The Masters, ANGC", 33.49927, -82.02375, False),
    ("sawgrass", "TPC Sawgrass (Stadium)", "Ponte Vedra Beach, FL", "Sawgrass, TPC Stadium, Players", 30.19755, -81.39256, False),
    ("oakland-hills", "Oakland Hills Country Club", "Bloomfield Hills, MI", "Oakland Hills, The Monster", 42.54123, -83.27068, False),
    ("pinehurst", "Pinehurst No. 2", "Pinehurst, NC", "Pinehurst, No 2", 35.19166, -79.46053, False),
    ("bethpage", "Bethpage Black", "Farmingdale, NY", "Bethpage, Black course", 40.74977, -73.44495, False),
    ("whistling", "Whistling Straits", "Kohler, WI", "Straits course, Whistling", 43.85013, -87.73221, False),
    ("torrey", "Torrey Pines (South)", "La Jolla, CA", "Torrey, Torrey Pines South", 32.89717, -117.24756, False),
    ("muirfield", "Muirfield Village Golf Club", "Dublin, OH", "Muirfield Village, Memorial", 40.14531, -83.14173, False),
    ("crystal", "Crystal Downs Country Club", "Frankfort, MI", "Crystal Downs", 44.70049, -86.22685, False),
    ("arcadia", "Arcadia Bluffs Golf Club", "Arcadia, MI", "Arcadia Bluffs", 44.45662, -86.24198, False),
]

# Toro models listed in the 1992 as-built legend (Sprinkler Services Co.)
TORO = [("Toro", "674-06-72", "Gear-driven rotary pop-up VIH", 360, 85, 61.0, 80),
        ("Toro", "654-06-58", "Gear-driven rotary pop-up VIH", 360, 72, 39.0, 80),
        ("Toro", "658-06-58", "Gear-driven rotary pop-up VIH", 180, 72, 22.0, 80),
        ("Toro", "655-06-33", "Gear-driven rotary pop-up VIH", 180, 62, 17.5, 70),
        ("Toro", "634-06-91", "Gear-driven rotary pop-up VIH", 360, 60, 28.0, 70)]


def _geo():
    """Helpers in a local metric frame (x east, y north) around the course centre."""
    lat0, lng0 = 42.2585, -83.7450
    k, c = 111320.0, math.cos(math.radians(42.2585))
    P = lambda x, y: [round(lat0 + y / k, 7), round(lng0 + x / (k * c), 7)]
    Q = lambda ll: ((ll[1] - lng0) * k * c, (ll[0] - lat0) * k)
    return P, Q


def _poly_area(pts):
    return abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts)))) / 2


def _cen(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def _hull(pts):
    pts = sorted(set(pts))
    if len(pts) < 3:
        return pts
    cross = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


class _Line:
    """Polyline with arc-length parameterisation, used for hole centrelines."""
    def __init__(self, pts):
        self.p = pts
        self.cum = [0.0]
        for a, b in zip(pts, pts[1:]):
            self.cum.append(self.cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        self.L = self.cum[-1]

    def seg(self, s):
        s = max(0.0, min(self.L, s))
        for i in range(len(self.p) - 1):
            if s <= self.cum[i + 1] or i == len(self.p) - 2:
                return i, s - self.cum[i]
        return len(self.p) - 2, 0.0

    def at(self, s, d=0.0):
        """Point at arc length s, offset d metres to the LEFT of travel (negative = right)."""
        i, t = self.seg(s)
        a, b = self.p[i], self.p[i + 1]
        n = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
        ux, uy = (b[0] - a[0]) / n, (b[1] - a[1]) / n
        return (a[0] + ux * t - uy * d, a[1] + uy * t + ux * d)

    def project(self, q):
        best = None
        for i in range(len(self.p) - 1):
            a, b = self.p[i], self.p[i + 1]
            dx, dy = b[0] - a[0], b[1] - a[1]
            n2 = dx * dx + dy * dy or 1
            t = max(0.0, min(1.0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / n2))
            fx, fy = a[0] + t * dx, a[1] + t * dy
            dist = math.hypot(q[0] - fx, q[1] - fy)
            side = 1 if dx * (q[1] - a[1]) - dy * (q[0] - a[0]) >= 0 else -1
            if best is None or dist < best[1]:
                best = (self.cum[i] + t * math.sqrt(n2), dist, side)
        return best[0], best[1] * best[2]


def _xsections(line, polys, step=8.0, reach=60.0):
    """Cross-sections of fairway polygons along a hole line: [(s, d_right_edge, d_left_edge)], offsets in metres
    (left of play positive). Lightly smoothed so pipes and head rows follow the real fairway shape."""
    out = []
    s = 0.0
    while s <= line.L:
        i, _ = line.seg(s)
        a, b = line.p[i], line.p[i + 1]
        n = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
        nx, ny = -(b[1] - a[1]) / n, (b[0] - a[0]) / n
        o = line.at(s)
        hits = []
        for poly in polys:
            for k in range(len(poly)):
                p1, p2 = poly[k - 1], poly[k]
                ex, ey = p2[0] - p1[0], p2[1] - p1[1]
                den = nx * ey - ny * ex
                if abs(den) < 1e-9:
                    continue
                d = ((p1[0] - o[0]) * ey - (p1[1] - o[1]) * ex) / den
                u = ((p1[0] - o[0]) * ny - (p1[1] - o[1]) * nx) / den
                if 0 <= u <= 1 and abs(d) <= reach:
                    hits.append(d)
        if len(hits) >= 2:
            out.append([s, min(hits), max(hits)])
        s += step
    for j in range(1, 3):  # two passes of 3-point smoothing
        out = [[r[0]] + [sum(x[j2] for x in out[max(0, i - 1): i + 2]) / len(out[max(0, i - 1): i + 2]) for j2 in (1, 2)]
               for i, r in enumerate(out)]
    return out


def _edge(xs, s, tol=20.0):
    """(d_right, d_left) at arc length s, interpolated; None when s is not alongside the fairway."""
    if not xs or s < xs[0][0] - tol or s > xs[-1][0] + tol:
        return None
    if s <= xs[0][0]:
        return xs[0][1], xs[0][2]
    for a, b in zip(xs, xs[1:]):
        if a[0] <= s <= b[0]:
            t = (s - a[0]) / ((b[0] - a[0]) or 1)
            return a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])
    return xs[-1][1], xs[-1][2]


def _pip(pt, poly):
    x, y = pt
    ins = False
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            ins = not ins
    return ins


def _nearest_on_poly(pt, poly):
    best = None
    for i in range(len(poly)):
        a, b = poly[i - 1], poly[i]
        dx, dy = b[0] - a[0], b[1] - a[1]
        t = max(0.0, min(1.0, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / ((dx * dx + dy * dy) or 1)))
        q = (a[0] + t * dx, a[1] + t * dy)
        d = math.dist(pt, q)
        if best is None or d < best[0]:
            best = (d, q)
    return best


def _around(poly, qa, qb, clear):
    """Route from qa to qb around the obstacle's convex outline, the shorter way, pushed `clear` m outward
    (convex, so the outward push never folds back into a kidney-shaped bunker)."""
    poly = _hull(poly)
    qa, qb = _nearest_on_poly(qa, poly)[1], _nearest_on_poly(qb, poly)[1]
    c = _cen(poly)
    n = len(poly)

    def edge_of(q):
        return min(range(n), key=lambda i: _nearest_on_poly(q, [poly[i - 1], poly[i]])[0])
    ea, eb = edge_of(qa), edge_of(qb)
    fwd, i = [], ea
    while i != eb:
        fwd.append(poly[i]); i = (i + 1) % n
    bwd, i = [], (ea - 1) % n
    while i != (eb - 1) % n:
        bwd.append(poly[i]); i = (i - 1) % n
    length = lambda seq: sum(math.dist(x, y) for x, y in zip([qa] + seq, seq + [qb]))
    route = fwd if length(fwd) <= length(bwd) else bwd
    out = lambda v: (v[0] + (v[0] - c[0]) / (math.dist(v, c) or 1) * clear, v[1] + (v[1] - c[1]) / (math.dist(v, c) or 1) * clear)
    return [out(qa)] + [out(v) for v in route] + [out(qb)]


def _avoid(path, obstacles, clear=3.0):
    """Densify a pipe route; wherever it runs through a green, bunker or pond, detour around that feature's
    edge the shorter way. Keeps buried pipe out of putting surfaces, sand and water."""
    pts = []
    for a, b in zip(path, path[1:]):
        n = max(1, int(math.dist(a, b) / 3))
        pts += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(n)]
    pts.append(path[-1])
    for _ in range(30):
        hit = None
        for poly, box in obstacles:
            ins = [i for i, (x, y) in enumerate(pts) if 0 < i < len(pts) - 1 and box[0] <= x <= box[2] and box[1] <= y <= box[3] and _pip((x, y), poly)]
            if ins:
                hit = (poly, ins[0], ins[-1])
                break
        if not hit:
            break
        poly, i0, i1 = hit
        qa = _nearest_on_poly(pts[i0 - 1], poly)[1]
        qb = _nearest_on_poly(pts[i1 + 1], poly)[1]
        det = _around(poly, qa, qb, clear)
        pts = pts[:i0] + det + pts[i1 + 1:]
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        a, b, c = out[-1], pts[i], pts[i + 1]
        cross = abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (math.dist(a, c) or 1)
        if cross > 0.25 or math.dist(a, b) > 40:
            out.append(b)
    out.append(pts[-1])
    return out


def build_um():
    """U-M network on the real OSM routing. Turf polygons (greens, tees, fairways, bunkers) are
    OpenStreetMap features; every pipe, head, valve and wire position is SIMULATED and labelled."""
    P, Q = _geo()
    osm = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "geo", "um_osm.json")))
    terrain = {}
    tp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "geo", "um_zone_terrain.json")
    if os.path.exists(tp):
        terrain = json.load(open(tp)).get("zones", {})
    holes, zones, assets = [], [], []
    A = lambda **kw: assets.append(kw)
    LL = lambda pts: [P(*p) for p in pts]
    sqft = lambda m2: int(round(m2 * 10.7639))

    # clubhouse / pump compound — between 1st tee, 10th tee and 18th green (location simulated)
    pump = Q([42.2631, -83.7436])
    px, py = pump
    A(id="SRC-1", kind="water_source", label="Water source", geom={"type": "Point", "xy": (px - 30, py + 6)},
      props={"type": "Unknown", "note": "Source type not shown on supplied drawings"}, upstream=None, source="simulated", verification="unreviewed")
    A(id="PS-1", kind="pump_station", label="Pump station", geom={"type": "Point", "xy": (px, py)},
      props={"rated_gpm": 900, "manufacturer": "Unknown", "model": "Unknown"}, upstream="SRC-1", source="simulated", verification="unreviewed")
    A(id="BF-1", kind="backflow", label="Backflow preventer", geom={"type": "Point", "xy": (px + 9, py - 3)},
      props={"model": "Unknown"}, upstream="PS-1", source="simulated", verification="unreviewed")
    A(id="MV-1", kind="main_valve", label="Master valve", geom={"type": "Point", "xy": (px + 17, py - 6)},
      props={"model": "Unknown"}, upstream="BF-1", source="simulated", verification="unreviewed")
    A(id="FM-1", kind="flow_meter", label="Master flow meter FM-1", geom={"type": "Point", "xy": (px + 25, py - 9)},
      props={"model": "Unknown", "size_in": 8, "max_gpm": 900, "role": "master", "location": "Master valve, pump station discharge"}, upstream="MV-1", source="simulated", verification="unreviewed")
    A(id="PT-1", kind="pressure_sensor", label="Pressure transducer PT-1", geom={"type": "Point", "xy": (px + 31, py - 15)},
      props={"model": "Unknown", "baseline_psi": 78, "low_alert_psi": None, "high_alert_psi": None, "location": "Pump station discharge"}, upstream="FM-1", source="simulated", verification="unreviewed")
    ctrl_xy = (px - 22, py - 22)
    A(id="CTRL", kind="controller", label="Central controller (Toro Network 8000)", geom={"type": "Point", "xy": ctrl_xy},
      props={"manufacturer": "Toro", "model": "Network 8000 central", "wiring": "Paige P7162D armored comm cable to satellites"},
      upstream=None, source="as-built-1992-legend", verification="legend-only")
    A(id="WX-1", kind="weather_station", label="On-site weather station", geom={"type": "Point", "xy": (px - 45, py - 35)},
      props={"model": "Simulated station"}, upstream=None, source="simulated", verification="unreviewed")

    junctions, sat_xys, hole_lines, hole_xs = {}, {}, {}, {}
    bbox = lambda poly: (min(p[0] for p in poly), min(p[1] for p in poly), max(p[0] for p in poly), max(p[1] for p in poly))
    obstacles = [(pl, bbox(pl)) for pl in ([[Q(p) for p in g["poly"]] for g in osm["greens"]] + [[Q(p) for p in g] for g in osm.get("practice_greens", [])]
                                          + [[Q(p) for p in b] for b in osm["bunkers"]] + [[Q(p) for p in w] for w in osm["water"]])]
    all_fw = [[Q(p) for p in f["poly"]] for f in osm["fairways"]]
    on_fairway = lambda xy: any(_pip(xy, f) or _nearest_on_poly(xy, f)[0] <= 4 for f in all_fw)
    GAP = 10.0  # mainline runs this far outside the real fairway edge, in the right-hand rough

    def rough_d(n_, s_, side=-1, gap=GAP):
        e = _edge(hole_xs.get(n_), s_)
        if e is None:
            return side * (12 + gap)
        return e[0] - gap if side < 0 else e[1] + gap

    for oh in osm["holes"]:
        n, par = oh["number"], oh["par"]
        line = _Line([Q(p) for p in oh["line"]])
        hole_lines[n] = line
        tee_xy, green_xy = line.p[0], line.p[-1]
        gpoly = next((g["poly"] for g in osm["greens"] if g["hole"] == n), None)
        gpts = [Q(p) for p in gpoly] if gpoly else [(green_xy[0] + 14 * math.cos(a / 8 * math.pi), green_xy[1] + 11 * math.sin(a / 8 * math.pi)) for a in range(16)]
        tees = [[Q(p) for p in t["poly"]] for t in osm["tees"] if t["hole"] == n]
        tees = [t for t in tees if math.dist(_cen(t), tee_xy) < 90] or [[(tee_xy[0] + 8 * math.cos(a / 5 * math.pi), tee_xy[1] + 5 * math.sin(a / 5 * math.pi)) for a in range(10)]]
        main_tee = min(tees, key=lambda t: math.dist(_cen(t), tee_xy))
        fws = [[Q(p) for p in f["poly"]] for f in osm["fairways"] if f["hole"] == n]
        # keep only fairways that actually straddle this hole's line of play (OSM tagging can attach a neighbour's)
        fws = [f for f in fws if sorted(abs(line.project(v)[1]) for v in f)[len(f) // 2] < 35]
        hole_xs[n] = _xsections(line, fws) if fws else []
        holes.append({"id": f"H{n:02d}", "number": n, "par": par, "tee": P(*tee_xy), "green": P(*green_xy),
                      "centerline": LL(line.p), "green_poly": LL(gpts), "tee_poly": LL(main_tee), "tee_polys": [LL(t) for t in tees],
                      "fairway_polys": [LL(f) for f in fws], "length_yd": round(line.L * 1.0936), "osm_id": oh.get("osm_id"),
                      "placement": "OpenStreetMap routing (golf=hole, ODbL) — tees/greens/fairways from OSM polygons; verify against scorecard"})
        sat = n
        # satellite beside the main tee, on the right of play
        sxy = line.at(min(18, line.L * 0.1), -32)
        sat_xys[n] = sxy
        A(id=f"SAT-{sat}", kind="controller", label=f"Satellite {sat}", geom={"type": "Point", "xy": sxy},
          props={"manufacturer": "Toro", "model": "Network 8000 satellite", "wiring": "24 VAC #14 hot + #12 common", "supply": "120 V"},
          upstream="CTRL", source="as-built-1992-legend", verification="legend-only", hole=n)
        jxy = line.at(line.L * 0.35, rough_d(n, line.L * 0.35))
        for _ in range(4):  # valve boxes never sit in sand, water or on a green
            inside = next((pl for pl, bx in obstacles if bx[0] <= jxy[0] <= bx[2] and bx[1] <= jxy[1] <= bx[3] and _pip(jxy, pl)), None)
            if not inside:
                break
            q = _nearest_on_poly(jxy, inside)[1]
            v = (q[0] - jxy[0], q[1] - jxy[1]); nv = math.hypot(*v) or 1
            jxy = (q[0] + v[0] / nv * 3, q[1] + v[1] / nv * 3)
        junctions[n] = jxy
        iv = f"IV-{n:02d}"
        A(id=iv, kind="isolation_valve", label=f"Gate valve {iv}", geom={"type": "Point", "xy": jxy},
          props={"size": "Unknown", "type": "Gate valve (legend)"}, upstream=f"ML-{n:02d}", source="simulated", verification="unreviewed", hole=n)
        sta = [0]

        def head(zone_id, xy, model_idx, row):
            sta[0] += 1
            m = TORO[model_idx]
            hid_ = f"{sat}-{sta[0]}"
            A(id=hid_, kind="rotor", label=hid_, geom={"type": "Point", "xy": xy},
              props={"manufacturer": m[0], "model": m[1], "type": m[2], "nozzle": "Unknown", "arc": m[3], "radius_ft": m[4],
                     "rated_gpm": m[5], "rated_psi": m[6], "controller": f"SAT-{sat}", "station": sta[0], "status": "ok",
                     "vih": True, "row": row},
              upstream=zone_id, zone=zone_id, source="simulated", verification="unreviewed", hole=n)
            return xy

        def zone(zid, name, kind, area, poly, lat_xy, holes_=None, **kw):
            z = {"id": zid, "name": name, "kind": kind, "holes": holes_ or [{"hole": n, "share": 1.0}], "area_sqft": area,
                 "anchor": None, "poly": LL(poly), "geometry_source": kw.pop("geometry_source", "OpenStreetMap polygon")}
            z.update(ZONE_DEFAULTS[kind])
            z.update(kw)
            zones.append(z)
            A(id=f"LAT-{zid}", kind="lateral", label=f"Lateral {zid}", geom={"type": "Line", "xy": lat_xy},
              props={"material": "PVC Class 160 (legend)", "size": "1½–2 in (simulated)"}, upstream=iv, zone=zid,
              source="simulated", verification="unreviewed", hole=n)
            return z

        # ---- green: ring of 6 VIH heads just outside the OSM green edge
        gc = _cen(gpts)
        ring_pts = []
        for kk in range(6):
            a = 2 * math.pi * kk / 6 + math.atan2(green_xy[1] - tee_xy[1], green_xy[0] - tee_xy[0])
            r = max(math.dist(gc, v) for v in gpts if abs(math.atan2(v[1] - gc[1], v[0] - gc[0]) - a) % (2 * math.pi) < 0.9 or
                    abs(math.atan2(v[1] - gc[1], v[0] - gc[0]) - a) % (2 * math.pi) > 2 * math.pi - 0.9) if gpts else 14
            ring_pts.append((gc[0] + (r + 3) * math.cos(a), gc[1] + (r + 3) * math.sin(a)))
        near = min(range(6), key=lambda i: math.dist(ring_pts[i], jxy))
        order = ring_pts[near:] + ring_pts[:near]
        zone(f"G{n:02d}", f"Green {n}", "green", sqft(_poly_area(gpts)) + 1500, gpts, [jxy] + order + [order[0]], gpm=90.0)
        for xy in order:
            head(f"G{n:02d}", xy, 3, "ring")
        # ---- tees: two heads per tee box, zone outline = hull of all boxes on this hole
        tee_heads = []
        for t in tees:
            tc = _cen(t)
            s, _ = line.project(tc)
            w = max(abs(line.project(v)[1] - line.project(tc)[1]) for v in t) + 4
            tee_heads += [line.at(s, line.project(tc)[1] + w), line.at(s, line.project(tc)[1] - w)]
        tee_heads = tee_heads[:8]
        tee_heads.sort(key=lambda h: line.project(h)[0])
        hull = _hull([v for t in tees for v in t])
        zone(f"T{n:02d}", f"Tee {n}", "tee", sqft(sum(_poly_area(t) for t in tees)) + 1000, hull,
             [jxy, line.at(line.project(tee_heads[-1])[0], -3)] + tee_heads[::-1], gpm=60.0)
        for xy in tee_heads:
            head(f"T{n:02d}", xy, 4, "tee")
        # ---- fairway: left/right zones split down the real fairway's middle; head rows at its quarter lines
        xs = hole_xs[n]
        if len(xs) >= 3:
            s0, s1 = xs[0][0], xs[-1][0]
            mid = [(r[1] + r[2]) / 2 for r in xs]
            for side, sgn in (("L", 1), ("R", -1)):
                edge = [r[2] if sgn > 0 else r[1] for r in xs]
                strip = [line.at(r[0], m) for r, m in zip(xs, mid)] + [line.at(r[0], e) for r, e in reversed(list(zip(xs, edge)))]
                cnt = max(3, int((s1 - s0) / 24) + 1)
                row = []
                for i in range(cnt):
                    st = s0 + 6 + i * (s1 - s0 - 12) / max(1, cnt - 1)
                    dr, dl = _edge(xs, st)
                    c = (dr + dl) / 2
                    row.append(line.at(st, c + (dl - c) / 2 if sgn > 0 else c - (c - dr) / 2))
                row = [xy for xy in row if on_fairway(xy)] or row[:1]  # no fairway heads stranded out in the rough
                sj = min(max(line.project(jxy)[0], s0), s1)
                dr, dl = _edge(xs, sj)
                c = (dr + dl) / 2
                foot = line.at(sj, c + (dl - c) / 2 if sgn > 0 else c - (c - dr) / 2)
                k0 = min(range(len(row)), key=lambda i: math.dist(row[i], foot))
                zid = f"F{n:02d}{side}"
                area = sum(abs(e - m) * 8 for e, m in zip(edge, mid))
                # lateral: valve → across to the row → up the row, back, and down the row
                zone(zid, f"Fairway {n} {'left' if sgn > 0 else 'right'}", "fairway", sqft(area), strip,
                     [jxy, foot] + row[k0::-1] + row[1:], gpm=round(min(cnt, 4) * 39.0 * 0.6, 1),
                     geometry_source="Half of the OSM fairway polygon, split down its measured centre")
                for xy in row:
                    head(zid, xy, 1, side)
        # control routes
        A(id=f"W24-{sat}", kind="control_wire", label=f"24 VAC field wire SAT-{sat}", geom={"type": "Line", "xy": [sxy, jxy, gc]},
          props={"spec": "#14 UF hot per station, #12 UF common (legend)"}, upstream=f"SAT-{sat}", source="simulated", verification="unreviewed", hole=n)

    # mainline follows the routing 1→18 from the pump compound and returns (loop); diameter tapers
    order_n = sorted(junctions)
    prev, prev_id = (px + 25, py - 9), "FM-1"
    for i, n in enumerate(order_n):
        size = "8 in" if i < 5 else ("6 in" if i < 12 else "4 in")
        ln = hole_lines[n]
        # run down the right-hand rough of the previous hole to its green, cross to this tee, then to the valve
        path = [prev]
        if n - 1 in hole_lines:
            pl_ = hole_lines[n - 1]
            s_prev = pl_.project(prev)[0]
            for t in (0.2, 0.4, 0.6, 0.8, 1.0):
                st = s_prev + (pl_.L - s_prev) * t
                path.append(pl_.at(st, rough_d(n - 1, st)))
        for t in (0.0, 0.1, 0.2, 0.28):
            st = ln.L * t
            path.append(ln.at(st, rough_d(n, st)))
        path.append(junctions[n])
        A(id=f"ML-{n:02d}", kind="mainline", label=f"Mainline → IV-{n:02d}", geom={"type": "Line", "xy": _avoid(path, obstacles)},
          props={"material": "PVC Class 160 (legend)", "size": size + " (simulated)", "diameter_in": int(size.split()[0])},
          upstream=prev_id, source="simulated", verification="unreviewed", hole=n)
        prev, prev_id = junctions[n], f"ML-{n:02d}"
    l18 = hole_lines[order_n[-1]]
    s18 = l18.project(prev)[0]
    ret = [prev] + [l18.at(st, rough_d(order_n[-1], st)) for st in (s18 + (l18.L - s18) * t for t in (0.25, 0.5, 0.75, 1.0))] + [(px + 25, py - 9)]
    A(id="ML-RET", kind="mainline", label="Mainline loop return", geom={"type": "Line", "xy": _avoid(ret, obstacles)},
      props={"material": "PVC Class 160 (legend)", "size": "4 in (simulated)", "diameter_in": 4}, upstream=prev_id,
      source="simulated", verification="unreviewed")
    # comm cable daisy-chains CTRL → SAT-1 → … → SAT-18; 120 V shares the trench (offset for display)
    prev, prev_c = ctrl_xy, "CTRL"
    for n in order_n:
        A(id=f"COMM-{n}", kind="comm_cable", label=f"Comm cable → SAT-{n}", geom={"type": "Line", "xy": [prev, sat_xys[n]]},
          props={"spec": "Paige P7162D armored communication cable (legend)"}, upstream=prev_c, source="simulated", verification="unreviewed", hole=n)
        A(id=f"PWR-{n}", kind="power_120v", label=f"120 V supply → SAT-{n}", geom={"type": "Line", "xy": [(prev[0] + 3, prev[1] + 3), (sat_xys[n][0] + 3, sat_xys[n][1] + 3)]},
          props={"spec": "120 V black/white twisted w/ green ground (legend)"}, upstream=f"PWR-{n-1}" if n > 1 else None,
          source="simulated", verification="unreviewed", hole=n)
        prev, prev_c = sat_xys[n], f"COMM-{n}"

    # shared rough between holes 3 and 4: strip between their fairway edges
    l3, l4 = hole_lines[3], hole_lines[4]
    side3 = 1 if l3.project(_cen(l4.p))[1] > 0 else -1
    side4 = 1 if l4.project(_cen(l3.p))[1] > 0 else -1
    a3 = [l3.at(l3.L * t, rough_d(3, l3.L * t, side3, 6)) for t in (0.2, 0.45, 0.7, 0.9)]
    a4 = [l4.at(l4.L * t, rough_d(4, l4.L * t, side4, 6)) for t in (0.1, 0.3, 0.55, 0.8)]
    rough = a3 + a4
    mid = [((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(a3, reversed(a4))]
    zones.append(dict({"id": "R0304", "name": "Rough between 3 & 4", "kind": "rough", "holes": [{"hole": 3, "share": 0.5}, {"hole": 4, "share": 0.5}],
                       "area_sqft": sqft(_poly_area(rough)), "anchor": None, "gpm": 120.0, "poly": LL(rough),
                       "geometry_source": "Between OSM hole 3 & 4 fairway edges (derived)"}, **ZONE_DEFAULTS["rough"]))
    A(id="LAT-R0304", kind="lateral", label="Lateral R0304", geom={"type": "Line", "xy": [junctions[3]] + mid},
      props={"material": "PVC Class 160 (legend)", "size": "2 in (simulated)"}, upstream="IV-03", zone="R0304", source="simulated", verification="unreviewed", hole=3)
    for i, xy in enumerate(mid):
        A(id=f"3-R{i+1}", kind="rotor", label=f"3-R{i+1}", geom={"type": "Point", "xy": xy},
          props={"manufacturer": "Toro", "model": "674-06-72", "type": "Gear-driven rotary pop-up VIH", "nozzle": "Unknown", "arc": 360,
                 "radius_ft": 85, "rated_gpm": 61.0, "rated_psi": 80, "controller": "SAT-3", "station": 40 + i, "status": "ok", "vih": True, "row": "rough"},
          upstream="R0304", zone="R0304", source="simulated", verification="unreviewed", hole=3)
    # practice green (largest OSM practice green) — satellite id > 100 on purpose (non-sequential IDs)
    pg = max(([Q(p) for p in g] for g in osm.get("practice_greens", [])), key=_poly_area, default=None)
    pg = pg or [(px + 40 + 16 * math.cos(a / 6 * math.pi), py - 60 + 12 * math.sin(a / 6 * math.pi)) for a in range(12)]
    pc = _cen(pg)
    pr = max(math.dist(pc, v) for v in pg) + 3
    pg_heads = [(pc[0] + pr * math.cos(2 * math.pi * k5 / 5), pc[1] + pr * math.sin(2 * math.pi * k5 / 5)) for k5 in range(5)]
    zones.append(dict({"id": "PG", "name": "Practice green", "kind": "practice", "holes": [], "area_sqft": sqft(_poly_area(pg)), "anchor": None,
                       "gpm": 75.0, "poly": LL(pg), "geometry_source": "OpenStreetMap polygon"}, **ZONE_DEFAULTS["practice"]))
    A(id="SAT-104", kind="controller", label="Satellite 104 (practice)", geom={"type": "Point", "xy": (pc[0] - pr - 12, pc[1])},
      props={"manufacturer": "Toro", "model": "Network 8000 satellite"}, upstream="CTRL", source="simulated", verification="unreviewed")
    A(id="LAT-PG", kind="lateral", label="Lateral PG", geom={"type": "Line", "xy": [(px + 25, py - 9)] + pg_heads + [pg_heads[0]]},
      props={"material": "PVC Class 160 (legend)", "size": "1½ in (simulated)"}, upstream="FM-1", zone="PG", source="simulated", verification="unreviewed")
    for k5, xy in enumerate(pg_heads):
        A(id=f"104-{k5+1}", kind="rotor", label=f"104-{k5+1}", geom={"type": "Point", "xy": xy},
          props={"manufacturer": "Toro", "model": "655-06-33", "type": "Gear-driven rotary pop-up VIH", "nozzle": "Unknown", "arc": 180,
                 "radius_ft": 62, "rated_gpm": 17.5, "rated_psi": 70, "controller": "SAT-104", "station": k5 + 1, "status": "ok", "vih": True},
          upstream="PG", zone="PG", source="simulated", verification="unreviewed")
    A(id="QC-PG", kind="quick_coupler", label="Quick coupler QC-PG", geom={"type": "Point", "xy": (pc[0] + pr + 6, pc[1] - 4)},
      props={"model": "Toro 474-00 1\" quick coupler (legend)"}, upstream="FM-1", source="simulated", verification="unreviewed")
    # soil probes inside their zones
    zc = {z["id"]: _cen([Q(p) for p in z["poly"]]) for z in zones}
    for pid, zid in (("P-07", "G07"), ("P-12", "G12"), ("P-09F", "F09L"), ("P-04", "G04")):
        A(id=pid, kind="soil_sensor", label=f"Soil probe {pid}", geom={"type": "Point", "xy": zc[zid]},
          props={"depths_in": [2, 4, 6], "model": "Simulated multi-depth VWC probe"}, upstream=None, zone=zid, source="simulated", verification="unreviewed")
    # irrigated area = what the heads throw onto (hull of heads + quarter-radius margin), and a zone GPM
    # consistent with that area and the precip rate (±6 %, deterministic) so both gallon methods agree closely
    by_zone = {}
    for a in assets:
        if a["kind"] == "rotor" and a.get("zone"):
            by_zone.setdefault(a["zone"], []).append((a["geom"]["xy"], a["props"]["radius_ft"] * 0.3048))
    for z in zones:
        pts = by_zone.get(z["id"])
        if z["kind"] in ("green", "tee", "practice") and pts:
            h = _hull([p for p, _ in pts])
            b = 0.25 * sum(r for _, r in pts) / len(pts)
            per = sum(math.dist(h[i], h[i - 1]) for i in range(len(h))) if len(h) > 1 else 0
            z["area_sqft"] = max(z["area_sqft"], sqft(_poly_area(h) + per * b + math.pi * b * b))
        if z["kind"] in ("fairway", "rough"):
            # valve-in-head stations run a few at a time: GPM is the peak draw, gallons come from area x depth
            z["vih_sequenced"] = True
            z["gpm_source"] = "peak draw of heads run together (simulated)"
            continue
        rate = z.get("precip_rate_in_hr") or ZONE_DEFAULTS[z["kind"]]["precip_rate_in_hr"]
        jit = ((sum(map(ord, z["id"])) * 37) % 13 - 6) / 100
        z["gpm"] = round(z["area_sqft"] * rate / 96.3 * (1 + jit), 1)
        z["gpm_source"] = "flow-meter calibration (simulated)"
    # terrain from USGS 3DEP samples (tools_terrain.py) where available
    for z in zones:
        t = terrain.get(z["id"])
        if t:
            z["slope_pct"] = t["slope_pct"]
            z["slope_source"] = f"USGS 3DEP via EPQS, {t['n']} samples @ {t['spacing_m']} m (derived)"
            z["terrain"] = t
    # a flow sensor just upstream of every zone's field valve (where its lateral leaves the mainline), SIMULATED positions
    lat_start = {a["zone"]: a["geom"]["xy"][0] for a in assets if a["kind"] == "lateral" and a.get("zone")}
    lat_up = {a["zone"]: a.get("upstream") for a in assets if a["kind"] == "lateral" and a.get("zone")}
    for z in zones:
        heads = [a["geom"]["xy"] for a in assets if a.get("zone") == z["id"] and a["kind"] in ("rotor", "spray")]
        xy = lat_start.get(z["id"]) or (heads and (sum(h[0] for h in heads) / len(heads), sum(h[1] for h in heads) / len(heads)))
        if not xy:
            continue
        assets.append({"id": f"FS-{z['id']}", "kind": "flow_meter", "label": f"Flow sensor {z['id']}", "geom": {"type": "Point", "xy": xy},
                       "props": {"model": "Unknown", "size_in": 2 if z["kind"] in ("fairway", "rough") else 1.5, "max_gpm": 150, "role": "zone", "zone": z["id"],
                                 "location": f"Before the field valve of {z['name']}"},
                       "upstream": lat_up.get(z["id"]), "zone": z["id"], "source": "simulated", "verification": "unreviewed"})
    # xy → latlng
    for a in assets:
        g = a["geom"]
        a["geom"] = {"type": "Point", "coords": P(*g["xy"])} if g["type"] == "Point" else {"type": "Line", "coords": [P(*p) for p in g["xy"]]}
    return holes, zones, assets


ZONE_DEFAULTS = {
    "green": dict(turf="Creeping bentgrass / Poa", soil="USGA sand root zone", root_depth_in=4.0, awc_in_per_in=0.08, kc=0.80,
                  trigger=0.60, refill=0.90, critical=0.45, precip_rate_in_hr=0.55, rate_source="catch-can 2026-05-20", efficiency=0.80,
                  max_daily_gross_in=0.30, max_cycle_depth_in=0.12, soak_min=30, slope_pct=2.5, slope_source="manual", infiltration_in_hr=4.0, priority=0),
    "tee": dict(turf="Creeping bentgrass", soil="Sand-cap over native loam", root_depth_in=5.0, awc_in_per_in=0.10, kc=0.80,
                trigger=0.55, refill=0.90, critical=0.40, precip_rate_in_hr=0.50, rate_source="design (uncalibrated)", efficiency=0.75,
                max_daily_gross_in=0.35, max_cycle_depth_in=0.15, soak_min=30, slope_pct=3, slope_source="manual", infiltration_in_hr=1.5, priority=1),
    "fairway": dict(turf="Kentucky bluegrass / bentgrass", soil="Native silt loam (verify vs SSURGO)", root_depth_in=6.0, awc_in_per_in=0.15, kc=0.75,
                    trigger=0.50, refill=0.85, critical=0.38, precip_rate_in_hr=0.45, rate_source="design (uncalibrated)", efficiency=0.72,
                    max_daily_gross_in=0.40, max_cycle_depth_in=0.15, soak_min=45, slope_pct=4.5, slope_source="manual", infiltration_in_hr=0.5, priority=3),
    "rough": dict(turf="Kentucky bluegrass / fescue", soil="Native silt loam", root_depth_in=8.0, awc_in_per_in=0.15, kc=0.65,
                  trigger=0.45, refill=0.80, critical=0.30, precip_rate_in_hr=0.40, rate_source="design (uncalibrated)", efficiency=0.70,
                  max_daily_gross_in=0.40, max_cycle_depth_in=0.15, soak_min=45, slope_pct=6, slope_source="manual", infiltration_in_hr=0.4, priority=4),
    "practice": dict(turf="Creeping bentgrass", soil="USGA sand root zone", root_depth_in=4.0, awc_in_per_in=0.08, kc=0.80,
                     trigger=0.60, refill=0.90, critical=0.45, precip_rate_in_hr=0.55, rate_source="catch-can 2026-05-20", efficiency=0.80,
                     max_daily_gross_in=0.30, max_cycle_depth_in=0.12, soak_min=30, slope_pct=1.5, slope_source="manual", infiltration_in_hr=4.0, priority=2),
}

# Target state at decision time per zone (fraction of TAW). Default = comfortably above trigger.
SCENARIO_TARGETS = {
    "G07": 0.38,   # dry green → Water (below critical so forecast rain does not justify waiting)
    "G03": 0.42, "G15": 0.43, "G16": 0.40, "G11": 0.44, "PG": 0.42, "G05": 0.41, "G09": 0.43,
    "T07": 0.36, "T14": 0.38, "T02": 0.37,
    "F09L": 0.44,  # fairway below trigger, forecast rain covers deficit → Hold for rain
    "F12L": 0.34, "F12R": 0.35, "F13L": 0.37, "F05R": 0.36, "F17L": 0.35, "F01R": 0.36, "F06L": 0.36,
    "F14R": 0.36,  # below trigger, rate removed → Check: runtime cannot be computed
    "G12": 0.63,   # stale probe P-12 near trigger → Check
    "R0304": 0.29,
}


# ------------------------------------------------------------------ other courses: holes from OpenStreetMap
def _m(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def _ellipse(c, rx, ry, n=16):
    k = 111320 * math.cos(math.radians(c[0]))
    return [[round(c[0] + ry * math.sin(2 * math.pi * i / n) / 111320, 7), round(c[1] + rx * math.cos(2 * math.pi * i / n) / k, 7)] for i in range(n)]


def holes_from_osm(cid):
    """Hole records for a searchable course from geo/<cid>_osm.json (OpenStreetMap). No irrigation data: that comes from the superintendent."""
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), "geo", f"{cid}_osm.json")
    if not os.path.exists(f):
        return []
    osm = json.load(open(f))
    out = []
    for oh in osm["holes"]:
        n, line = oh["number"], oh["line"]
        tee, green = line[0], line[-1]
        gp = next((g["poly"] for g in osm["greens"] if g["hole"] == n), None)
        tees = [t["poly"] for t in osm["tees"] if t["hole"] == n and _m(_cen(t["poly"]), tee) < 120]
        main = min(tees, key=lambda t: _m(_cen(t), tee)) if tees else None
        drawn = []
        if not gp: drawn.append("green")
        if not main: drawn.append("tee")
        out.append({"id": f"H{n:02d}", "number": n, "par": oh["par"], "tee": tee, "green": green, "centerline": line,
                    "green_poly": gp or _ellipse(green, 14, 11), "tee_poly": main or _ellipse(tee, 8, 5), "tee_polys": tees or [_ellipse(tee, 8, 5)],
                    "fairway_polys": [fw["poly"] for fw in osm["fairways"] if fw["hole"] == n],
                    "length_yd": round(sum(_m(line[i], line[i + 1]) for i in range(len(line) - 1)) * 1.0936), "osm_id": oh.get("osm_id"),
                    "placement": "OpenStreetMap (golf=hole, ODbL)" + (f"; {' and '.join(drawn)} not mapped in OSM, drawn as an estimate at the hole's end" if drawn else
                                                                       " — tees, greens and fairways from OSM polygons; verify against the scorecard")})
    return out
