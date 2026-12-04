"""Fairway — local prototype server (Python stdlib only).  Run:  python3 server.py
Serves the UI at http://127.0.0.1:8640 and a JSON API backed by SQLite (data/fairway.db).
Advisory mode only: nothing here issues equipment commands."""
from __future__ import annotations

import base64
import json
import math
import os
import sqlite3
import sys
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

import auth as A
import engine
import scheduler
import seed as S
import weatherlink as WL

ROOT = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(ROOT, "data", "fairway.db")
PORT = int(os.environ.get("FAIRWAY_PORT", "8640"))
HOST = os.environ.get("FAIRWAY_HOST", "127.0.0.1")
TZ = ZoneInfo("America/Detroit")
LOCK = threading.RLock()


# ------------------------------------------------------------------ storage
def conn():
    c = sqlite3.connect(DB, check_same_thread=False)
    c.execute("create table if not exists docs(course text, kind text, id text, data text, primary key(course, kind, id))")
    c.execute("create table if not exists courses(id text primary key, name text, city text, aliases text, lat real, lng real, flagship int, data text)")
    A.schema(c)
    return c


CX = None


def put(course, kind, id_, data):
    CX.execute("insert or replace into docs values(?,?,?,?)", (course, kind, str(id_), json.dumps(data)))


def get(course, kind, id_):
    r = CX.execute("select data from docs where course=? and kind=? and id=?", (course, kind, str(id_))).fetchone()
    return json.loads(r[0]) if r else None


def all_(course, kind):
    return [json.loads(r[0]) for r in CX.execute("select data from docs where course=? and kind=? order by id", (course, kind))]


def delete(course, kind, id_):
    CX.execute("delete from docs where course=? and kind=? and id=?", (course, kind, str(id_)))


# ------------------------------------------------------------------ seed
OSM_HOLES = "osm-2026-12"   # bump when geo/<id>_osm.json changes, so existing databases pick up the new holes


def seed_directory():
    """The searchable courses: names, true centres and 18 holes from OpenStreetMap. Safe to run on every start:
    it never touches a course's irrigation data, its members, or courses that users created."""
    for cid, name, city, aliases, lat, lng, flag in S.COURSES:
        data = {"location": "course centre from OpenStreetMap holes (ODbL)" if cid != "um" else "OpenStreetMap routing (ODbL)", "holes_from": OSM_HOLES}
        old = CX.execute("select data from courses where id=?", (cid,)).fetchone()
        if old:
            CX.execute("update courses set name=?, city=?, aliases=?, lat=?, lng=?, flagship=? where id=?", (name, city, aliases, lat, lng, int(flag), cid))
        else:
            CX.execute("insert into courses values(?,?,?,?,?,?,?,?)", (cid, name, city, aliases, lat, lng, int(flag), json.dumps(data)))
        if cid != "um" and (not old or json.loads(old[0] or "{}").get("holes_from") != OSM_HOLES):
            CX.execute("delete from docs where course=? and kind='hole'", (cid,))
            for h in S.holes_from_osm(cid):
                put(cid, "hole", h["id"], h)
            CX.execute("update courses set data=? where id=?", (json.dumps(data), cid))
    CX.commit()


DEMO_ACCOUNTS = [  # created once if missing; a changed password is kept. Shared in README for the class demo.
    ("umich", "GoBlue-Fairway26", "U-M Golf Course superintendent", [("um", "superintendent")]),
    ("umtech", "GoBlue-Tech26", "Irrigation tech", [("um", "technician")]),
    ("huronhills", "HuronHills-2026", "Huron Hills superintendent", [("huron-hills", "superintendent"), ("um", "superintendent")]),
]


def ensure_demo_accounts():
    now = datetime.now(TZ).isoformat(timespec="seconds")
    for username, pw, name, roles in DEMO_ACCOUNTS:
        u = A.user_by_name(CX, username)
        if not u:
            u = A.create_user(CX, username, pw, name, now)
            for cid, role in roles:
                A.add_member(CX, u["id"], cid, role, now, "demo setup")
    CX.commit()


def seed_all():
    seed_directory()
    seed_um()


def seed_um():
    """The fully filled-in U-M demo (simulated summer scenario). Reset puts back only this course."""
    CX.execute("delete from docs where course='um'")
    holes, zones, assets = S.build_um()
    cfg = {"allowed_start": "21:00", "allowed_end": "06:00", "pump_gpm": 300, "pump_note": "Pump station rated 900 GPM; Pump 1 offline for bearing repair (scenario) — 300 GPM available", "max_concurrent": 6, "round_hours": 4.5,
           "buffer_min": 30, "wind_max_mph": 15, "freeze_f": 36, "tz": "America/Detroit", "mode": "advisory",
           "hydraulics": dict(HYD_DEFAULTS),
           "scenario": {"label": "DEMO SCENARIO — simulated summer operations (not observed data)", "date": S.SCENARIO_DATE, "now": S.SCENARIO_NOW},
           "basemap": {"provider": "Esri World Imagery", "google_key": bool(os.environ.get("GOOGLE_MAPS_API_KEY"))}}
    put("um", "config", "course", cfg)
    for h in holes:
        put("um", "hole", h["id"], h)
    for a in assets:
        a.setdefault("history", [])
        a.setdefault("service", [])
        put("um", "asset", a["id"], a)
    dts = ["2026-07-12", "2026-07-13", "2026-07-14"]
    et0s = [0.21, 0.24, 0.23]
    for d, e in zip(dts, et0s):
        put("um", "weather", f"{d}:station", {"date": d, "source": "station", "kind": "observed", "et0": e,
                                               "rain_in": 0.05 if d == "2026-07-13" else 0.0, "temp_max_f": 88, "rh_min": 38,
                                               "wind_mph": 6, "solar_mj": 26, "label": "simulated station"})
    put("um", "event", "rain-manual-0713", {"id": "rain-manual-0713", "type": "rain", "zone_id": "all", "date": "2026-07-13",
                                            "inches": 0.06, "source": "manual", "who": "superintendent", "why": "Clubhouse gauge read 7:00 AM"})
    put("um", "weather", "2026-07-15:forecast", {"date": "2026-07-15", "source": "provider", "kind": "forecast", "rain_in": 0.40, "prob": 0.70,
                                                 "et0": 0.22, "note": "Rain expected 16 Jul afternoon", "label": "simulated forecast"})
    put("um", "weather", "2026-07-16:forecast", {"date": "2026-07-16", "source": "provider", "kind": "forecast", "rain_in": 0.40, "prob": 0.70, "et0": 0.15})
    hours = []
    for k in range(10):
        ts = datetime(2026, 7, 15, 21, 0, tzinfo=TZ) + timedelta(hours=k)
        hours.append({"ts": ts.isoformat(), "wind_mph": 18 if k == 6 else 6, "temp_f": 68 - k})
    put("um", "wxhours", "2026-07-15", hours)
    # back-solve anchors so the scenario lands on its targets deterministically
    zone_gross = {}
    for z in zones:
        z["aliases"] = [z["id"], z["name"]]
        target = S.SCENARIO_TARGETS.get(z["id"], 0.74 + 0.08 * ((sum(map(ord, z["id"])) % 5) / 5))
        days_tpl = [engine.merge_day(d, [{"source": "manual", "inches": 0.06}] if d == "2026-07-13" else [{"source": "station", "inches": 0.0}],
                                     [], [{"source": "station", "inches": e}]) for d, e in zip(dts, et0s)]
        anchor_frac, g = 0.80, 0.0

        def end_frac(af, gg):
            ds = [dict(x, irr_gross_in=gg) for x in days_tpl]
            b = engine.run_balance(z, {"frac": af}, ds)
            return b["S"] / b["taw"]
        if end_frac(anchor_frac, 0.0) > target:
            lo, hi = 0.0, anchor_frac
            for _ in range(40):
                m = (lo + hi) / 2
                lo, hi = (lo, m) if end_frac(m, 0.0) > target else (m, hi)
            anchor_frac = (lo + hi) / 2
        else:
            lo, hi = 0.0, z["max_daily_gross_in"] * 3
            for _ in range(40):
                m = (lo + hi) / 2
                lo, hi = (m, hi) if end_frac(anchor_frac, m) < target else (lo, m)
            g = round((lo + hi) / 2, 3)
        z["anchor"] = {"date": "2026-07-11", "frac": round(anchor_frac, 3), "source": "Handheld TDR survey 11 Jul (simulated)"}
        zone_gross[z["id"]] = g
    for z in zones:
        if z["id"] == "F14R":
            z["precip_rate_in_hr"] = None
            z["rate_source"] = None
        put("um", "zone", z["id"], z)
    # controller run logs (night of each day) — T05 missing 13 Jul on purpose (unknown ≠ zero)
    for d in dts:
        start = datetime.fromisoformat(d + "T21:15:00").replace(tzinfo=TZ)
        slot, k, batch_max = start, 0, 0
        for z in zones:
            if z["id"] == "T05" and d == "2026-07-13":
                continue
            g = zone_gross[z["id"]]
            if g <= 0:
                put("um", "event", f"ctl-{d}-{z['id']}", {"id": f"ctl-{d}-{z['id']}", "type": "no_water", "zone_id": z["id"], "date": d,
                                                          "source": "controller", "note": "Program skipped (controller log)"})
                continue
            rate = z["precip_rate_in_hr"] or 0.45
            mins = round(60 * g / rate, 1)
            s0 = slot
            put("um", "event", f"ctl-{d}-{z['id']}", {"id": f"ctl-{d}-{z['id']}", "type": "irrigation", "zone_id": z["id"], "date": d,
                                                      "gross_in": g, "minutes": mins, "start": s0.isoformat(),
                                                      "end": (s0 + timedelta(minutes=mins)).isoformat(), "gpm": z.get("gpm"),
                                                      "source": "controller", "note": "Controller run log (simulated)"})
            k += 1
            batch_max = max(batch_max, mins) if k % 6 != 1 else mins
            if k % 6 == 0:
                slot = slot + timedelta(minutes=batch_max + 2)
    # sensor readings
    def vwc(frac, wp=0.06, fc=0.24):
        return round(wp + frac * (fc - wp), 3)
    put("um", "reading", "P-07", {"id": "P-07", "zone_id": "G07", "ts": "2026-07-15T05:45:00-04:00", "vwc": vwc(0.38), "depth_in": 3,
                                   "wp": 0.06, "fc": 0.24, "calibrated": True, "quality": "ok", "battery_pct": 81, "device": "P-07", "units": "m3/m3",
                                   "trend": [vwc(x) for x in (0.62, 0.55, 0.49, 0.44, 0.38)], "label": "simulated"})
    put("um", "reading", "P-04", {"id": "P-04", "zone_id": "G04", "ts": "2026-07-15T05:40:00-04:00", "vwc": vwc(0.81), "depth_in": 3,
                                   "wp": 0.06, "fc": 0.24, "calibrated": True, "quality": "ok", "battery_pct": 77, "device": "P-04", "units": "m3/m3",
                                   "trend": [vwc(x) for x in (0.9, 0.86, 0.84, 0.83, 0.81)], "label": "simulated"})
    put("um", "reading", "P-09F", {"id": "P-09F", "zone_id": "F09L", "ts": "2026-07-15T05:30:00-04:00", "vwc": vwc(0.44, 0.10, 0.36),
                                    "depth_in": 4, "wp": 0.10, "fc": 0.36, "calibrated": True, "quality": "ok", "battery_pct": 64, "device": "P-09F",
                                    "units": "m3/m3", "trend": [vwc(x, 0.10, 0.36) for x in (0.6, 0.55, 0.5, 0.47, 0.44)], "label": "simulated"})
    put("um", "reading", "P-12", {"id": "P-12", "zone_id": "G12", "ts": "2026-07-13T02:10:00-04:00", "vwc": vwc(0.74), "depth_in": 3,
                                   "wp": 0.06, "fc": 0.24, "calibrated": True, "quality": "ok", "battery_pct": 3, "device": "P-12", "units": "m3/m3",
                                   "trend": [vwc(x) for x in (0.8, 0.78, 0.74)], "label": "simulated"})
    # tee times (existing) for 15 & 16 Jul
    for d, last in (("2026-07-15", "15:30"), ("2026-07-16", "15:00")):
        t = datetime.fromisoformat(d + "T06:30:00")
        endt = datetime.fromisoformat(d + "T" + last + ":00")
        while t <= endt:
            tid = f"{d} {t.strftime('%H:%M')}"
            put("um", "teetime", tid, {"date": d, "time": t.strftime("%H:%M"), "players": 4, "type": "standard", "source": "seed (simulated booking export)"})
            t += timedelta(minutes=10)
    put("um", "blackout", "mow-0716", {"id": "mow-0716", "start": "2026-07-16T05:15:00-04:00", "end": "2026-07-16T06:30:00-04:00",
                                       "reason": "Greens mowing (manual blackout)"})
    # existing controller program (imported schedule baseline)
    for z in zones:
        mins = {"green": 12, "tee": 15, "fairway": 20, "rough": 25, "practice": 12}[z["kind"]]
        put("um", "schedule", f"base-{z['id']}", {"zone_id": z["id"], "date": S.SCENARIO_DATE, "start": "21:30", "minutes": mins,
                                                   "recurrence": "daily", "program": "Program A (existing)", "source": "seed baseline"})
    # flow telemetry — night 14→15 Jul (simulated). A meter sits before every field valve (FS-<zone>) and at the master valve (FM-1).
    # The master reads what the zones draw plus anything lost on the mainline: F10R loses 45 GPM after its field valve (WO-101), so small
    # against the whole course that the master-vs-schedule check misses it and only FS-F10R shows it; T03 has a plugged
    # nozzle (low flow), the mainline weeps 30 GPM from 01:20 to 02:45 while zones run (too small for the master-vs-schedule check)
    # and 38 GPM off-cycle 04:15-05:00 (WO-102).
    import random
    rng = random.Random(7)
    zone_factor = {"T03": 0.64}
    runs = [e for e in all_("um", "event") if e["type"] == "irrigation" and e["date"] == "2026-07-14"]
    t = datetime(2026, 7, 14, 21, 0, tzinfo=TZ)
    while t <= datetime(2026, 7, 15, 6, 0, tzinfo=TZ):
        act = [r for r in runs if datetime.fromisoformat(r["start"]) <= t < datetime.fromisoformat(r["end"])]
        exp = sum((r.get("gpm") or 0) for r in act)
        hi = [r for r in act if r["zone_id"] == "F10R"]
        actual = {}
        for r in act:
            g = r.get("gpm") or 0
            actual[r["zone_id"]] = (g + 45) if r["zone_id"] == "F10R" else g * zone_factor.get(r["zone_id"], 1.0)  # F10R: broken swing joint, +45 GPM
        leak = 30 if datetime(2026, 7, 15, 1, 20, tzinfo=TZ) <= t < datetime(2026, 7, 15, 2, 45, tzinfo=TZ) else 0
        obs = sum(actual.values()) + leak
        psi = 77 if exp == 0 else (58 if hi else 74)
        if datetime(2026, 7, 15, 4, 15, tzinfo=TZ) <= t <= datetime(2026, 7, 15, 5, 0, tzinfo=TZ):
            obs, psi = 38, 69
        put("um", "telemetry", t.isoformat(), {"ts": t.isoformat(), "meter": "FM-1", "gpm": round(obs, 1), "expected_gpm": round(exp, 1),
                                               "psi": psi, "pt": "PT-1", "label": "simulated"})
        for r in act:
            z = r["zone_id"]
            put("um", "zoneflow", f"{t.isoformat()}|{z}", {"ts": t.isoformat(), "meter": f"FS-{z}", "zone": z, "expected_gpm": round(r.get("gpm") or 0, 1),
                                                           "gpm": round(actual[z] * (1 + rng.uniform(-0.015, 0.015)), 1), "label": "simulated"})
        t += timedelta(minutes=5)
    seed_workorders()
    CX.commit()


