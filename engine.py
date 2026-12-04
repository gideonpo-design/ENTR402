"""Fairway recommendation engine — deterministic root-zone water balance.

All depths are inches. Fractions are of total available water (TAW) in the
effective root zone. ET is water use; it never justifies watering by itself.

Daily balance (bounded):  S[t] = clamp(S[t-1] - ET0*Kc + effRain + net_irr, 0, TAW)
  * effRain  = observed rain only (manual > station > provider), credited once per day.
  * net_irr  = gross applied x application efficiency (efficiency applied ONCE, here).
  * forecast rain is NEVER part of the balance; it only feeds the Hold-for-rain timing rule.
Missing inputs are carried as bounds (lo/hi). If the bounds straddle the trigger the
answer is Check, because the missing data could change the decision.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta

ET0_HIGH = 0.30   # in/day assumed when ET0 missing (lower bound of storage)
ET0_LOW = 0.08    # in/day assumed when ET0 missing (upper bound of storage)
PROBE_FRESH_H = 12
PROBE_STALE_BAND = 0.12   # +/- fraction uncertainty when the zone's probe is stale
FORECAST_PROB_MIN = 0.6
GAL_PER_IN_SQFT = 0.623
MIN_CYCLE_MIN = 10.0


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# ---------------------------------------------------------------- inputs merge
RAIN_PRIORITY = {"manual": 0, "station": 1, "gauge": 1, "provider": 2}


def merge_day(date, rain_events, irrigation_events, et0_events):
    """Merge raw events for one zone-day into single values, crediting each once.

    rain_events: [{source, inches, kind}] kind 'observed'|'forecast' (forecast ignored)
    irrigation_events: [{id, gross_in|None, no_water:bool, source}] deduped by id
    et0_events: [{source, inches}] station preferred over provider
    Returns {date, rain_in|None, rain_src, irr_gross_in|None, irr_src, et0|None, et0_src}
    """
    obs = [r for r in rain_events if r.get("kind", "observed") == "observed" and r.get("inches") is not None]
    rain, rain_src = None, None
    if obs:
        best = sorted(obs, key=lambda r: RAIN_PRIORITY.get(r.get("source"), 9))[0]
        rain, rain_src = float(best["inches"]), best.get("source")

    seen, irr, irr_src, known = set(), 0.0, [], False
    for e in irrigation_events:
        key = e.get("id") or (e.get("source"), e.get("start"), e.get("gross_in"))
        if key in seen:
            continue
        seen.add(key)
        if e.get("no_water"):
            known = True
            irr_src.append("explicit no-watering")
            continue
        if e.get("gross_in") is not None:
            irr += float(e["gross_in"])
            known = True
            irr_src.append(e.get("source", "log"))
    et0, et0_src = None, None
    for src in ("station", "manual", "provider"):
        for e in et0_events:
            if e.get("source") == src and e.get("inches") is not None and et0 is None:
                et0, et0_src = float(e["inches"]), src
    return {"date": date, "rain_in": rain, "rain_src": rain_src,
            "irr_gross_in": irr if known else None, "irr_src": irr_src,
            "et0": et0, "et0_src": et0_src}


# ---------------------------------------------------------------- balance
def taw(zone):
    return zone["root_depth_in"] * zone["awc_in_per_in"]


def run_balance(zone, anchor, days):
    """anchor: {date, frac, source}; days: merged day dicts strictly after anchor date."""
    T = taw(zone)
    if not anchor or anchor.get("frac") is None:
        return {"known": False, "lo": 0.0, "hi": T, "S": None, "taw": T,
                "issues": ["No starting soil-water state (needs probe reading or saturating event)"], "trail": []}
    S = lo = hi = clamp(anchor["frac"], 0, 1) * T
    issues, trail = [], []
    kc, eff = zone["kc"], zone["efficiency"]
    for d in days:
        if d["et0"] is None:
            et_lo, et_hi, et = ET0_HIGH * kc, ET0_LOW * kc, None
            issues.append(f"{d['date']}: ET0 missing")
        else:
            et_lo = et_hi = et = d["et0"] * kc
        if d["rain_in"] is None:
            r_lo, r_hi = 0.0, 1.0
            issues.append(f"{d['date']}: rainfall unknown")
            r = 0.0
        else:
            r_lo = r_hi = r = d["rain_in"]
        if d["irr_gross_in"] is None:
            i_lo, i_hi, i = 0.0, zone["max_daily_gross_in"] * eff, 0.0
            issues.append(f"{d['date']}: irrigation history unknown (not assumed zero)")
        else:
            i_lo = i_hi = i = d["irr_gross_in"] * eff
        S = clamp(S - (et if et is not None else (et_lo + et_hi) / 2) + r + i, 0, T)
        lo = clamp(lo - et_lo + r_lo + i_lo, 0, T)
        hi = clamp(hi - et_hi + r_hi + i_hi, 0, T)
        trail.append({"date": d["date"], "et_c": round(et, 3) if et is not None else None,
                      "rain": d["rain_in"], "rain_src": d["rain_src"],
                      "net_irr": round(i, 3) if d["irr_gross_in"] is not None else None,
                      "frac": round(S / T, 3), "lo": round(lo / T, 3), "hi": round(hi / T, 3)})
    return {"known": not issues, "S": S, "lo": lo, "hi": hi, "taw": T, "issues": issues, "trail": trail}


def probe_fraction(probe, asof):
    """Returns (frac|None, status, note). Uses explicit calibration + freshness + depth rules."""
    if not probe:
        return None, "none", "No soil probe assigned"
    ts = datetime.fromisoformat(probe["ts"])
    age_h = (asof - ts).total_seconds() / 3600
    if probe.get("quality") not in (None, "ok"):
        return None, "bad", f"Probe {probe['id']} quality flag: {probe.get('quality')}"
    if age_h > PROBE_FRESH_H:
        return None, "stale", f"Probe {probe['id']} stale — last seen {age_h:.0f} h ago"
    if not probe.get("calibrated"):
        return None, "uncalibrated", f"Probe {probe['id']} lacks site calibration"
    wp, fc = probe["wp"], probe["fc"]
    frac = clamp((probe["vwc"] - wp) / (fc - wp), 0, 1)
    return frac, "fresh", f"Probe {probe['id']} {probe['vwc']*100:.0f}% VWC at {probe['depth_in']} in, {age_h:.1f} h old"


# ---------------------------------------------------------------- recommendation
def cycle_plan(zone, runtime_min):
    rate = zone["precip_rate_in_hr"]
    base = zone.get("max_cycle_depth_in", 0.15)
    slope = zone.get("slope_pct") or 0
    factor = 0.5 if slope > 8 else (0.75 if slope > 4 else 1.0)
    notes = []
    if factor < 1:
        notes.append(f"slope {slope:.1f}% ({zone.get('slope_source') or 'source unknown'})")
    terr = zone.get("terrain") or {}
    if terr.get("low_spot"):
        factor *= 0.75
        notes.append(f"low spot, {terr.get('tpi_ft')} ft below surroundings: collects run-on")
    inf = zone.get("infiltration_in_hr")
    if inf and rate > inf:
        factor *= 0.85
        notes.append(f"precip {rate:.2f} in/hr exceeds infiltration {inf:.2f} in/hr")
    if zone.get("ponding_observed"):
        factor *= 0.75
        notes.append("ponding observed")
    factor = round(factor, 3)
    max_cycle = max(MIN_CYCLE_MIN, 60 * base * factor / rate)  # rotors need full arcs: never under 10 min
    n = max(1, math.ceil(runtime_min / max_cycle - 1e-9))
    each = round(runtime_min / n, 1)
    # soak long enough for one cycle's water to infiltrate (x1.5 margin), between 15 min and the zone's configured soak
    cap = zone.get("soak_min", 30)
    if inf:
        soak = min(cap, max(15, math.ceil(1.5 * 60 * (each * rate / 60) / inf)))
    else:
        soak = cap
    return {"cycles": [each] * n, "soak_min": soak if n > 1 else 0,
            "max_cycle_min": round(max_cycle, 1), "runoff_factor": factor, "runoff_notes": notes}


def gallons(zone, gross_in, runtime_min):
    gpm_g = zone["gpm"] * runtime_min if zone.get("gpm") and runtime_min is not None else None
    area_g = gross_in * zone["area_sqft"] * GAL_PER_IN_SQFT if zone.get("area_sqft") else None
    if zone.get("vih_sequenced") and area_g is not None:
        # heads run in rotation, so zone GPM is only the peak draw: volume comes from area x depth
        return {"gallons": round(area_g), "method": "gross in x sq ft x 0.623 (VIH rotation; GPM is peak draw only)",
                "alt_gallons": None, "discrepancy_pct": None}
    if gpm_g is not None:
        disc = round(100 * (gpm_g - area_g) / area_g, 1) if area_g else None
        return {"gallons": round(gpm_g), "method": "calibrated GPM x minutes",
                "alt_gallons": round(area_g) if area_g is not None else None, "discrepancy_pct": disc}
    if area_g is not None:
        return {"gallons": round(area_g), "method": "gross in x sq ft x 0.623", "alt_gallons": None, "discrepancy_pct": None}
    return {"gallons": None, "method": "unknown — needs zone GPM or area", "alt_gallons": None, "discrepancy_pct": None}


def pressure_adjust(zone, op_psi, ref_psi, rated_psi=None):
    """Nozzle flow follows the orifice law, Q = Qref * sqrt(P / Pref), so precipitation rate and zone GPM scale by the
    same factor when heads run at a different pressure from the one the rate was established at (ref_psi: the catch-can
    test pressure, else the heads' rated pressure). Returns (adjusted zone copy, info)."""
    if not op_psi or not ref_psi or op_psi <= 0 or ref_psi <= 0:
        return zone, None
    k = math.sqrt(op_psi / ref_psi)
    z = dict(zone)
    if z.get("precip_rate_in_hr"):
        z["precip_rate_in_hr"] = round(z["precip_rate_in_hr"] * k, 3)
    if z.get("gpm"):
        z["gpm"] = round(z["gpm"] * k, 1)
    rated = rated_psi or ref_psi
    notes = []
    if op_psi < 0.85 * rated:
        notes.append(f"{op_psi:g} psi is more than 15% below the heads' rated {rated:g} psi: throw shortens and uniformity drops; check for a restriction or pump setpoint")
    elif op_psi > 1.2 * rated:
        notes.append(f"{op_psi:g} psi is more than 20% above rated {rated:g} psi: fine droplets drift and mist; consider pressure regulation")
    info = {"operating_psi": op_psi, "reference_psi": ref_psi, "rated_psi": rated, "flow_factor": round(k, 3),
            "precip_rate_in_hr": z.get("precip_rate_in_hr"), "gpm": z.get("gpm"), "notes": notes}
    return z, info


def recommend(zone, anchor, days, probe, forecast, asof, override=None):
    """forecast: {rain_in, prob, et0} for the next 24 h (timing input only)."""
    trig, refill, T = zone["trigger"], zone["refill"], taw(zone)
    bal = run_balance(zone, anchor, days)
    reasons, missing, sources = [], list(bal["issues"]), []
    pf, pstatus, pnote = probe_fraction(probe, asof)
    sources.append(pnote)
    if pstatus == "fresh":
        model_frac = bal["S"] / T if bal["S"] is not None else None
        frac = lo = hi = pf
        if model_frac is not None:
            reasons.append(f"Probe corrected model by {100*(pf-model_frac):+.0f} pts" if abs(pf - model_frac) >= 0.005 else "Probe reading agrees with the modelled balance")
        missing = []
    else:
        if bal["S"] is None:
            return _out(zone, asof, "Check", "No reliable soil-water state", missing=missing, sources=sources)
        frac, lo, hi = bal["S"] / T, bal["lo"] / T, bal["hi"] / T
        if pstatus in ("stale", "bad", "uncalibrated"):
            lo, hi = lo - PROBE_STALE_BAND, hi + PROBE_STALE_BAND
            missing.append(pnote)
    straddles = lo <= trig < hi
    base = {"frac": round(frac, 3), "lo": round(max(lo, 0), 3), "hi": round(min(hi, 1), 3), "trigger": trig,
            "refill": refill, "taw_in": round(T, 2), "trail": bal["trail"], "forecast": forecast}
    if straddles and missing:
        return _out(zone, asof, "Check", f"Missing data could change the decision (range {max(lo,0)*100:.0f}–{min(hi,1)*100:.0f}% vs {trig*100:.0f}% trigger)",
                    missing=missing, sources=sources, **base)
    if frac > trig:
        r = f"{frac*100:.0f}% stored vs {trig*100:.0f}% trigger — sufficient; ET alone does not justify watering"
        return _out(zone, asof, "Hold", r, missing=missing, sources=sources, reasons=reasons, **base)
    net = (refill - frac) * T
    fr = forecast or {}
    if fr.get("rain_in") is not None and (fr.get("prob") or 0) >= FORECAST_PROB_MIN and fr["rain_in"] >= net:
        r = (f"Below trigger ({frac*100:.0f}%) but forecast {fr['rain_in']:.2f} in rain ({fr['prob']*100:.0f}%) covers "
             f"{net:.2f} in deficit — hold, re-check after rain is observed")
        return _out(zone, asof, "Hold", r, missing=missing, sources=sources, reasons=reasons, held_for_rain=True, net_in=round(net, 2), **base)
    gross = net / zone["efficiency"]
    capped = False
    if gross > zone["max_daily_gross_in"]:
        gross, capped = zone["max_daily_gross_in"], True
        reasons.append(f"Capped at max daily depth {gross:.2f} in")
    if override and override.get("gross_in") is not None:
        reasons.append(f"Override: gross {gross:.2f} → {override['gross_in']:.2f} in ({override.get('why','')})")
        gross = float(override["gross_in"])
    rate = zone.get("precip_rate_in_hr")
    if not rate or rate <= 0:
        return _out(zone, asof, "Check", "Water needed but runtime cannot be computed — no valid application rate",
                    missing=missing + ["Calibrated precipitation rate (in/hr)"], sources=sources, reasons=reasons,
                    net_in=round(net, 3), gross_in=round(gross, 3), runtime_min=None, **base)
    runtime = 60 * gross / rate
    if override and override.get("runtime_min") is not None:
        reasons.append(f"Override: runtime {runtime:.0f} → {override['runtime_min']:.0f} min ({override.get('why','')})")
        runtime = float(override["runtime_min"])
        gross = runtime * rate / 60
    cp = cycle_plan(zone, runtime)
    g = gallons(zone, gross, runtime)
    r = f"{frac*100:.0f}% stored ≤ {trig*100:.0f}% trigger; refill to {refill*100:.0f}% needs {net:.2f} in net"
    return _out(zone, asof, "Water", r, missing=missing, sources=sources, reasons=reasons,
                net_in=round(net, 3), gross_in=round(gross, 3), runtime_min=round(runtime, 1), capped=capped,
                **cp, **g, **base)


def _out(zone, asof, action, reason, missing=None, sources=None, reasons=None, **kw):
    missing = missing or []
    conf = "low" if action == "Check" else ("medium" if missing else "high")
    o = {"zone_id": zone["id"], "zone": zone["name"], "kind": zone["kind"], "action": action, "reason": reason,
         "reasons": reasons or [], "missing": missing, "sources": sources or [], "confidence": conf,
         "rate_source": zone.get("rate_source"), "computed_at": asof.isoformat()}
    o.update(kw)
    return o


# ---------------------------------------------------------------- aggregation
def aggregate_gallons(zones, recs):
    """Totals by zone, hole, course. Shared zones are split by area share so totals never double count."""
    by_zone, by_hole, unknown = {}, {}, []
    zmap = {z["id"]: z for z in zones}
    for r in recs:
        if r.get("action") != "Water":
            continue
        g = r.get("gallons")
        if g is None:
            unknown.append(r["zone_id"])
            continue
        by_zone[r["zone_id"]] = g
        for h in zmap[r["zone_id"]].get("holes", []):
            by_hole[h["hole"]] = by_hole.get(h["hole"], 0) + g * h["share"]
    return {"by_zone": by_zone, "by_hole": {k: round(v) for k, v in sorted(by_hole.items())},
            "course": sum(by_zone.values()), "unknown_zones": unknown}
