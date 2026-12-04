"""Writes samples/irrigation_template.csv and samples/irrigation_sample_huron_hills.csv.
The Huron Hills file is a SIMULATED layout for holes 1-3, placed relative to the OpenStreetMap holes in geo/huron-hills_osm.json.
It shows the upload format; it is not Huron Hills' real irrigation system."""
import csv, json, math, os

HERE = os.path.dirname(os.path.abspath(__file__))
COLS = ["id", "kind", "lat", "lng", "zone", "zone_kind", "label", "line_id", "seq", "manufacturer", "model", "arc", "radius_ft",
        "rated_gpm", "rated_psi", "diameter_in", "station", "controller", "upstream", "notes"]


def off(p, east_m, north_m):
    return [round(p[0] + north_m / 111320, 7), round(p[1] + east_m / (111320 * math.cos(math.radians(p[0]))), 7)]


def along(line, t):
    """Point a fraction t along a polyline, plus the unit direction (east, north) there."""
    seg = [(line[i], line[i + 1]) for i in range(len(line) - 1)]
    k = 111320 * math.cos(math.radians(line[0][0]))
    ls = [math.hypot((b[1] - a[1]) * k, (b[0] - a[0]) * 111320) for a, b in seg]
    d = t * sum(ls)
    for (a, b), L in zip(seg, ls):
        if d <= L or (a, b) == seg[-1]:
            f = d / L if L else 0
            e, n = (b[1] - a[1]) * k / L, (b[0] - a[0]) * 111320 / L
            return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], (e, n)
        d -= L


def main():
    osm = json.load(open(os.path.join(HERE, "geo", "huron-hills_osm.json")))
    rows = []
    R = lambda **kw: rows.append({c: kw.get(c, "") for c in COLS})
    sim = "SIMULATED example for the upload demo: not the real system"
    holes = {h["number"]: h for h in osm["holes"]}
    start = holes[1]["line"][0]
    R(id="HH-CTRL", kind="controller", lat=off(start, -40, -25)[0], lng=off(start, -40, -25)[1], label="Central controller", manufacturer="Rain Bird", model="IQ (example)", notes=sim)
    main_pts = []
    for n in (1, 2, 3):
        h = holes[n]; line = h["line"]
        sat = off(line[0], 25, 15)
        R(id=f"HH-SAT-{n}", kind="satellite", lat=sat[0], lng=sat[1], label=f"Satellite {n}", upstream="HH-CTRL", notes=sim)
        # mainline runs down the right side of each hole
        for t in (0.0, 0.5, 1.0):
            p, (e, nn) = along(line, t)
            main_pts.append(off(p, nn * 30, -e * 30))
        iv_p, (e, nn) = along(line, 0.5)
        iv = off(iv_p, nn * 30, -e * 30)
        R(id=f"HH-IV-{n}", kind="isolation_valve", lat=iv[0], lng=iv[1], label=f"Gate valve {n}", diameter_in=4, notes=sim)
        # green: 4 part-circle heads around the green, one quick coupler
        g = line[-1]
        for i, (de, dn, arc) in enumerate([(14, 0, 180), (0, 13, 180), (-14, 0, 180), (0, -13, 180)], 1):
            q = off(g, de, dn)
            R(id=f"{n}-G{i}", kind="rotor", lat=q[0], lng=q[1], zone=f"G{n:02d}", zone_kind="green", manufacturer="Rain Bird", model="Eagle 751 (example)",
              arc=arc, radius_ft=65, rated_gpm=19.5, rated_psi=80, station=i, controller=f"HH-SAT-{n}", upstream=f"HH-IV-{n}", notes=sim)
        q = off(g, 20, 10)
        R(id=f"{n}-QC", kind="quick_coupler", lat=q[0], lng=q[1], upstream=f"HH-IV-{n}", notes=sim)
        # fairway: a single row of full-circle heads down the centre, with its lateral
        lat_id = f"LAT-F{n:02d}"
        for i, t in enumerate((0.45, 0.6, 0.75, 0.88), 1):
            p, _ = along(line, t)
            R(id=f"{n}-F{i}", kind="rotor", lat=round(p[0], 7), lng=round(p[1], 7), zone=f"F{n:02d}", zone_kind="fairway", manufacturer="Rain Bird",
              model="Eagle 900 (example)", arc=360, radius_ft=85, rated_gpm=32, rated_psi=80, station=4 + i, controller=f"HH-SAT-{n}", upstream=lat_id, notes=sim)
            R(kind="lateral", lat=round(p[0], 7), lng=round(p[1], 7), line_id=lat_id, seq=i + 1, zone=f"F{n:02d}", diameter_in=2, notes=sim)
        R(kind="lateral", lat=iv[0], lng=iv[1], line_id=lat_id, seq=1, zone=f"F{n:02d}", diameter_in=2, upstream=f"HH-IV-{n}", notes=sim)
    for i, p in enumerate(main_pts, 1):
        R(kind="mainline", lat=round(p[0], 7), lng=round(p[1], 7), line_id="HH-ML-1", seq=i, label="Mainline holes 1-3", diameter_in=6, material="PVC C900 (example)", notes=sim)
    with open(os.path.join(HERE, "samples", "irrigation_sample_huron_hills.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, COLS); w.writeheader(); w.writerows(rows)
    tpl = [
        {"id": "7-G1", "kind": "rotor", "lat": "42.2601234", "lng": "-83.7412345", "zone": "G07", "zone_kind": "green", "label": "", "manufacturer": "Toro",
         "model": "Infinity 35-6", "arc": "180", "radius_ft": "65", "rated_gpm": "19", "rated_psi": "80", "station": "1", "controller": "SAT-7", "upstream": "IV-7"},
        {"id": "IV-7", "kind": "isolation_valve", "lat": "42.2603", "lng": "-83.7415", "diameter_in": "4", "notes": "gate valve, 6 turns to close"},
        {"kind": "mainline", "lat": "42.2600", "lng": "-83.7420", "line_id": "ML-7", "seq": "1", "diameter_in": "6"},
        {"kind": "mainline", "lat": "42.2610", "lng": "-83.7418", "line_id": "ML-7", "seq": "2", "diameter_in": "6"},
    ]
    with open(os.path.join(HERE, "samples", "irrigation_template.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, COLS); w.writeheader(); w.writerows({c: r.get(c, "") for c in COLS} for r in tpl)
    print(len(rows), "rows")


if __name__ == "__main__":
    main()
