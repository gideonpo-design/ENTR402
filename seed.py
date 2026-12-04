"""Deterministic demo seed. Everything here is labeled with provenance:
  source='as-built-1992-legend'   equipment models/naming read from the supplied 1992 as-built legend
  source='simulated'              demo placement / telemetry — NOT field data
Hole placements are approximate (schematic) and must be verified/dragged into place."""
from __future__ import annotations

import math
import random

SCENARIO_DATE = "2026-07-15"
SCENARIO_NOW = "2026-07-15T06:00:00-04:00"

COURSES = [
    # id, name, city, aliases, lat, lng, flagship
    ("um", "University of Michigan Golf Course", "Ann Arbor, MI", "UM golf, U-M GC, Michigan golf, Blue course, Alister MacKenzie", 42.2584, -83.7451, True),
    ("radrick", "Radrick Farms Golf Course", "Ann Arbor, MI", "Radrick, UM Radrick Farms, Pete Dye Ann Arbor", 42.3012, -83.6818, False),
    ("leslie", "Leslie Park Golf Course", "Ann Arbor, MI", "Leslie Park, Ann Arbor municipal", 42.3053, -83.7276, False),
    ("huron-hills", "Huron Hills Golf Course", "Ann Arbor, MI", "Huron Hills", 42.2797, -83.7111, False),
    ("pebble", "Pebble Beach Golf Links", "Pebble Beach, CA", "Pebble, Pebble Beach, PBGL", 36.5681, -121.9497, False),
    ("augusta", "Augusta National Golf Club", "Augusta, GA", "Augusta, The Masters, ANGC", 33.5030, -82.0230, False),
    ("sawgrass", "TPC Sawgrass (Stadium)", "Ponte Vedra Beach, FL", "Sawgrass, TPC Stadium, Players", 30.1975, -81.3946, False),
    ("oakland-hills", "Oakland Hills Country Club", "Bloomfield Hills, MI", "Oakland Hills, The Monster", 42.5357, -83.2553, False),
    ("pinehurst", "Pinehurst No. 2", "Pinehurst, NC", "Pinehurst, No 2", 35.1905, -79.4708, False),
    ("bethpage", "Bethpage Black", "Farmingdale, NY", "Bethpage, Black course", 40.7445, -73.4556, False),
    ("whistling", "Whistling Straits", "Kohler, WI", "Straits course, Whistling", 43.8510, -87.7357, False),
    ("torrey", "Torrey Pines (South)", "La Jolla, CA", "Torrey, Torrey Pines South", 32.9045, -117.2452, False),
    ("muirfield", "Muirfield Village Golf Club", "Dublin, OH", "Muirfield Village, Memorial", 40.1385, -83.1464, False),
    ("crystal", "Crystal Downs Country Club", "Frankfort, MI", "Crystal Downs", 44.6637, -86.2140, False),
    ("arcadia", "Arcadia Bluffs Golf Club", "Arcadia, MI", "Arcadia Bluffs", 44.4867, -86.2311, False),
]

PARS = [4, 4, 3, 5, 4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5]
# Toro models listed in the 1992 as-built legend (Sprinkler Services Co.)
TORO = [("Toro", "674-06-72", "Gear-driven rotary pop-up VIH", 360, 85, 61.0, 80),
        ("Toro", "654-06-58", "Gear-driven rotary pop-up VIH", 360, 72, 39.0, 80),
        ("Toro", "658-06-58", "Gear-driven rotary pop-up VIH", 180, 72, 22.0, 80),
        ("Toro", "655-06-33", "Gear-driven rotary pop-up VIH", 180, 62, 17.5, 70),
        ("Toro", "634-06-91", "Gear-driven rotary pop-up VIH", 360, 60, 28.0, 70)]


def mk_proj(lat0, lng0):
    k = 111320.0
    c = math.cos(math.radians(lat0))
    return lambda x, y: [round(lat0 + y / k, 7), round(lng0 + x / (k * c), 7)]


def ring(P, cx, cy, rx, ry, n=16, rot=0.0):
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        x, y = rx * math.cos(a), ry * math.sin(a)
        xr = x * math.cos(rot) - y * math.sin(rot)
        yr = x * math.sin(rot) + y * math.cos(rot)
        pts.append(P(cx + xr, cy + yr))
    return pts


