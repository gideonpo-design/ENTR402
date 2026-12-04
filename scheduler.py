"""Safe-window scheduler. Works in absolute (UTC) minutes so midnight and DST are exact,
then reports local America/Detroit wall-clock times. Play is a hard constraint."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

PRIORITY = {"green": 0, "tee": 1, "practice": 2, "fairway": 3, "rough": 4}


def local_dt(d: date, t: str, tz: ZoneInfo, day_offset=0):
    hh, mm = [int(x) for x in t.split(":")]
    return datetime.combine(d + timedelta(days=day_offset), time(hh, mm), tzinfo=tz)


def subtract(intervals, cut):
    out = []
    for a, b in intervals:
        c, d = cut
        if d <= a or c >= b:
            out.append((a, b))
            continue
        if c > a:
            out.append((a, c))
        if d < b:
            out.append((d, b))
    return out


def play_blackouts(tee_times, tz, round_hours=4.5, buffer_min=30):
    """Course-wide blackout per day: first tee - buffer → last tee + round + buffer.
    Shotgun rows block from start-buffer → start + round + buffer."""
    by_day = {}
    for t in tee_times:
        by_day.setdefault(t["date"], []).append(t)
    out = []
    for d, rows in by_day.items():
        dd = date.fromisoformat(d)
        starts = sorted(local_dt(dd, r["time"], tz) for r in rows)
        first, last = starts[0], starts[-1]
        out.append({"start": first - timedelta(minutes=buffer_min),
                    "end": last + timedelta(hours=round_hours, minutes=buffer_min),
                    "reason": f"Play {d}: first tee {first.strftime('%H:%M')}, last {last.strftime('%H:%M')} + {round_hours} h round + {buffer_min} min buffer"})
    return out


def build_window(d: date, cfg, tz):
    start = local_dt(d, cfg["allowed_start"], tz)
    end_day = 1 if cfg["allowed_end"] <= cfg["allowed_start"] else 0
    end = local_dt(d, cfg["allowed_end"], tz, end_day)
    return start, end


def schedule(d: date, items, cfg, tee_times, blackouts, weather_hours=None, coverage_confirmed=False):
    """items: [{zone_id, kind, cycles:[min], soak_min, gpm}]
    cfg: {allowed_start, allowed_end, pump_gpm, max_concurrent, round_hours, buffer_min, wind_max_mph, freeze_f, tz}"""
    tz = ZoneInfo(cfg.get("tz", "America/Detroit"))
    w0, w1 = build_window(d, cfg, tz)
    days_needed = {d.isoformat(), (d + timedelta(days=1)).isoformat()}
    covered = {t["date"] for t in tee_times}
    missing_cov = sorted(days_needed - covered)
    blocks = play_blackouts(tee_times, tz, cfg.get("round_hours", 4.5), cfg.get("buffer_min", 30))
    for b in blackouts:
        blocks.append({"start": datetime.fromisoformat(b["start"]).astimezone(tz),
                       "end": datetime.fromisoformat(b["end"]).astimezone(tz), "reason": b.get("reason", "Manual blackout")})
    for h in weather_hours or []:
        ts = datetime.fromisoformat(h["ts"]).astimezone(tz)
        if h.get("wind_mph") is not None and h["wind_mph"] > cfg.get("wind_max_mph", 15):
            blocks.append({"start": ts, "end": ts + timedelta(hours=1), "reason": f"Wind {h['wind_mph']} mph > {cfg.get('wind_max_mph', 15)} limit"})
        if h.get("temp_f") is not None and h["temp_f"] < cfg.get("freeze_f", 36):
            blocks.append({"start": ts, "end": ts + timedelta(hours=1), "reason": f"Freeze risk {h['temp_f']}°F"})
    U = lambda dt: int(dt.astimezone(timezone.utc).timestamp() // 60)
    base = U(w0)
    free = [(0, U(w1) - base)]
    for b in blocks:
        free = subtract(free, (U(b["start"]) - base, U(b["end"]) - base))
    free = [(a, b) for a, b in free if b - a >= 1]
    span = U(w1) - base
    gpm_use = [0.0] * span
    conc = [0] * span
    cap, maxc = cfg["pump_gpm"], cfg["max_concurrent"]
    free_total = sum(b - a for a, b in free)

    def fits(s, dur, gpm):
        if not any(a <= s and s + dur <= b for a, b in free):
            return False
        return all(gpm_use[m] + gpm <= cap and conc[m] < maxc for m in range(s, s + dur))

    placements, unscheduled = [], []
    order = sorted(items, key=lambda i: (PRIORITY.get(i["kind"], 9), -sum(i["cycles"])))
    for it in order:
        gpm = it.get("gpm") or 0
        if gpm > cap:
            unscheduled.append({"zone_id": it["zone_id"], "constraint": f"Zone {gpm:.0f} GPM exceeds pump {cap} GPM"})
            continue
        need = sum(it["cycles"]) + it["soak_min"] * (len(it["cycles"]) - 1)
        placed, t, ok = [], 0, True
        for c in it["cycles"]:
            dur = max(1, int(round(c)))
            s = t
            while s + dur <= span and not fits(s, dur, gpm):
                s += 1
            if s + dur > span:
                ok = False
                break
            for m in range(s, s + dur):
                gpm_use[m] += gpm
                conc[m] += 1
            placed.append((s, s + dur))
            t = s + dur + it["soak_min"]
        if not ok:
            for s, e in placed:
                for m in range(s, e):
                    gpm_use[m] -= gpm
                    conc[m] -= 1
            if need > max((b - a for a, b in free), default=0) and len(it["cycles"]) == 1:
                why = "Operating window: no free block long enough after play/blackouts"
            elif need > free_total:
                why = "Operating window too short after play/blackouts"
            else:
                why = f"Pump capacity ({cap} GPM / {maxc} concurrent zones) saturated in remaining window"
            unscheduled.append({"zone_id": it["zone_id"], "constraint": why})
            continue
        toL = lambda m: (w0.astimezone(timezone.utc) + timedelta(minutes=m)).astimezone(tz)
        placements.append({"zone_id": it["zone_id"], "gpm": gpm,
                           "cycles": [{"start": toL(s).isoformat(), "end": toL(e).isoformat()} for s, e in placed]})
    peak = max(gpm_use) if gpm_use else 0
    used = sum(gpm_use)
    avail = cap * free_total if free_total else 0
    status = "ok"
    if missing_cov and not coverage_confirmed:
        status = "needs_confirmation"
    return {
        "date": d.isoformat(), "tz": str(tz),
        "window": {"start": w0.isoformat(), "end": w1.isoformat(), "minutes": span},
        "blackouts": [{"start": b["start"].isoformat(), "end": b["end"].isoformat(), "reason": b["reason"]} for b in blocks],
        "free": [{"start": (w0.astimezone(timezone.utc) + timedelta(minutes=a)).astimezone(tz).isoformat(),
                  "end": (w0.astimezone(timezone.utc) + timedelta(minutes=b)).astimezone(tz).isoformat()} for a, b in free],
        "free_minutes": free_total, "placements": placements, "unscheduled": unscheduled,
        "peak_gpm": round(peak), "pump_gpm": cap, "utilization_pct": round(100 * used / avail, 1) if avail else None,
        "peak_utilization_pct": round(100 * peak / cap, 1) if cap else None,
        "missing_tee_coverage": missing_cov, "status": status,
    }