def seed_workorders():
    """Three open work orders that match the scenario's alerts (simulated)."""
    A = {a["id"]: a for a in all_("um", "asset")}
    ml = A["ML-12"]["geom"]["coords"]
    h73 = A["7-3"]
    h73["props"]["status"] = "needs repair"
    put("um", "asset", "7-3", h73)
    wos = [
        {"id": "WO-101", "type": "Lateral break / stuck valve", "priority": "urgent", "asset_id": "10-29", "coords": A["10-29"]["geom"]["coords"],
         "title": "Leak inside Fairway 10 right: check head 10-29 and its lateral",
         "note": "FS-F10R, the meter before F10R's field valve, read about 45 GPM more than its heads should draw (00:15-00:35). The master meter barely noticed, so it is this zone. Pressure dropped to 58 psi. Wet, soft turf around 10-29 this morning, right side about 150 yd out. Look for a broken swing joint, a stuck-open valve-in-head or a split lateral fitting.",
         "alert_id": "AL-zoneleak-F10R", "created_at": "2026-07-15T05:50:00-04:00", "assigned_to": "Irrigation tech"},
        {"id": "WO-102", "type": "Mainline leak", "priority": "high", "asset_id": "ML-12", "coords": ml[len(ml) // 2],
         "title": "Off-cycle flow: walk mainline ML-12 for a leak",
         "note": "38 GPM through FM-1 from 04:15 to 05:00 with nothing scheduled. Close IV-12 first and watch FM-1; if flow stops, the leak is on this run. Pin is where I saw standing water.",
         "alert_id": "AL-offcycle", "created_at": "2026-07-15T05:55:00-04:00", "assigned_to": "Irrigation tech"},
        {"id": "WO-103", "type": "Head adjustment", "priority": "normal", "asset_id": "7-3", "coords": h73["geom"]["coords"],
         "title": "Head 7-3 throwing onto the collar",
         "note": "Arc has drifted about 30 degrees left and is soaking the collar and bunker face. Reset the arc and check the nozzle.",
         "created_at": "2026-07-14T16:20:00-04:00", "assigned_to": ""},
    ]
    for w in wos:
        w.update({"status": "open", "created_by": "superintendent", "updates": [], "label": "simulated scenario"})
        put("um", "workorder", w["id"], w)


# ------------------------------------------------------------------ compute
BALANCE_DEFAULTS = {"zone_tolerance_pct": 15,   # a field-valve meter this far from its heads' expected draw is flagged
                    "main_tolerance_pct": 3,    # master minus field-valve meters, as a share of master flow
                    "min_gpm": 10,              # ignore differences smaller than this (meter accuracy)
                    "min_readings": 2}          # consecutive readings before a mainline finding
HYD_DEFAULTS = {"pump_setpoint_psi": 85, "baseline_psi": 78, "head_psi": None, "low_alert_pct": 80, "high_alert_psi": 100,
                "flow_tolerance_pct": 25, "drain_down_min": 15}


def balance_cfg(course):
    return {**BALANCE_DEFAULTS, **(cfg_of(course).get("balance") or {})}


def flow_balance(course):
    """Leak check from flow meters: each field-valve meter against the flow its heads should draw (leak or blockage inside the zone),
    and the master meter against the sum of the field-valve meters at the same moment (water lost on the mainline in between)."""
    bc = balance_cfg(course)
    assets = all_(course, "asset")
    zones = {z["id"]: z for z in all_(course, "zone")}
    meters = [a for a in assets if a["kind"] == "flow_meter"]
    zone_m = {a["id"]: a for a in meters if a["props"].get("role") == "zone" and a["props"].get("zone")}
    master = next((a for a in meters if a["props"].get("role") == "master"), None) or next((a for a in meters if a["id"] == "FM-1"), None)
    zf = sorted(all_(course, "zoneflow"), key=lambda r: r["ts"])
    out = {"master": master and master["id"], "zone_meters": len(zone_m), "settings": bc, "series": [], "zones": [], "findings": []}
    if not zone_m or not zf:
        return out
    # 1) zone by zone: median of its readings while it ran vs the heads' expected draw
    by_zone = {}
    for r in zf:
        by_zone.setdefault(r["zone"], []).append(r)
    for zid, rs in by_zone.items():
        meas = sorted(r["gpm"] for r in rs)[len(rs) // 2]
        exp = sorted(r.get("expected_gpm") or (zones.get(zid) or {}).get("gpm") or 0 for r in rs)[len(rs) // 2]
        if not exp:
            continue
        diff, pct = meas - exp, 100 * (meas - exp) / exp
        state = "ok"
        if abs(diff) >= bc["min_gpm"] and abs(pct) > bc["zone_tolerance_pct"]:
            state = "high" if diff > 0 else "low"
        z = zones.get(zid) or {}
        out["zones"].append({"zone": zid, "name": z.get("name", zid), "meter": rs[0]["meter"], "expected_gpm": round(exp, 1), "measured_gpm": round(meas, 1),
                             "diff_gpm": round(diff, 1), "pct": round(pct, 1), "state": state, "readings": len(rs), "from": rs[0]["ts"], "to": rs[-1]["ts"],
                             "series": [[r["ts"], r["gpm"], r.get("expected_gpm")] for r in rs]})
    out["zones"].sort(key=lambda r: (r["state"] == "ok", -abs(r["pct"])))
    # 2) the mainline: master minus the field-valve meters, reading by reading
    zsum = {}
    for r in zf:
        zsum.setdefault(r["ts"], []).append(r)
    tel = sorted([t for t in all_(course, "telemetry") if master and t.get("meter") == master["id"] and t.get("gpm") is not None], key=lambda t: t["ts"])
    run, runs_ = [], []
    for t in tel:
        zs = zsum.get(t["ts"], [])
        if not zs:
            continue  # off-cycle flow (no field valve open) is the off-cycle alert's job
        s_ = sum(r["gpm"] for r in zs)
        un = t["gpm"] - s_
        out["series"].append({"ts": t["ts"], "master": t["gpm"], "zones": round(s_, 1), "unaccounted": round(un, 1), "open": [r["zone"] for r in zs]})
        bad = un >= bc["min_gpm"] and un > bc["main_tolerance_pct"] / 100 * t["gpm"]
        if bad:
            run.append(out["series"][-1])
        elif run:
            runs_.append(run); run = []
    if run:
        runs_.append(run)
    for rn in runs_:
        if len(rn) < bc["min_readings"]:
            continue
        avg = sum(r["unaccounted"] for r in rn) / len(rn)
        always = set.intersection(*[set(r["open"]) for r in rn])
        out["findings"].append({"type": "mainline", "from": rn[0]["ts"], "to": rn[-1]["ts"], "gpm": round(avg, 1),
                                "pct": round(100 * avg / (sum(r["master"] for r in rn) / len(rn)), 1), "readings": len(rn), "open_throughout": sorted(always)})
    for z in out["zones"]:
        if z["state"] != "ok":
            out["findings"].append({"type": "zone_" + z["state"], **{k: z[k] for k in ("zone", "name", "meter", "expected_gpm", "measured_gpm", "diff_gpm", "pct", "from", "to")}})
    return out


def hyd_of(course):
    return {**HYD_DEFAULTS, **(cfg_of(course).get("hydraulics") or {})}


def zone_rated_psi(course):
    """Median rated pressure of each zone's heads."""
    by = {}
    for a in all_(course, "asset"):
        if a["kind"] in ("rotor", "spray") and a.get("zone") and a["props"].get("rated_psi"):
            by.setdefault(a["zone"], []).append(float(a["props"]["rated_psi"]))
    return {k: sorted(v)[len(v) // 2] for k, v in by.items()}


def cfg_of(course):
    return get(course, "config", "course") or {"allowed_start": "21:00", "allowed_end": "06:00", "pump_gpm": 800, "max_concurrent": 6,
                                                "round_hours": 4.5, "buffer_min": 30, "wind_max_mph": 15, "freeze_f": 36, "tz": "America/Detroit",
                                                "mode": "advisory", "setup": True}


def now_for(course):
    c = cfg_of(course)
    if c.get("scenario"):
        return datetime.fromisoformat(c["scenario"]["now"])
    return datetime.now(TZ)


def zone_days(course, z, d):
    weather = all_(course, "weather")
    events = all_(course, "event")
    a = date.fromisoformat(z["anchor"]["date"]) if z.get("anchor") else d - timedelta(days=3)
    out = []
    cur = a + timedelta(days=1)
    while cur < d:
        ds = cur.isoformat()
        rain = [{"source": w["source"], "inches": w.get("rain_in"), "kind": w["kind"]} for w in weather if w["date"] == ds]
        rain += [{"source": e.get("source", "manual"), "inches": e["inches"], "kind": "observed"} for e in events
                 if e["type"] == "rain" and e["date"] == ds and e.get("zone_id") in ("all", z["id"])]
        irr = [{"id": e["id"], "gross_in": e.get("gross_in"), "no_water": e["type"] == "no_water", "source": e.get("source"), "start": e.get("start")}
               for e in events if e["type"] in ("irrigation", "no_water") and e["date"] == ds and e["zone_id"] == z["id"]]
        et0 = [{"source": w["source"], "inches": w.get("et0")} for w in weather if w["date"] == ds and w["kind"] == "observed"]
        et0 += [{"source": "manual", "inches": e["inches"]} for e in events if e["type"] == "et0" and e["date"] == ds]
        out.append(engine.merge_day(ds, rain, irr, et0))
        cur += timedelta(days=1)
    return out


def latest_moisture(course, z, asof):
    cands = [r for r in all_(course, "reading") if r.get("zone_id") == z["id"]]
    cands += [dict(e, id=e.get("device", "handheld"), calibrated=e.get("calibrated", True), quality="ok")
              for e in all_(course, "event") if e["type"] == "moisture" and e["zone_id"] == z["id"]]
    cands = [c for c in cands if datetime.fromisoformat(c["ts"]) <= asof]
    return sorted(cands, key=lambda c: c["ts"])[-1] if cands else None


def compute_recs(course, d, cause=None):
    asof = now_for(course)
    weather = all_(course, "weather")
    fc = next((w for w in weather if w["date"] == d.isoformat() and w["kind"] == "forecast"), None)
    forecast = {"rain_in": fc["rain_in"], "prob": fc.get("prob"), "note": fc.get("note")} if fc else None
    overrides = {o["zone_id"]: o for o in sorted(all_(course, "override"), key=lambda o: o["at"]) if o["date"] == d.isoformat()}
    recs = []
    hyd, rated = hyd_of(course), zone_rated_psi(course)
    for z0 in all_(course, "zone"):
        op = z0.get("operating_psi") or hyd.get("head_psi")
        z, pinfo = engine.pressure_adjust(z0, op, z0.get("rate_psi") or rated.get(z0["id"]), rated.get(z0["id"]))
        if pinfo:
            pinfo["source"] = "zone setting" if z0.get("operating_psi") else "course default"
        r = engine.recommend(z, z.get("anchor"), zone_days(course, z, d), latest_moisture(course, z, asof), forecast, asof,
                             override=overrides.get(z["id"]))
        if r["action"] == "Hold" and not r.get("held_for_rain") is None:
            pass
        # critical floor: too dry to wait for forecast rain
        if r.get("held_for_rain") and r["frac"] <= z.get("critical", 0):
            r = engine.recommend(z, z.get("anchor"), zone_days(course, z, d), latest_moisture(course, z, asof), None, asof,
                                 override=overrides.get(z["id"]))
            r["reasons"].insert(0, f"Below critical {z['critical']*100:.0f}% — too dry to wait for forecast rain")
        if pinfo:
            r["pressure"] = pinfo
            if abs(pinfo["flow_factor"] - 1) >= 0.005:
                r["reasons"].append(f"Pressure: heads at {pinfo['operating_psi']:g} psi vs {pinfo['reference_psi']:g} psi reference, so flow and precip rate x{pinfo['flow_factor']}")
            r["reasons"] += ["Pressure: " + n for n in pinfo["notes"]]
        r["zone_gpm"] = z.get("gpm")
        r["holes"] = z.get("holes", [])
        r["override"] = overrides.get(z["id"])
        r["date"] = d.isoformat()
        # history / why-changed
        key = f"{d.isoformat()}:{z['id']}"
        hist = get(course, "rechist", key) or []
        sig = [r["action"], r.get("gross_in"), r.get("runtime_min"), r.get("frac")]
        if not hist or hist[-1]["sig"] != sig:
            prev = hist[-1] if hist else None
            why = []
            if prev:
                if prev["action"] != r["action"]:
                    why.append(f"{prev['action']} → {r['action']}")
                if prev.get("gross_in") != r.get("gross_in"):
                    why.append(f"gross {prev.get('gross_in')} → {r.get('gross_in')} in")
                if prev.get("frac") != r.get("frac"):
                    why.append(f"stored {prev.get('frac')} → {r.get('frac')}")
            hist.append({"sig": sig, "action": r["action"], "gross_in": r.get("gross_in"), "runtime_min": r.get("runtime_min"),
                         "frac": r.get("frac"), "at": datetime.now(TZ).isoformat(timespec="seconds"),
                         "cause": cause or ("initial" if not prev else "recalculated"), "why": why})
            put(course, "rechist", key, hist[-10:])
        r["history"] = hist
        recs.append(r)
    CX.commit()
    return recs


def plan_for(course, d, recs):
    cfg = cfg_of(course)
    zones = {z["id"]: z for z in all_(course, "zone")}
    items = []
    for r in recs:
        if r["action"] == "Water" and r.get("runtime_min"):
            z = zones[r["zone_id"]]
            gpm = r.get("zone_gpm") or z.get("gpm") or (r["gallons"] / r["runtime_min"] if r.get("gallons") else 0)
            items.append({"zone_id": r["zone_id"], "kind": r["kind"], "cycles": r["cycles"], "soak_min": r["soak_min"], "gpm": gpm})
    nd = (d + timedelta(days=1)).isoformat()
    tees = [t for t in all_(course, "teetime") if t["date"] in (d.isoformat(), nd)]
    conf = get(course, "coverage", d.isoformat())
    sch = scheduler.schedule(d, items, cfg, tees, all_(course, "blackout"), get(course, "wxhours", d.isoformat()) or [],
                             coverage_confirmed=bool(conf))
    sch["coverage_confirmation"] = conf
    sch["approved"] = get(course, "plan", d.isoformat())
    return sch


def usage_for(course, d, recs, plan):
    zones = all_(course, "zone")
    agg = engine.aggregate_gallons(zones, recs)
    sched_ids = {p["zone_id"] for p in plan["placements"]}
    agg["scheduled_gallons"] = sum(v for k, v in agg["by_zone"].items() if k in sched_ids)
    zmap = {z["id"]: z for z in zones}
    base, base_rows = 0, []
    for s in all_(course, "schedule"):
        if s["date"] != d.isoformat() and s.get("recurrence") != "daily":
            continue
        z = zmap.get(s["zone_id"])
        if not z:
            continue
        g = z.get("gpm") * s["minutes"] if z.get("gpm") else None
        if g is not None:
            base += g
        rate = z.get("precip_rate_in_hr")
        base_rows.append({"zone_id": z["id"], "program": s.get("program"), "start": s["start"], "minutes": s["minutes"],
                          "depth_in": round(s["minutes"] * rate / 60, 3) if rate else None, "gallons": round(g) if g else None,
                          "source": s.get("source")})
    prev = (d - timedelta(days=1)).isoformat()
    logged = sum((e.get("gpm") or 0) * (e.get("minutes") or 0) for e in all_(course, "event") if e["type"] == "irrigation" and e["date"] == prev)
    tel = [t for t in all_(course, "telemetry") if t.get("expected_gpm") is not None and t["ts"] >= prev + "T21" and t["ts"] <= d.isoformat() + "T06:01"]
    metered = sum(t["gpm"] * 5 for t in tel)
    agg.update({"baseline_gallons": round(base), "baseline_rows": base_rows, "projected_savings": round(base - agg["course"]) if base else None,
                "logged_prev_night": round(logged), "metered_prev_night": round(metered) if tel else None,
                "peak_gpm": plan["peak_gpm"], "pump_gpm": plan["pump_gpm"], "utilization_pct": plan["utilization_pct"]})
    return agg


def pressure_limits(props, hyd):
    base = float(props.get("baseline_psi") or hyd["baseline_psi"])
    lo = float(props["low_alert_psi"]) if props.get("low_alert_psi") not in (None, "") else base * hyd["low_alert_pct"] / 100
    hi = props.get("high_alert_psi") if props.get("high_alert_psi") not in (None, "") else hyd.get("high_alert_psi")
    return round(lo, 1), (float(hi) if hi else None), base


def alerts_for(course):
    out = []
    alltel = sorted(all_(course, "telemetry"), key=lambda t: t["ts"])
    tel = [t for t in alltel if t.get("gpm") is not None and t.get("expected_gpm") is not None]  # controller-matched flow log
    hyd = hyd_of(course)
    tol = (hyd.get("flow_tolerance_pct") or 25) / 100
    runs = [e for e in all_(course, "event") if e["type"] == "irrigation" and e.get("start")]
    drain = timedelta(minutes=hyd.get("drain_down_min") or 15)

    def active(ts):
        return [r for r in runs if datetime.fromisoformat(r["start"]) <= ts < datetime.fromisoformat(r["end"])]

    def last_end(ts):
        ends = [datetime.fromisoformat(r["end"]) for r in runs if datetime.fromisoformat(r["end"]) <= ts]
        return max(ends) if ends else None
    off, hi = [], {}
    for t in tel:
        ts = datetime.fromisoformat(t["ts"])
        act = active(ts)
        if not act:
            le = last_end(ts)
            if t["gpm"] > 5 and (le is None or ts - le > drain):
                off.append(t)
        else:
            exp = t["expected_gpm"]
            if exp and abs(t["gpm"] - exp) / exp > tol:
                key = tuple(sorted(r["zone_id"] for r in act))
                hi.setdefault(key, []).append(t)
    if off:
        out.append({"id": "AL-offcycle", "severity": "high", "type": "Off-cycle flow",
                    "symptom": f"FM-1 read {max(t['gpm'] for t in off):.0f} GPM with no zones scheduled, {off[0]['ts'][11:16]}–{off[-1]['ts'][11:16]} (after {int(drain.total_seconds() // 60)} min drain-down allowance)",
                    "time": off[0]["ts"], "affected": ["FM-1", "ML-1"], "action": "Close isolation valves sequentially (start IV-12, IV-13) and watch FM-1 to bracket the leak; walk mainline at first light.",
                    "evidence": "measured (simulated telemetry)"})
    if hi:
        sets = [set(k) for k in hi]
        common = set.intersection(*sets) if sets else set()
        pts = sorted([p for v in hi.values() for p in v], key=lambda t: t["ts"])
        o, e = pts[0]["gpm"], pts[0]["expected_gpm"]
        key = sorted(common) or sorted(sets[0])
        out.append({"id": "AL-flow", "severity": "medium", "type": "High flow while watering" if o > e else "Low flow while watering",
                    "symptom": f"FM-1 {o:.0f} GPM vs {e:.0f} expected ({100*(o-e)/e:+.0f}%) {pts[0]['ts'][11:16]}–{pts[-1]['ts'][11:16]}; zones common to every abnormal reading: {', '.join(key)}; pressure {pts[0].get('psi')} psi (baseline {hyd['baseline_psi']:g})",
                    "time": pts[0]["ts"], "affected": key, "action": "Inspect for broken head / stuck-open VIH or lateral break on the listed zones.",
                    "evidence": "measured vs controller intent (simulated telemetry)"})
    fb = flow_balance(course)
    zstate = {z["zone"]: z for z in fb["zones"]}
    mains = [f for f in fb["findings"] if f["type"] == "mainline"]
    for al in list(out):  # the master-only check can't tell where extra water goes; the field-valve meters can
        if al["id"] != "AL-flow" or not al["affected"] or not all(zstate.get(z, {}).get("state") == "ok" for z in al["affected"]):
            continue
        if any(f["from"] <= al["time"] <= f["to"] for f in mains):
            out.remove(al)  # the same water as the mainline leak alert, which says where it goes
        else:
            al.update(severity="low", type=al["type"] + " (zones read normal at their field valves)",
                      action=f"The meters before the field valves show {', '.join(al['affected'])} drawing normally, so the extra water is not inside "
                             "those zones: check the master meter's calibration and the mainline.")
    for f in fb["findings"]:
        if f["type"] == "mainline":
            out.append({"id": "AL-mainleak-" + f["from"][11:16].replace(":", ""), "severity": "high", "type": "Mainline leak (flow balance)",
                        "symptom": f"{fb['master']} read {f['gpm']:.0f} GPM more than the field-valve meters added up ({f['pct']:.0f}% of master flow), "
                                   f"{f['from'][11:16]}–{f['to'][11:16]}, {f['readings']} readings in a row. Water is leaving between the master valve and the field valves.",
                        "time": f["from"], "affected": [fb["master"]] + f["open_throughout"][:6],
                        "action": "Mainline or a fitting upstream of the field valves. Close isolation valves one at a time during a run and watch the gap close to bracket it; check for wet spots and swivel joints.",
                        "evidence": "master meter vs sum of field-valve meters (simulated telemetry)"})
        else:
            hi_ = f["type"] == "zone_high"
            out.append({"id": f"AL-zone{'leak' if hi_ else 'low'}-{f['zone']}", "severity": "high" if hi_ else "medium",
                        "type": "Leak inside zone (flow balance)" if hi_ else "Low flow in zone (flow balance)",
                        "symptom": f"{f['meter']} before the field valve read {f['measured_gpm']:.0f} GPM; {f['name']}'s heads should draw {f['expected_gpm']:.0f} "
                                   f"({f['pct']:+.0f}%, {f['from'][11:16]}–{f['to'][11:16]}).",
                        "time": f["from"], "affected": [f["zone"], f["meter"]],
                        "action": ("Water is escaping after the field valve: look for a broken or stuck-open head, a cracked lateral or a swing joint on this zone."
                                   if hi_ else "Less water than the heads need: plugged nozzle or filter, a head not popping up, a valve not fully open, or low pressure at the zone."),
                        "evidence": "field-valve meter vs the zone's heads (simulated telemetry)"})
    for s in [a for a in all_(course, "asset") if a["kind"] == "pressure_sensor"]:
        lo_psi, hi_psi, base = pressure_limits(s["props"], hyd)
        rd = [t for t in alltel if t.get("psi") is not None and (t.get("pt") or ("PT-1" if t.get("meter") == "FM-1" else t.get("meter"))) == s["id"]]
        low = [t for t in rd if t["psi"] < lo_psi]
        high = [t for t in rd if hi_psi and t["psi"] > hi_psi]
        ev = lambda xs: "manual reading" if all(t.get("source") == "manual" for t in xs) else "measured (simulated)"
        if low:
            out.append({"id": f"AL-lowpsi-{s['id']}", "severity": "medium", "type": "Low pressure",
                        "symptom": f"{s['id']} {min(t['psi'] for t in low):g} psi (alert below {lo_psi:g} psi; baseline {base:g})",
                        "time": low[0]["ts"], "affected": [s["id"]], "action": "Correlate with high-flow event; check pump discharge and isolation valves.", "evidence": ev(low)})
        if high:
            out.append({"id": f"AL-hipsi-{s['id']}", "severity": "medium", "type": "High pressure",
                        "symptom": f"{s['id']} {max(t['psi'] for t in high):g} psi (alert above {hi_psi:g} psi)",
                        "time": high[0]["ts"], "affected": [s["id"]], "action": "Check pump VFD setpoint and pressure-relief valve; high pressure stresses fittings.", "evidence": ev(high)})
    for m in [a for a in all_(course, "asset") if a["kind"] == "flow_meter" and a["props"].get("max_gpm")]:
        over = [t for t in alltel if t.get("meter") == m["id"] and t.get("gpm") is not None and t["gpm"] > float(m["props"]["max_gpm"])]
        if over:
            out.append({"id": f"AL-maxflow-{m['id']}", "severity": "medium", "type": "Flow above meter limit",
                        "symptom": f"{m['id']} {max(t['gpm'] for t in over):g} GPM (meter set to {float(m['props']['max_gpm']):g} GPM max)",
                        "time": over[0]["ts"], "affected": [m["id"]], "action": "Check for a break downstream of the meter; confirm the meter's rated range.",
                        "evidence": "manual reading" if all(t.get("source") == "manual" for t in over) else "measured (simulated)"})
    asof = now_for(course)
    for r in all_(course, "reading"):
        age = (asof - datetime.fromisoformat(r["ts"])).total_seconds() / 3600
        if age > engine.PROBE_FRESH_H:
            out.append({"id": "AL-stale-" + r["id"], "severity": "low", "type": "Stale device",
                        "symptom": f"{r['id']} last seen {age:.0f} h ago; battery {r.get('battery_pct','?')}%", "time": r["ts"],
                        "affected": [r["id"], r["zone_id"]], "action": "Replace battery / check radio; take a handheld reading meanwhile.", "evidence": "device heartbeat"})
    return out


def course_privacy(course):
    return {**A.DEFAULT_COURSE_PRIVACY, **(cfg_of(course).get("privacy") or {})}


def bundle(course, d, cause=None, user=None, role=None):
    c = CX.execute("select * from courses where id=?", (course,)).fetchone()
    info = {"id": c[0], "name": c[1], "city": c[2], "aliases": c[3], "lat": c[4], "lng": c[5], "flagship": bool(c[6]),
            "role": role, "privacy": course_privacy(course)}
    recs = compute_recs(course, d, cause)
    plan = plan_for(course, d, recs)
    return {"course": info, "config": cfg_of(course), "date": d.isoformat(), "now": now_for(course).isoformat(),
            "holes": all_(course, "hole"), "zones": all_(course, "zone"), "assets": all_(course, "asset"),
            "recs": recs, "plan": plan, "usage": usage_for(course, d, recs, plan), "alerts": alerts_for(course),
            "readings": all_(course, "reading"), "weather": all_(course, "weather"), "events": all_(course, "event"),
            "overrides": all_(course, "override"), "teetimes": all_(course, "teetime"), "schedules": all_(course, "schedule"),
            "blackouts": all_(course, "blackout"), "overlays": all_(course, "overlay"), "imports": all_(course, "import"),
            "telemetry": all_(course, "telemetry"), "workorders": visible_orders(course, user, role), "flow_balance": flow_balance(course),
            "wxlink": wx_public(course)}


# ------------------------------------------------------------------ cloud weather link (no hardware)
WX_EVERY_MIN = 15


def wx_public(course):
    """The link as the browser sees it: never the secret, and only the last 4 characters of the key."""
    lk = get(course, "wxlink", "link")
    if not lk:
        return None
    out = {k: v for k, v in lk.items() if k not in ("api_key", "api_secret")}
    out["key_hint"] = ("…" + lk["api_key"][-4:]) if lk.get("api_key") else None
    out["every_min"] = WX_EVERY_MIN
    return out


def wx_store(course, obs, provider):
    """Write one reading into that day's weather record. Sample readings are kept apart (source 'sample'),
    so made-up numbers never reach a real watering plan."""
    local = datetime.fromisoformat(obs["ts"]).astimezone(TZ).date().isoformat() if obs.get("ts") else datetime.now(TZ).date().isoformat()
    sample = provider == "sample"
    key = f"{local}:{'sample' if sample else 'cloud'}"
    rec = WL.to_daily(obs, local, get(course, "weather", key))
    rec["label"] = "sample data (not a real station)" if sample else "WeatherLink cloud"
    if sample:
        rec["source"], rec["kind"] = "sample", "sample"
    put(course, "weather", key, rec)
    return rec


def wx_fetch(lk):
    if lk.get("provider") == "sample":
        return WL.parse_current(WL.sample_payload())
    return WL.fetch_current(lk.get("station_id"), lk.get("api_key"), lk.get("api_secret"))


def wx_sync(course, lk):
    """Fetch outside the database lock, then save under it. Returns (record or None, error or None)."""
    try:
        obs, err = wx_fetch(lk), None
    except WL.LinkError as e:
        obs, err = None, str(e)
    with LOCK:
        cur = get(course, "wxlink", "link")
        if not cur:
            return None, "The weather link was removed."
        now = datetime.now(TZ).isoformat(timespec="seconds")
        cur["last_try"] = now
        rec = None
        if obs:
            rec = wx_store(course, obs, cur.get("provider"))
            cur.update(last_sync=now, last_obs=obs, status="ok", error=None)
        else:
            cur.update(status="error", error=err)
        put(course, "wxlink", "link", cur)
        CX.commit()
    return rec, err


def wx_loop():
    import time
    while True:
        time.sleep(WX_EVERY_MIN * 60)
        with LOCK:
            links = [(r[0], json.loads(r[1])) for r in CX.execute("select course, data from docs where kind='wxlink' and id='link'")]
        for course, lk in links:
            try:
                wx_sync(course, lk)
            except Exception:  # noqa: one station's trouble must not stop the others
                import traceback
                traceback.print_exc()


def unlocked(fn, *a):
    """Run a slow network call without holding the database lock (the request handler holds it once)."""
    LOCK.release()
    try:
        return fn(*a)
    finally:
        LOCK.acquire()


def do_wxlink(course, b, who):
    """op: stations (list the account's stations) | test (read once, save nothing) | save | sync | remove."""
    op = b.get("op")
    old = get(course, "wxlink", "link") or {}
    provider = b.get("provider") or old.get("provider") or "weatherlink"
    if provider not in ("weatherlink", "sample"):
        return 400, {"error": "Unknown weather service"}
    key = (b.get("api_key") or "").strip() or old.get("api_key")
    secret = (b.get("api_secret") or "").strip() or old.get("api_secret")
    if op == "remove":
        delete(course, "wxlink", "link")
        CX.commit()
        return 200, {"removed": True}
    if op == "sync":
        if not old:
            return 400, {"error": "No weather link set up yet"}
        rec, err = unlocked(wx_sync, course, old)
        return (400, {"error": err, "wxlink": wx_public(course)}) if err else (200, {"record": rec, "wxlink": wx_public(course)})
    try:
        if provider == "weatherlink" and op == "stations":
            return 200, {"stations": unlocked(WL.list_stations, key, secret)}
        lk = {"provider": provider, "station_id": str(b.get("station_id") or old.get("station_id") or "").strip(),
              "station_name": b.get("station_name") or old.get("station_name"), "api_key": key if provider == "weatherlink" else None,
              "api_secret": secret if provider == "weatherlink" else None}
        if provider == "sample":
            lk["station_name"] = "Sample station"
        obs = unlocked(wx_fetch, lk)
    except WL.LinkError as e:
        return 400, {"error": str(e)}
    if op == "test":
        return 200, {"obs": obs}
    if op != "save":
        return 400, {"error": "unknown op"}
    now = datetime.now(TZ).isoformat(timespec="seconds")
    lk.update(connected_at=now, connected_by=who, last_try=now, last_sync=now, last_obs=obs, status="ok", error=None)
    put(course, "wxlink", "link", lk)
    rec = wx_store(course, obs, provider)
    CX.commit()
    return 200, {"record": rec, "wxlink": wx_public(course)}


def visible_orders(course, user, role):
    ws = all_(course, "workorder")
    if role == "technician" and course_privacy(course)["tech_sees"] == "assigned" and user:
        mine = {user["name"].lower(), user["username"].lower()}
        ws = [w for w in ws if (w.get("assigned_to") or "").strip().lower() in mine]
    return ws


# ------------------------------------------------------------------ irrigation map upload (CSV)
CSV_KINDS = {"rotor": "rotor", "head": "rotor", "sprinkler": "rotor", "spray": "spray", "valve": "isolation_valve", "gate_valve": "isolation_valve",
             "isolation_valve": "isolation_valve", "main_valve": "main_valve", "quick_coupler": "quick_coupler", "qc": "quick_coupler",
             "controller": "controller", "satellite": "controller", "decoder": "controller", "pump": "pump_station", "pump_station": "pump_station",
             "backflow": "backflow", "water_source": "water_source", "flow_meter": "flow_meter", "pressure_sensor": "pressure_sensor",
             "soil_sensor": "soil_sensor", "weather_station": "weather_station", "mainline": "mainline", "lateral": "lateral",
             "comm_cable": "comm_cable", "control_wire": "control_wire", "wire": "control_wire", "power_120v": "power_120v"}
LINE_KINDS = {"mainline", "lateral", "comm_cable", "control_wire", "power_120v"}
CSV_PROPS = ("manufacturer", "model", "nozzle", "arc", "radius_ft", "rated_gpm", "rated_psi", "size_in", "diameter_in", "station", "controller", "material", "notes")


def _hull(pts):
    pts = sorted(set(map(tuple, pts)))
    if len(pts) < 3:
        return [list(p) for p in pts]
    cross = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p_ in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p_) <= 0: lo.pop()
        lo.append(p_)
    for p_ in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p_) <= 0: up.pop()
        up.append(p_)
    return [list(p_) for p_ in lo[:-1] + up[:-1]]


def _zone_shape(pts, pad_m):
    """Area each zone's heads water: the heads' outline pushed out by a typical throw, as a polygon and square feet."""
    c = [sum(p_[0] for p_ in pts) / len(pts), sum(p_[1] for p_ in pts) / len(pts)]
    k = 111320 * math.cos(math.radians(c[0]))
    ring = []
    for p_ in pts:
        for i in range(12):
            a = 2 * math.pi * i / 12
            ring.append((round(p_[0] + pad_m * math.sin(a) / 111320, 7), round(p_[1] + pad_m * math.cos(a) / k, 7)))
    h = _hull(ring)
    area = 0.0
    for i in range(len(h)):
        x1, y1 = h[i][1] * k, h[i][0] * 111320
        x2, y2 = h[i - 1][1] * k, h[i - 1][0] * 111320
        area += x1 * y2 - x2 * y1
    return h, round(abs(area) / 2 * 10.7639)


def do_irrigation_csv(course, rows, commit, replace, who):
    """One row per item; pipes and wires are several rows sharing a line_id, in seq order. Every row is checked;
    nothing is saved unless commit is true and no row has an error."""
    c = CX.execute("select lat, lng from courses where id=?", (course,)).fetchone()
    holes = all_(course, "hole")
    norm = lambda r: {str(k).strip().lower().replace(" ", "_"): (str(v).strip() if v is not None else "") for k, v in r.items()}
    errs, points, lines, ids = [], [], {}, set()
    existing = {a["id"] for a in all_(course, "asset") if not (replace and a.get("source") == "CSV upload")}
    for i, r0 in enumerate(rows, start=2):  # row 1 is the header
        r = norm(r0)
        if not any(r.values()):
            continue
        kind = CSV_KINDS.get(r.get("kind", "").lower().replace(" ", "_").replace("-", "_"))
        lat = r.get("lat") or r.get("latitude")
        lng = r.get("lng") or r.get("lon") or r.get("long") or r.get("longitude")
        if not kind:
            errs.append({"row": i, "error": f"Unknown kind '{r.get('kind', '')}'"}); continue
        try:
            lat, lng = float(lat), float(lng)
        except (TypeError, ValueError):
            errs.append({"row": i, "error": "lat and lng must be numbers (decimal degrees)"}); continue
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            errs.append({"row": i, "error": "lat/lng out of range"}); continue
        far = math.hypot((lat - c[0]) * 111.32, (lng - c[1]) * 111.32 * math.cos(math.radians(c[0])))
        if far > 4:
            errs.append({"row": i, "error": f"{far:.1f} km from the course: check the coordinates (or lat/lng swapped)"}); continue
        props = {k: r[k] for k in CSV_PROPS if r.get(k)}
        if kind == "flow_meter":  # a meter with a zone sits before that zone's field valve; "master" in its label/notes marks the main one
            if r.get("zone"):
                props.update(role="zone", zone=r["zone"], location="Before the field valve of zone " + r["zone"])
            elif "master" in (r.get("label", "") + r.get("notes", "")).lower():
                props.update(role="master")
        for k in ("arc", "radius_ft", "rated_gpm", "rated_psi", "size_in", "diameter_in", "station"):
            if k in props:
                try: props[k] = float(props[k]) if "." in props[k] else int(props[k])
                except ValueError: errs.append({"row": i, "error": f"{k} must be a number"})
        if kind in LINE_KINDS:
            lid = r.get("line_id") or r.get("id")
            if not lid:
                errs.append({"row": i, "error": "pipe and wire rows need a line_id (one per pipe run)"}); continue
            try: seq = float(r.get("seq") or len(lines.get(lid, {"pts": []})["pts"]))
            except ValueError: errs.append({"row": i, "error": "seq must be a number"}); continue
            L = lines.setdefault(lid, {"kind": kind, "pts": [], "zone": r.get("zone") or None, "props": {}, "label": r.get("label") or lid, "row": i, "upstream": r.get("upstream") or None})
            if L["kind"] != kind:
                errs.append({"row": i, "error": f"line {lid} mixes {L['kind']} and {kind}"}); continue
            L["pts"].append((seq, [round(lat, 7), round(lng, 7)])); L["props"].update(props)
        else:
            aid = r.get("id") or f"{kind[:3].upper()}-{i}"
            if aid in ids or aid in existing:
                errs.append({"row": i, "error": f"id {aid} is used twice (or already on the map)"}); continue
            ids.add(aid)
            points.append({"id": aid, "kind": kind, "label": r.get("label") or aid, "geom": {"type": "Point", "coords": [round(lat, 7), round(lng, 7)]},
                           "props": dict(props, status="ok") if kind in ("rotor", "spray") else props, "zone": r.get("zone") or None,
                           "zone_kind": r.get("zone_kind", "").lower(), "upstream": r.get("upstream") or None})
    out_lines = []
    for lid, L in lines.items():
        if len(L["pts"]) < 2:
            errs.append({"row": L["row"], "error": f"line {lid} has only one point"}); continue
        if lid in existing:
            errs.append({"row": L["row"], "error": f"id {lid} is already on the map"}); continue
        out_lines.append({"id": lid, "kind": L["kind"], "label": L["label"], "zone": L["zone"], "upstream": L["upstream"], "props": L["props"],
                          "geom": {"type": "Line", "coords": [p_ for _, p_ in sorted(L["pts"], key=lambda t: t[0])]}})
    # zones named in the file: new ones get the agronomy defaults for their kind, drawn around their heads
    have = {z["id"] for z in all_(course, "zone")}
    by_zone = {}
    for a in points:
        if a["zone"] and a["kind"] in ("rotor", "spray"):
            by_zone.setdefault(a["zone"], []).append(a)
    new_zones = []
    for zid, heads in by_zone.items():
        if zid in have:
            continue
        pts = [a["geom"]["coords"] for a in heads]
        zk = next((a["zone_kind"] for a in heads if a["zone_kind"] in S.ZONE_DEFAULTS), None)
        near = min(holes, key=lambda h: min(math.dist(h["green"], pts[0]), math.dist(h["tee"], pts[0]), math.dist(h["centerline"][len(h["centerline"]) // 2], pts[0]))) if holes else None
        if not zk:  # guess from where the heads sit; the superintendent can change it in zone settings
            zk = "rough"
            if near:
                cen_ = [sum(p_[0] for p_ in pts) / len(pts), sum(p_[1] for p_ in pts) / len(pts)]
                dm = lambda a, b: math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))
                if dm(cen_, near["green"]) < 30: zk = "green"
                elif dm(cen_, near["tee"]) < 30: zk = "tee"
                elif min(dm(cen_, q) for q in near["centerline"]) < 35: zk = "fairway"
        radius_m = (sum(float(a["props"].get("radius_ft") or 60) for a in heads) / len(heads)) * 0.3048 * 0.6
        poly, area = _zone_shape(pts, radius_m)
        gpms = [float(a["props"]["rated_gpm"]) for a in heads if a["props"].get("rated_gpm")]
        z = dict(S.ZONE_DEFAULTS[zk], id=zid, name=f"Zone {zid}", kind=zk, holes=[{"hole": near["number"], "share": 1.0}] if near else [],
                 area_sqft=area, anchor=None, poly=poly, aliases=[zid], gpm=round(sum(gpms), 1) if gpms else None,
                 rate_source="design (uncalibrated): run a catch-can test", geometry_source="Outline of the uploaded heads plus 60% of their throw",
                 slope_source="not measured", source="CSV upload")
        new_zones.append(z)
    summary = {"points": len(points), "lines": len(out_lines), "new_zones": [{"id": z["id"], "kind": z["kind"], "heads": len(by_zone[z["id"]])} for z in new_zones],
               "kinds": {}, "errors": errs[:50], "error_count": len(errs),
               "features": [{"id": a["id"], "kind": a["kind"], "geom": a["geom"]} for a in points + out_lines]}
    for a in points + out_lines:
        summary["kinds"][a["kind"]] = summary["kinds"].get(a["kind"], 0) + 1
    if not commit or errs:
        summary["committed"] = False
        return summary
    now = datetime.now(TZ).isoformat(timespec="seconds")
    if replace:
        for a in all_(course, "asset"):
            if a.get("source") == "CSV upload":
                delete(course, "asset", a["id"])
        for z in all_(course, "zone"):
            if z.get("source") == "CSV upload" and z["id"] not in by_zone:
                delete(course, "zone", z["id"])
    for a in points + out_lines:
        a.pop("zone_kind", None)
        a.update(source="CSV upload", verification="uploaded — field-verify", history=[{"at": now, "who": who, "what": "uploaded from irrigation CSV"}], service=[])
        put(course, "asset", a["id"], a)
    for z in new_zones:
        put(course, "zone", z["id"], z)
    CX.commit()
    summary["committed"] = True
    return summary


# ------------------------------------------------------------------ imports
def norm_time(s):
    s = s.strip().upper().replace(".", "")
    pm = s.endswith("PM")
    am = s.endswith("AM")
    s = s.replace("AM", "").replace("PM", "").strip()
    hh, mm = (s.split(":") + ["0"])[:2]
    hh, mm = int(hh), int(mm)
    if pm and hh < 12:
        hh += 12
    if am and hh == 12:
        hh = 0
    if not (0 <= hh < 24 and 0 <= mm < 60):
        raise ValueError("time out of range")
    return f"{hh:02d}:{mm:02d}"


def norm_date(s):
    s = s.strip()
    if "/" in s:
        m, d_, y = s.split("/")
        y = int(y) + (2000 if int(y) < 100 else 0)
        return date(y, int(m), int(d_)).isoformat()
    return date.fromisoformat(s).isoformat()


def do_import(course, kind, rows, commit):
    zones = all_(course, "zone")
    alias = {}
    for z in zones:
        for a in z.get("aliases", []) + [z["id"]]:
            alias[a.strip().lower()] = z["id"]
    for a in get(course, "aliasmap", "stations") or []:
        alias[a["alias"].strip().lower()] = a["zone_id"]
    ok, errors, dupes, seen = [], [], 0, set()
    for i, r in enumerate(rows, start=2):
        try:
            if kind == "teetimes":
                rec = {"date": norm_date(r["date"]), "time": norm_time(r["time"]), "players": int(r.get("players") or 4),
                       "type": (r.get("type") or "standard").strip().lower(), "source": "CSV import"}
                key = f"{rec['date']} {rec['time']}"
            else:
                st = (r.get("station") or "").strip()
                ctl = (r.get("controller") or "").strip()
                zid = alias.get(st.lower()) or alias.get(f"{ctl}/{st}".lower())
                if not zid:
                    raise ValueError(f"Unmapped station '{ctl}/{st}' — add an alias; not guessed")
                mins = float(r["minutes"])
                if mins <= 0 or mins > 240:
                    raise ValueError("minutes must be 0–240")
                rec = {"zone_id": zid, "date": norm_date(r["date"]), "start": norm_time(r["start"]), "minutes": mins,
                       "recurrence": (r.get("recurrence") or "none").strip().lower(), "program": r.get("program") or "Imported",
                       "controller": ctl, "station": st, "source": "CSV import"}
                key = f"imp-{zid}-{rec['date']}-{rec['start']}"
            if key in seen or (get(course, "teetime" if kind == "teetimes" else "schedule", key)):
                dupes += 1
                continue
            seen.add(key)
            ok.append((key, rec))
        except (KeyError, ValueError) as e:
            errors.append({"row": i, "error": str(e) if not isinstance(e, KeyError) else f"Missing column {e}", "data": r})
    if commit:
        for key, rec in ok:
            put(course, "teetime" if kind == "teetimes" else "schedule", key, rec)
        put(course, "import", uuid.uuid4().hex[:8], {"kind": kind, "at": datetime.now(TZ).isoformat(timespec="seconds"), "rows": len(rows),
                                                     "imported": len(ok), "errors": len(errors), "duplicates": dupes})
        CX.commit()
    return {"valid": len(ok), "errors": errors, "duplicates": dupes, "preview": [r for _, r in ok[:15]], "committed": commit}


def save_photo(data_url, prefix):
    """Field photos go to private/ (git-ignored). The in-browser demo has no disk, so it keeps the image inline."""
    if os.environ.get("FAIRWAY_INLINE_PHOTOS"):
        return data_url
    fn = f"{prefix}-{uuid.uuid4().hex[:8]}.jpg"
    os.makedirs(os.path.join(ROOT, "private"), exist_ok=True)
    with open(os.path.join(ROOT, "private", fn), "wb") as f:
        f.write(base64.b64decode(data_url.split(",")[-1]))
    return "/private/" + fn


# ------------------------------------------------------------------ http
class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json", cookie=None):
        b = body if isinstance(body, bytes) else json.dumps(body, default=str).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        if cookie is not None:  # the session token is never readable by page scripts
            secure = "; Secure" if os.environ.get("FAIRWAY_HTTPS") else ""
            age = A.SESSION_DAYS * 86400 if cookie else 0
            self.send_header("Set-Cookie", f"fw_session={cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}{secure}")
        self.end_headers()
        self.wfile.write(b)

    def token(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "fw_session":
                return v
        return None

    def me(self):
        return A.session_user(CX, self.token())

    def need(self, user, cid, roles=A.ROLES):
        """None if allowed, else the refusal to send. Courses are private to their members."""
        if not user:
            return (401, {"error": "Please sign in"})
        r = A.role_in(CX, user["id"], cid)
        if r is None:
            return (403, {"error": "You don't have access to this course"})
        if r not in roles:
            return (403, {"error": "Only the course's superintendent can do that"})
        return None

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        p = u.path
        with LOCK:
            try:
                user = self.me() if p.startswith(("/api/", "/private/")) else None
                if p == "/api/auth/me":
                    if not user:
                        return self.send(401, {"error": "Please sign in"})
                    mine = {m["course_id"]: m["role"] for m in A.courses_of(CX, user["id"])}
                    rows = CX.execute("select id,name,city,lat,lng,flagship from courses").fetchall()
                    cs = [dict(zip(["id", "name", "city", "lat", "lng", "flagship"], r), role=mine[r[0]]) for r in rows if r[0] in mine]
                    cs.sort(key=lambda c: list(mine).index(c["id"]))
                    return self.send(200, {"user": {"username": user["username"], "name": user["name"], "created": user["created"], "privacy": user["privacy"]},
                                           "courses": cs})
                if p.startswith(("/api/", "/private/")) and not user:
                    return self.send(401, {"error": "Please sign in"})
                if p == "/api/courses":
                    s = q.get("q", "").lower().strip()
                    rows = CX.execute("select id,name,city,aliases,lat,lng,flagship from courses").fetchall()
                    mine = {m["course_id"]: m["role"] for m in A.courses_of(CX, user["id"])}
                    res = [dict(zip(["id", "name", "city", "aliases", "lat", "lng", "flagship"], r), role=mine.get(r[0]),
                                managed=A.superintendents(CX, r[0]) > 0) for r in rows]
                    if s:
                        res = [r for r in res if all(t in (r["name"] + " " + r["city"] + " " + r["aliases"]).lower() for t in s.split())]
                    res.sort(key=lambda r: (not r["flagship"], r["name"]))
                    return self.send(200, res)
                if p.startswith("/api/course/") and p.endswith("/team"):
                    cid = p.split("/")[3]
                    no = self.need(user, cid, ("superintendent",))
                    if no:
                        return self.send(*no)
                    return self.send(200, {"team": A.team(CX, cid), "privacy": course_privacy(cid)})
                if p.startswith("/api/course/"):
                    no = self.need(user, p.split("/")[3])
                    if no:
                        return self.send(*no)
                if p.startswith("/api/course/") and p.endswith("/workorders"):
                    cid = p.split("/")[3]
                    return self.send(200, {"workorders": visible_orders(cid, user, A.role_in(CX, user["id"], cid))})
                if p.startswith("/api/course/") and p.endswith("/bundle"):
                    cid = p.split("/")[3]
                    d = date.fromisoformat(q.get("date") or (cfg_of(cid).get("scenario") or {}).get("date") or datetime.now(TZ).date().isoformat())
                    return self.send(200, bundle(cid, d, q.get("cause"), user, A.role_in(CX, user["id"], cid)))
                if p.startswith("/api/course/") and p.endswith("/geojson"):
                    cid = p.split("/")[3]
                    feats = []
                    for a in all_(cid, "asset"):
                        g = a["geom"]
                        if g["type"] == "Point":
                            geom = {"type": "Point", "coordinates": [g["coords"][1], g["coords"][0]]}
                        else:
                            geom = {"type": "LineString", "coordinates": [[c[1], c[0]] for c in g["coords"]]}
                        feats.append({"type": "Feature", "geometry": geom, "properties": {k: v for k, v in a.items() if k != "geom"}})
                    return self.send(200, json.dumps({"type": "FeatureCollection", "features": feats}).encode(), "application/geo+json")
                if p.startswith("/private/"):  # field photos: signed-in members only
                    if not A.courses_of(CX, user["id"]):
                        return self.send(403, {"error": "No access"})
                    fn = os.path.basename(p)
                    fp = os.path.join(ROOT, "private", fn)
                    if os.path.isfile(fp):
                        with open(fp, "rb") as f:
                            return self.send(200, f.read(), "image/jpeg" if fn.lower().endswith((".jpg", ".jpeg")) else "application/octet-stream")
                    return self.send(404, {"error": "not found"})
                if p.startswith("/samples/"):
                    fp = os.path.join(ROOT, "samples", os.path.basename(p))
                    if os.path.isfile(fp):
                        with open(fp, "rb") as f:
                            return self.send(200, f.read(), "text/csv")
                fn = "index.html" if p in ("/", "") else p.lstrip("/")
                fp = os.path.normpath(os.path.join(ROOT, "static", fn))
                if fp.startswith(os.path.join(ROOT, "static")) and os.path.isfile(fp):
                    ext = fp.rsplit(".", 1)[-1]
                    ct = {"js": "text/javascript", "css": "text/css", "html": "text/html", "svg": "image/svg+xml", "png": "image/png"}.get(ext, "application/octet-stream")
                    with open(fp, "rb") as f:
                        return self.send(200, f.read(), ct + ("; charset=utf-8" if ext in ("js", "css", "html", "svg") else ""))
                return self.send(404, {"error": "not found"})
            except Exception as e:  # noqa
                import traceback
                traceback.print_exc()
                return self.send(500, {"error": str(e)})

    def do_POST(self):
        u = urlparse(self.path)
        parts = u.path.strip("/").split("/")
        with LOCK:
            try:
                if not (self.headers.get("Content-Type") or "").startswith("application/json"):
                    return self.send(415, {"error": "JSON only"})  # also stops cross-site form posts
                b = self.body()
                now = datetime.now(TZ).isoformat(timespec="seconds")
                agent = self.headers.get("User-Agent") or ""
                if u.path == "/api/auth/signup":
                    try:
                        nu = A.create_user(CX, (b.get("username") or "").strip(), b.get("password") or "", b.get("name") or "", now)
                    except ValueError as e:
                        return self.send(400, {"error": str(e)})
                    t = A.new_session(CX, nu["id"], agent)
                    CX.commit()
                    return self.send(200, {"ok": True}, cookie=t)
                if u.path == "/api/auth/login":
                    try:
                        _, t = A.login(CX, (b.get("username") or "").strip(), b.get("password") or "", agent)
                    except ValueError as e:
                        return self.send(401, {"error": str(e)})
                    CX.commit()
                    return self.send(200, {"ok": True}, cookie=t)
                if u.path == "/api/auth/logout":
                    A.end_session(CX, self.token())
                    CX.commit()
                    return self.send(200, {"ok": True}, cookie="")
                user = self.me()
                if not user:
                    return self.send(401, {"error": "Please sign in"})
                if u.path.startswith("/api/account/"):
                    return self.account(user, parts[2], b, now)
                if u.path == "/api/reset":  # puts back the U-M demo only; other courses and all accounts are kept
                    no = self.need(user, "um", ("superintendent",))
                    if no:
                        return self.send(*no)
                    seed_um()
                    return self.send(200, {"ok": True})
                if u.path == "/api/courses":  # a new property: its creator is its superintendent
                    cid = "c-" + uuid.uuid4().hex[:6]
                    CX.execute("insert into courses values(?,?,?,?,?,?,?,?)", (cid, b["name"], b.get("city", ""), b.get("aliases", ""),
                               float(b["lat"]), float(b["lng"]), 0, "{}"))
                    A.add_member(CX, user["id"], cid, "superintendent", now, user["username"])
                    CX.commit()
                    return self.send(200, {"id": cid})
                cid, action = parts[2], parts[3]
                role = A.role_in(CX, user["id"], cid)
                # technicians: update orders they work on, log service and meter readings; everything else is the superintendent's
                tech_ok = action in ("service", "reading") or (action == "workorder" and b.get("id"))
                no = self.need(user, cid, A.ROLES if tech_ok else ("superintendent",))
                if no:
                    return self.send(*no)
                if role == "technician" and action == "workorder" and b.get("id") not in {w["id"] for w in visible_orders(cid, user, role)}:
                    return self.send(403, {"error": "That work order isn't shared with you"})
                who = user["name"] if user["privacy"]["show_name"] else role.capitalize()
                if not user["privacy"]["attach_gps"]:
                    b.pop("gps", None)
                if action == "team":
                    return self.team(user, cid, b, now)
                if action == "wxlink":
                    return self.send(*do_wxlink(cid, b, who))
                if action == "privacy":
                    c = cfg_of(cid)
                    pv = dict(course_privacy(cid))
                    if b.get("tech_sees") in ("all", "assigned"):
                        pv["tech_sees"] = b["tech_sees"]
                    c["privacy"] = pv
                    put(cid, "config", "course", c)
                    CX.commit()
                    return self.send(200, pv)
                if action == "irrigation_csv":
                    return self.send(200, do_irrigation_csv(cid, b.get("rows") or [], bool(b.get("commit")), bool(b.get("replace")), who))
                if action == "asset":
                    a = get(cid, "asset", b["id"]) if b.get("id") else None
                    if a is None:
                        a = {"id": b.get("id") or f"{b.get('kind','asset').upper()[:3]}-{uuid.uuid4().hex[:4]}", "kind": b.get("kind", "rotor"),
                             "label": b.get("label") or b.get("kind"), "geom": b["geom"], "props": b.get("props", {}), "upstream": b.get("upstream"),
                             "zone": b.get("zone"), "source": "user-added", "verification": "field-added", "history": [], "service": []}
                        a["history"].append({"at": now, "who": who, "what": "created"})
                    else:
                        before = {k: a.get(k) for k in ("geom", "props", "verification", "zone", "upstream")}
                        for k in ("geom", "label", "zone", "upstream", "verification"):
                            if k in b:
                                a[k] = b[k]
                        if "props" in b:
                            a["props"].update(b["props"])
                        a["history"].append({"at": now, "who": who, "what": b.get("what", "edited"), "before": before})
                    put(cid, "asset", a["id"], a)
                    CX.commit()
                    return self.send(200, a)
                if action == "service":
                    a = get(cid, "asset", b["asset_id"])
                    rec = {"at": now, "who": who, "action": b.get("action"), "notes": b.get("notes"), "status": b.get("status")}
                    if b.get("photo"):
                        rec["photo"] = save_photo(b["photo"], "svc")
                    if b.get("gps"):
                        rec["gps"] = b["gps"]
                        a["history"].append({"at": now, "who": who, "what": "location corrected from phone GPS", "before": {"geom": a["geom"]}})
                        a["geom"] = {"type": "Point", "coords": b["gps"]}
                        a["verification"] = "field-GPS"
                    if b.get("status"):
                        a["props"]["status"] = b["status"]
                    a.setdefault("service", []).append(rec)
                    put(cid, "asset", a["id"], a)
                    CX.commit()
                    return self.send(200, a)
                if action == "event":
                    e = dict(b)
                    e["id"] = e.get("id") or f"{e['type']}-{uuid.uuid4().hex[:6]}"
                    e["at"], e["who"] = now, who
                    e.setdefault("source", "manual")
                    put(cid, "event", e["id"], e)
                    CX.commit()
                    return self.send(200, e)
                if action == "calibration":
                    z = get(cid, "zone", b["zone_id"])
                    cans = [float(x) for x in b["cans"] if str(x).strip() != ""]
                    mins = float(b["runtime_min"])
                    mean = sum(cans) / len(cans)
                    lq = sorted(cans)[: max(1, len(cans) // 4)]
                    du = (sum(lq) / len(lq)) / mean if mean else None
                    rate = round(mean / (mins / 60), 3)
                    before = {"precip_rate_in_hr": z.get("precip_rate_in_hr"), "rate_source": z.get("rate_source")}
                    if b.get("psi"):
                        z["rate_psi"] = float(b["psi"])  # pressure at the test: later pressure changes scale from here
                    z["precip_rate_in_hr"], z["rate_source"] = rate, f"catch-can {now[:10]} ({len(cans)} cans, DU {du:.2f})"
                    put(cid, "zone", z["id"], z)
                    put(cid, "override", uuid.uuid4().hex[:8], {"zone_id": z["id"], "date": b.get("date", ""), "at": now, "who": who,
                                                               "why": f"Catch-can calibration (nozzle {b.get('nozzle','?')}, arc {b.get('arc','?')})",
                                                               "field": "precip_rate_in_hr", "before": before, "after": {"precip_rate_in_hr": rate}})
                    CX.commit()
                    return self.send(200, {"rate": rate, "du": du, "mean_in": mean})
                if action == "workorder":
                    w = get(cid, "workorder", b["id"]) if b.get("id") else None
                    if w is None:  # new, from the superintendent
                        if not b.get("coords") or len(b["coords"]) != 2:
                            return self.send(400, {"error": "A work order needs a map location"})
                        n = 100 + len(all_(cid, "workorder")) + 1
                        while get(cid, "workorder", f"WO-{n}"):
                            n += 1
                        w = {"id": f"WO-{n}", "title": (b.get("title") or "").strip() or "Problem reported", "type": b.get("type") or "Other",
                             "priority": b.get("priority") or "normal", "asset_id": b.get("asset_id") or None,
                             "coords": [float(b["coords"][0]), float(b["coords"][1])], "note": b.get("note") or "", "alert_id": b.get("alert_id"),
                             "status": "open", "created_by": who, "created_at": now, "assigned_to": b.get("assigned_to") or "", "updates": []}
                        if w["asset_id"] and b.get("mark_asset"):
                            a = get(cid, "asset", w["asset_id"])
                            if a and a["geom"]["type"] == "Point":
                                a["props"]["status"] = "needs repair"
                                put(cid, "asset", a["id"], a)
                    else:  # update: status change, note, photo, reassignment
                        u = {"at": now, "who": who, "status": b.get("status") or w["status"], "note": b.get("note") or ""}
                        if b.get("photo"):
                            u["photo"] = save_photo(b["photo"], "wo")
                        if b.get("gps"):
                            u["gps"] = b["gps"]
                        for k in ("assigned_to", "priority"):
                            if k in b and b[k] != w.get(k):
                                u.setdefault("changes", []).append(f"{k.replace('_', ' ')}: {w.get(k) or '-'} -> {b[k] or '-'}")
                                w[k] = b[k]
                        w["status"] = u["status"]
                        w["updates"].append(u)
                        if u["status"] in ("fixed", "cant_fix") and w.get("asset_id"):  # write it into the item's service record
                            a = get(cid, "asset", w["asset_id"])
                            if a:
                                a.setdefault("service", []).append({"at": now, "who": who, "action": f"{w['id']}: {'fixed' if u['status'] == 'fixed' else 'could not fix'}",
                                                                    "notes": u["note"], "status": "ok" if u["status"] == "fixed" else "needs repair", "photo": u.get("photo")})
                                if a["geom"]["type"] == "Point":
                                    a["props"]["status"] = "ok" if u["status"] == "fixed" else "needs repair"
                                put(cid, "asset", a["id"], a)
                    put(cid, "workorder", w["id"], w)
                    CX.commit()
                    return self.send(200, w)
                if action == "reading":
                    m = get(cid, "asset", b["meter"])
                    if not m or m["kind"] not in ("flow_meter", "pressure_sensor"):
                        return self.send(400, {"error": "Unknown meter"})
                    v = float(b["value"])
                    if v < 0 or v > (5000 if m["kind"] == "flow_meter" else 300):
                        return self.send(400, {"error": "Value out of range"})
                    ts = b.get("ts") or now_for(cid).isoformat()
                    rec = {"ts": ts, "source": "manual", "label": "manual entry", "who": who, "note": b.get("note", "")}
                    if m["kind"] == "flow_meter":
                        rec.update(meter=m["id"], gpm=v)
                    else:
                        rec.update(meter=m["id"], pt=m["id"], psi=v)
                    put(cid, "telemetry", f"man-{uuid.uuid4().hex[:8]}", rec)
                    CX.commit()
                    return self.send(200, rec)
                if action == "override":
                    o = {"zone_id": b["zone_id"], "date": b["date"], "at": now, "who": who, "why": b.get("why", ""), "before": b.get("before")}
                    for k in ("gross_in", "runtime_min"):
                        if b.get(k) not in (None, ""):
                            o[k] = float(b[k])
                    put(cid, "override", uuid.uuid4().hex[:8], o)
                    CX.commit()
                    return self.send(200, o)
                if action == "zone":
                    z = get(cid, "zone", b["id"]) or {"id": b["id"], "anchor": None, "holes": [], "aliases": [b["id"]]}
                    before = {k: z.get(k) for k in b}
                    z.update(b)
                    put(cid, "zone", z["id"], z)
                    put(cid, "override", uuid.uuid4().hex[:8], {"zone_id": z["id"], "date": "", "at": now, "who": who, "why": "Zone settings edited",
                                                               "field": "settings", "before": before, "after": b})
                    CX.commit()
                    return self.send(200, z)
                if action == "config":
                    c = cfg_of(cid)
                    c.update(b)
                    put(cid, "config", "course", c)
                    CX.commit()
                    return self.send(200, c)
                if action == "import":
                    return self.send(200, do_import(cid, parts[4], b["rows"], bool(b.get("commit"))))
                if action == "alias":
                    m = get(cid, "aliasmap", "stations") or []
                    m.append({"alias": b["alias"], "zone_id": b["zone_id"]})
                    put(cid, "aliasmap", "stations", m)
                    CX.commit()
                    return self.send(200, m)
                if action == "overlay":
                    put(cid, "overlay", b["id"], b)
                    CX.commit()
                    return self.send(200, b)
                if action == "coverage":
                    put(cid, "coverage", b["date"], {"at": now, "who": who, "note": b.get("note", "Confirmed: no play / coverage complete")})
                    CX.commit()
                    return self.send(200, {"ok": True})
                if action == "blackout":
                    bid = b.get("id") or uuid.uuid4().hex[:6]
                    put(cid, "blackout", bid, dict(b, id=bid))
                    CX.commit()
                    return self.send(200, {"ok": True})
                if action == "approve":
                    put(cid, "plan", b["date"], {"at": now, "who": who, "plan": b["plan"], "note": "Approved for review/export — advisory, no equipment command issued"})
                    CX.commit()
                    return self.send(200, {"ok": True})
                if action == "geojson":
                    n = 0
                    for f in b.get("features", []):
                        g = f["geometry"]
                        pr = f.get("properties", {})
                        geom = ({"type": "Point", "coords": [g["coordinates"][1], g["coordinates"][0]]} if g["type"] == "Point"
                                else {"type": "Line", "coords": [[c[1], c[0]] for c in g["coordinates"]]})
                        aid = pr.get("id") or f"GJ-{uuid.uuid4().hex[:5]}"
                        put(cid, "asset", aid, {"id": aid, "kind": pr.get("kind", "rotor"), "label": pr.get("label", aid), "geom": geom,
                                                "props": pr.get("props", {}), "upstream": pr.get("upstream"), "zone": pr.get("zone"),
                                                "source": "GeoJSON import", "verification": pr.get("verification", "unreviewed"),
                                                "history": [{"at": now, "who": who, "what": "imported from GeoJSON"}], "service": []})
                        n += 1
                    CX.commit()
                    return self.send(200, {"imported": n})
                return self.send(404, {"error": "unknown action"})
            except Exception as e:  # noqa
                import traceback
                traceback.print_exc()
                return self.send(400, {"error": str(e)})


def _account(self, user, what, b, now):
    uid = user["id"]
    if what == "password":
        if not A.check_pw(b.get("current") or "", user["pw"]):
            return self.send(400, {"error": "Current password is wrong"})
        try:
            A.set_password(CX, uid, b.get("new") or "")
        except ValueError as e:
            return self.send(400, {"error": str(e)})
        A.end_all_sessions(CX, uid, keep=self.token())  # other devices must sign in again
        CX.commit()
        return self.send(200, {"ok": True})
    if what == "profile":
        name = (b.get("name") or "").strip()[:60]
        if not name:
            return self.send(400, {"error": "Name can't be empty"})
        CX.execute("update users set name=? where id=?", (name, uid))
        CX.commit()
        return self.send(200, {"ok": True})
    if what == "privacy":
        pv = A.set_privacy(CX, uid, b)
        CX.commit()
        return self.send(200, pv)
    if what == "signout_all":
        A.end_all_sessions(CX, uid, keep=self.token())
        CX.commit()
        return self.send(200, {"ok": True})
    if what == "courses":  # add a course from the directory to my account
        cid = b.get("course_id")
        if not CX.execute("select 1 from courses where id=?", (cid,)).fetchone():
            return self.send(404, {"error": "No such course"})
        if A.role_in(CX, uid, cid):
            return self.send(200, {"ok": True})
        if A.superintendents(CX, cid):
            return self.send(403, {"error": "This course already has a superintendent on Fairway. Ask them to add you from Account → Team."})
        A.add_member(CX, uid, cid, "superintendent", now, user["username"])
        CX.commit()
        return self.send(200, {"ok": True})
    if what == "leave":
        cid = b.get("course_id")
        if A.role_in(CX, uid, cid) == "superintendent" and A.superintendents(CX, cid) == 1 and len(A.team(CX, cid)) > 1:
            return self.send(400, {"error": "You're this course's only superintendent. Make someone else superintendent first."})
        A.remove_member(CX, uid, cid)
        CX.commit()
        return self.send(200, {"ok": True})
    if what == "delete":
        if not A.check_pw(b.get("password") or "", user["pw"]):
            return self.send(400, {"error": "Password is wrong"})
        for m in A.courses_of(CX, uid):
            if m["role"] == "superintendent" and A.superintendents(CX, m["course_id"]) == 1 and len(A.team(CX, m["course_id"])) > 1:
                return self.send(400, {"error": "You're the only superintendent of a course with a team. Hand it over first (Account → Team)."})
        A.delete_user(CX, uid)
        CX.commit()
        return self.send(200, {"ok": True}, cookie="")
    return self.send(404, {"error": "unknown account action"})


def _team(self, user, cid, b, now):
    op = b.get("op")
    if op == "add":  # an existing account by username, or a new login made here for a technician
        role = b.get("role") or "technician"
        if b.get("new_password"):
            try:
                nu = A.create_user(CX, (b.get("username") or "").strip(), b["new_password"], b.get("name") or "", now)
            except ValueError as e:
                return self.send(400, {"error": str(e)})
        else:
            nu = A.user_by_name(CX, (b.get("username") or "").strip())
            if not nu:
                return self.send(404, {"error": "No account with that username. Fill in a password to create one."})
        try:
            A.add_member(CX, nu["id"], cid, role, now, user["username"])
        except ValueError as e:
            return self.send(400, {"error": str(e)})
    elif op in ("remove", "role"):
        target = b.get("user_id")
        cur = A.role_in(CX, target, cid)
        if cur is None:
            return self.send(404, {"error": "Not on this team"})
        if cur == "superintendent" and A.superintendents(CX, cid) == 1 and (op == "remove" or b.get("role") != "superintendent"):
            return self.send(400, {"error": "A course needs at least one superintendent"})
        if op == "remove":
            A.remove_member(CX, target, cid)
        else:
            A.add_member(CX, target, cid, b.get("role"), now, user["username"])
    else:
        return self.send(400, {"error": "unknown team action"})
    CX.commit()
    return self.send(200, {"team": A.team(CX, cid)})


H.account = _account
H.team = _team


def main():
    global CX
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    fresh = not os.path.exists(DB)
    CX = conn()
    if fresh or "--reset" in sys.argv or not CX.execute("select count(*) from docs where course='um'").fetchone()[0]:
        seed_all()
    else:
        seed_directory()
    ensure_demo_accounts()
    threading.Thread(target=wx_loop, daemon=True).start()  # pulls each course's cloud weather link every 15 min
    try:
        srv = ThreadingHTTPServer((HOST, PORT), H)
    except OSError:
        sys.exit(f"Port {PORT} is already in use — Fairway may already be running at http://{HOST}:{PORT}.\n"
                 f"Stop the other copy (lsof -ti tcp:{PORT} | xargs kill) or run with FAIRWAY_PORT=8650 python3 server.py")
    print(f"Fairway running → http://{HOST}:{PORT}   (advisory mode — no equipment commands)")
    srv.serve_forever()


if __name__ == "__main__":
    main()