def build_um():
    rnd = random.Random(1992)
    P = mk_proj(42.2584, -83.7451)
    W, H = 720.0, 1180.0
    cols, rows = 3, 6
    cw, ch = W / cols, H / rows
    holes, zones, assets = [], [], []
    order = []
    for r in range(rows):
        cs = range(cols) if r % 2 == 0 else range(cols - 1, -1, -1)
        for c in cs:
            order.append((r, c))
    pump_xy = (-60.0, H / 2 + 40)  # north edge near clubhouse / Stadium Blvd
    A = lambda **kw: assets.append(kw)
    A(id="SRC-1", kind="water_source", label="Water source", geom={"type": "Point", "xy": (-110, H / 2 + 60)},
      props={"type": "Unknown", "note": "Source type not shown on supplied drawings"}, upstream=None, source="simulated", verification="unreviewed")
    A(id="PS-1", kind="pump_station", label="Pump station", geom={"type": "Point", "xy": pump_xy},
      props={"rated_gpm": 1000, "manufacturer": "Unknown", "model": "Unknown"}, upstream="SRC-1", source="simulated", verification="unreviewed")
    A(id="BF-1", kind="backflow", label="Backflow preventer", geom={"type": "Point", "xy": (pump_xy[0] + 15, pump_xy[1])},
      props={"model": "Unknown"}, upstream="PS-1", source="simulated", verification="unreviewed")
    A(id="MV-1", kind="main_valve", label="Master valve", geom={"type": "Point", "xy": (pump_xy[0] + 28, pump_xy[1])},
      props={"model": "Unknown"}, upstream="BF-1", source="simulated", verification="unreviewed")
    A(id="FM-1", kind="flow_meter", label="Flow meter FM-1", geom={"type": "Point", "xy": (pump_xy[0] + 40, pump_xy[1])},
      props={"model": "Unknown", "baseline_psi": 78}, upstream="MV-1", source="simulated", verification="unreviewed")
    A(id="PT-1", kind="pressure_sensor", label="Pressure transducer PT-1", geom={"type": "Point", "xy": (pump_xy[0] + 48, pump_xy[1] - 8)},
      props={"baseline_psi": 78}, upstream="FM-1", source="simulated", verification="unreviewed")
    A(id="CTRL", kind="controller", label="Central controller (Toro Network 8000)", geom={"type": "Point", "xy": (-40, H / 2 + 70)},
      props={"manufacturer": "Toro", "model": "Network 8000 central", "wiring": "Paige P7162D armored comm cable to satellites"},
      upstream=None, source="as-built-1992-legend", verification="legend-only")
    A(id="WX-1", kind="weather_station", label="On-site weather station", geom={"type": "Point", "xy": (-20, H / 2 + 90)},
      props={"model": "Simulated station"}, upstream=None, source="simulated", verification="unreviewed")

    main_pts = [pump_xy]
    sat_ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]
    for i, (r, c) in enumerate(order):
        n = i + 1
        x0, y0 = c * cw - W / 2, H / 2 - (r + 1) * ch
        par = PARS[i]
        north = (i % 2 == 0)
        mx = x0 + cw / 2
        if par == 3:
            tee = (mx - 20, y0 + (ch * 0.75 if north else ch * 0.3))
            green = (mx + 15, y0 + (ch * 0.3 if north else ch * 0.75))
        else:
            tee = (x0 + cw * 0.3, y0 + (ch * 0.92 if north else ch * 0.08))
            green = (x0 + cw * 0.7, y0 + (ch * 0.08 if north else ch * 0.92))
        dx, dy = green[0] - tee[0], green[1] - tee[1]
        L = math.hypot(dx, dy)
        ux, uy = dx / L, dy / L
        nx, ny = -uy, ux
        rot = math.atan2(dy, dx)
        hid = f"H{n:02d}"
        holes.append({"id": hid, "number": n, "par": par, "tee": P(*tee), "green": P(*green),
                      "centerline": [P(*tee), P(*green)],
                      "fairway": [P(tee[0] + ux * 40 + nx * s * 18, tee[1] + uy * 40 + ny * s * 18) for s in (1,)] and
                      [P(tee[0] + ux * 45 + nx * 18, tee[1] + uy * 45 + ny * 18), P(green[0] - ux * 30 + nx * 20, green[1] - uy * 30 + ny * 20),
                       P(green[0] - ux * 30 - nx * 20, green[1] - uy * 30 - ny * 20), P(tee[0] + ux * 45 - nx * 18, tee[1] + uy * 45 - ny * 18)]
                      if par != 3 else [],
                      "green_poly": ring(P, green[0], green[1], 16, 12, 14, rot),
                      "tee_poly": ring(P, tee[0], tee[1], 9, 5, 10, rot),
                      "placement": "approximate — schematic, not yet verified against course reference"})
        sat = sat_ids[i]
        sat_xy = (tee[0] + nx * 30, tee[1] + ny * 30)
        A(id=f"SAT-{sat}", kind="controller", label=f"Satellite {sat}", geom={"type": "Point", "xy": sat_xy},
          props={"manufacturer": "Toro", "model": "Network 8000 satellite", "wiring": "24 VAC #14 hot + #12 common", "supply": "120 V"},
          upstream="CTRL", source="as-built-1992-legend", verification="legend-only", hole=n)
        # mainline + isolation gate valve per hole
        junction = (tee[0] + ux * L * 0.5, tee[1] + uy * L * 0.5)
        main_pts.append(junction)
        iv = f"IV-{n:02d}"
        A(id=iv, kind="isolation_valve", label=f"Gate valve {iv}", geom={"type": "Point", "xy": junction},
          props={"size": "Unknown", "type": "Gate valve (legend)"}, upstream="ML-1", source="simulated", verification="unreviewed", hole=n)
        sta = [0]

        def head(zone_id, xy, model_idx, kind, row):
            sta[0] += 1
            m = TORO[model_idx]
            hid_ = f"{sat}-{sta[0]}"
            A(id=hid_, kind="rotor", label=hid_, geom={"type": "Point", "xy": xy},
              props={"manufacturer": m[0], "model": m[1], "type": m[2], "nozzle": "Unknown", "arc": m[3], "radius_ft": m[4],
                     "rated_gpm": m[5], "rated_psi": m[6], "controller": f"SAT-{sat}", "station": sta[0], "status": "ok",
                     "vih": True, "row": row},
              upstream=zone_id, zone=zone_id, source="simulated", verification="unreviewed", hole=n)
            return m[5]

        def zone(zid, name, kind, area, holes_, **kw):
            z = {"id": zid, "name": name, "kind": kind, "holes": holes_, "area_sqft": area, "anchor": None}
            z.update(ZONE_DEFAULTS[kind])
            z.update(kw)
            zones.append(z)
            # zone "valve" = lateral junction: VIH heads are their own valves
            A(id=f"LAT-{zid}", kind="lateral", label=f"Lateral {zid}", geom={"type": "Line", "xy": []},
              props={"material": "PVC Class 160 (legend)"}, upstream=iv, zone=zid, source="simulated", verification="unreviewed", hole=n)
            return z

        # green
        gz = zone(f"G{n:02d}", f"Green {n}", "green", 6200, [{"hole": n, "share": 1.0}])
        gpm = 0
        for k in range(6):
            a = 2 * math.pi * k / 6 + rot
            gpm += head(gz["id"], (green[0] + 24 * math.cos(a), green[1] + 20 * math.sin(a)), 3, "green", "ring") * 0 + 15
        gz["gpm"] = 90.0
        lat_xy = [junction] + [(green[0] + 24 * math.cos(2 * math.pi * k / 6 + rot), green[1] + 20 * math.sin(2 * math.pi * k / 6 + rot)) for k in range(7)]
        assets[-7]["geom"]["xy"] = lat_xy  # the LAT- record appended before heads
        # tee
        tz_ = zone(f"T{n:02d}", f"Tee {n}", "tee", 4500, [{"hole": n, "share": 1.0}])
        lat = [junction]
        for k in (-1, 0, 1):
            xy = (tee[0] + ux * k * 10 + nx * 14, tee[1] + uy * k * 10 + ny * 14)
            head(tz_["id"], xy, 4, "tee", "tee")
            lat.append(xy)
        tz_["gpm"] = 60.0
        assets[-4]["geom"]["xy"] = lat
        # fairway rows (not on par 3)
        if par != 3:
            for side, sgn in (("L", 1), ("R", -1)):
                fz = zone(f"F{n:02d}{side}", f"Fairway {n} {'left' if sgn > 0 else 'right'}", "fairway",
                          int(L * 0.7 * 3.28 * 70), [{"hole": n, "share": 1.0}])
                cnt = max(4, int(L * 0.7 / 28))
                lat = [junction]
                for k in range(cnt):
                    t = 45 + k * (L - 75) / max(1, cnt - 1)
                    xy = (tee[0] + ux * t + nx * sgn * 14, tee[1] + uy * t + ny * sgn * 14)
                    head(fz["id"], xy, 1, "fairway", side)
                    lat.append(xy)
                fz["gpm"] = round(min(cnt, 4) * 39.0 * 0.6, 1)  # 60% of heads sequenced on at once (VIH rotation)
                assets[-(cnt + 1)]["geom"]["xy"] = lat
        # control routes: comm cable central→satellite, 24V to heads, 120V supply
        A(id=f"COMM-{sat}", kind="comm_cable", label=f"Comm cable → SAT-{sat}", geom={"type": "Line", "xy": [(-40, H / 2 + 70), sat_xy]},
          props={"spec": "Paige P7162D armored communication cable (legend)"}, upstream="CTRL", source="simulated", verification="unreviewed", hole=n)
        A(id=f"PWR-{sat}", kind="power_120v", label=f"120 V supply → SAT-{sat}", geom={"type": "Line", "xy": [(-30, H / 2 + 80), (sat_xy[0] + 4, sat_xy[1] + 4)]},
          props={"spec": "120 V black/white twisted w/ green ground (legend)"}, upstream=None, source="simulated", verification="unreviewed", hole=n)
        A(id=f"W24-{sat}", kind="control_wire", label=f"24 VAC field wire SAT-{sat}", geom={"type": "Line", "xy": [sat_xy, junction, green]},
          props={"spec": "#14 UF hot per station, #12 UF common (legend)"}, upstream=f"SAT-{sat}", source="simulated", verification="unreviewed", hole=n)

    main_pts.append(pump_xy)
    A(id="ML-1", kind="mainline", label="Mainline loop", geom={"type": "Line", "xy": main_pts},
      props={"material": "PVC Class 160 (legend)", "size": "Unknown"}, upstream="FM-1", source="simulated", verification="unreviewed")
    # shared rough zone spanning holes 3 and 4 (tests no-double-count)
    h3, h4 = holes[2], holes[3]
    zones.append(dict({"id": "R0304", "name": "Rough between 3 & 4", "kind": "rough", "holes": [{"hole": 3, "share": 0.5}, {"hole": 4, "share": 0.5}],
                       "area_sqft": 52000, "anchor": None, "gpm": 120.0}, **ZONE_DEFAULTS["rough"]))
    # practice green — satellite id > 100 on purpose (non-sequential IDs)
    pg_xy = (-20, H / 2 + 15)
    zones.append(dict({"id": "PG", "name": "Practice green", "kind": "practice", "holes": [], "area_sqft": 9000, "anchor": None, "gpm": 75.0},
                      **ZONE_DEFAULTS["practice"]))
    A(id="SAT-104", kind="controller", label="Satellite 104 (practice)", geom={"type": "Point", "xy": (pg_xy[0] - 25, pg_xy[1])},
      props={"manufacturer": "Toro", "model": "Network 8000 satellite"}, upstream="CTRL", source="simulated", verification="unreviewed")
    for k in range(5):
        a = 2 * math.pi * k / 5
        xy = (pg_xy[0] + 22 * math.cos(a), pg_xy[1] + 18 * math.sin(a))
        A(id=f"104-{k+1}", kind="rotor", label=f"104-{k+1}", geom={"type": "Point", "xy": xy},
          props={"manufacturer": "Toro", "model": "655-06-33", "type": "Gear-driven rotary pop-up VIH", "nozzle": "Unknown", "arc": 180,
                 "radius_ft": 62, "rated_gpm": 17.5, "rated_psi": 70, "controller": "SAT-104", "station": k + 1, "status": "ok", "vih": True},
          upstream="PG", zone="PG", source="simulated", verification="unreviewed")
    A(id="QC-PG", kind="quick_coupler", label="Quick coupler QC-PG", geom={"type": "Point", "xy": (pg_xy[0] + 30, pg_xy[1] - 10)},
      props={"model": "Toro 474-00 1\" quick coupler (legend)"}, upstream="ML-1", source="simulated", verification="unreviewed")
    # soil probes
    for pid, zid, xyz in (("P-07", "G07", None), ("P-12", "G12", None), ("P-09F", "F09L", None), ("P-04", "G04", None)):
        h = next(h for h in holes if f"{h['number']:02d}" == zid[1:3])
        A(id=pid, kind="soil_sensor", label=f"Soil probe {pid}", geom={"type": "Point", "latlng": h["green"] if zid.startswith("G") else h["centerline"][0]},
          props={"depths_in": [2, 4, 6], "model": "Simulated multi-depth VWC probe"}, upstream=None, zone=zid, source="simulated", verification="unreviewed")

    # convert xy → latlng
    for a in assets:
        g = a["geom"]
        if "latlng" in g:
            a["geom"] = {"type": g["type"], "coords": g["latlng"]}
        elif g["type"] == "Point":
            a["geom"] = {"type": "Point", "coords": P(*g["xy"])}
        else:
            a["geom"] = {"type": "Line", "coords": [P(*p) for p in g["xy"]]}
    for z in zones:
        if z["id"] == "R0304":
            z["poly"] = [h3["centerline"][1], h4["centerline"][0], h4["centerline"][1], h3["centerline"][0]]
        elif z["id"] == "PG":
            z["poly"] = ring(P, pg_xy[0], pg_xy[1], 16, 12, 12)
        else:
            h = holes[int(z["id"][1:3]) - 1]
            z["poly"] = h["green_poly"] if z["kind"] == "green" else (h["tee_poly"] if z["kind"] == "tee" else h["fairway"])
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
