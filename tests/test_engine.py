import os
import sys
import unittest
from datetime import date, datetime
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import engine  # noqa: E402
import scheduler  # noqa: E402

TZ = ZoneInfo("America/Detroit")
ASOF = datetime(2026, 7, 15, 6, 0, tzinfo=TZ)


def zone(**kw):
    z = dict(id="G1", name="Green 1", kind="green", root_depth_in=4.0, awc_in_per_in=0.08, kc=0.8, trigger=0.6, refill=0.9,
             precip_rate_in_hr=0.5, efficiency=0.8, max_daily_gross_in=0.3, max_cycle_depth_in=0.12, soak_min=30,
             slope_pct=2, area_sqft=6000, gpm=90.0, holes=[{"hole": 1, "share": 1.0}])
    z.update(kw)
    return z


def day(d, et0=0.2, rain=0.0, irr=0.0):
    return {"date": d, "et0": et0, "et0_src": "station", "rain_in": rain, "rain_src": "station", "irr_gross_in": irr, "irr_src": []}


class Engine(unittest.TestCase):
    def test_sufficient_moisture_holds_despite_positive_et(self):
        r = engine.recommend(zone(), {"frac": 0.94}, [], None, None, ASOF)
        self.assertEqual(r["action"], "Hold")
        r = engine.recommend(zone(), {"frac": 0.99}, [day("d1", et0=0.05)], None, None, ASOF)  # 0.04 in turf use
        self.assertEqual(r["action"], "Hold")

    def test_dry_zone_waters_with_runtime_formula(self):
        r = engine.recommend(zone(), {"frac": 0.4}, [], None, None, ASOF)
        self.assertEqual(r["action"], "Water")
        net = (0.9 - 0.4) * 0.32
        self.assertAlmostEqual(r["net_in"], round(net, 3), places=3)
        self.assertAlmostEqual(r["gross_in"], round(net / 0.8, 3), places=3)  # efficiency applied once
        self.assertAlmostEqual(r["runtime_min"], round(60 * r["gross_in"] / 0.5, 1), places=0)

    def test_missing_rate_gives_check_not_runtime(self):
        r = engine.recommend(zone(precip_rate_in_hr=None), {"frac": 0.4}, [], None, None, ASOF)
        self.assertEqual(r["action"], "Check")
        self.assertIsNone(r["runtime_min"])

    def test_stale_probe_near_trigger_is_check(self):
        probe = {"id": "P", "ts": "2026-07-13T02:00:00-04:00", "vwc": 0.2, "wp": 0.06, "fc": 0.24, "calibrated": True, "depth_in": 3}
        r = engine.recommend(zone(), {"frac": 0.64}, [], probe, None, ASOF)
        self.assertEqual(r["action"], "Check")
        r = engine.recommend(zone(), {"frac": 0.95}, [], probe, None, ASOF)  # far from trigger: still decidable
        self.assertEqual(r["action"], "Hold")

    def test_fresh_probe_overrides_model(self):
        probe = {"id": "P", "ts": "2026-07-15T05:30:00-04:00", "vwc": 0.06 + 0.3 * 0.18, "wp": 0.06, "fc": 0.24, "calibrated": True, "depth_in": 3}
        r = engine.recommend(zone(), {"frac": 0.9}, [], probe, None, ASOF)
        self.assertEqual(r["action"], "Water")

    def test_missing_irrigation_history_is_not_zero(self):
        d = day("d1"); d["irr_gross_in"] = None
        b = engine.run_balance(zone(), {"frac": 0.7}, [d])
        self.assertFalse(b["known"])
        self.assertGreater(b["hi"], b["lo"])
        r = engine.recommend(zone(), {"frac": 0.7}, [d], None, None, ASOF)
        self.assertEqual(r["action"], "Check")

    def test_forecast_rain_is_timing_only(self):
        z = zone(kind="fairway", root_depth_in=6, awc_in_per_in=0.15, trigger=0.5, refill=0.85, efficiency=0.72)
        r = engine.recommend(z, {"frac": 0.45}, [], None, {"rain_in": 0.5, "prob": 0.8}, ASOF)
        self.assertEqual(r["action"], "Hold")
        self.assertTrue(r["held_for_rain"])
        self.assertAlmostEqual(r["frac"], 0.45)  # forecast never credited to stored water
        r = engine.recommend(z, {"frac": 0.45}, [], None, {"rain_in": 0.5, "prob": 0.3}, ASOF)
        self.assertEqual(r["action"], "Water")

    def test_observed_rain_credited_once(self):
        m = engine.merge_day("d", [{"source": "station", "inches": 0.05}, {"source": "manual", "inches": 0.06},
                                   {"source": "provider", "inches": 0.4, "kind": "forecast"}], [], [])
        self.assertEqual(m["rain_in"], 0.06)
        m = engine.merge_day("d", [], [{"id": "a", "gross_in": 0.2}, {"id": "a", "gross_in": 0.2}], [])
        self.assertEqual(m["irr_gross_in"], 0.2)
        m = engine.merge_day("d", [], [], [])
        self.assertIsNone(m["irr_gross_in"])
        m = engine.merge_day("d", [], [{"id": "n", "no_water": True}], [])
        self.assertEqual(m["irr_gross_in"], 0.0)

    def test_gallons_methods_and_shared_zone_aggregation(self):
        g = engine.gallons(zone(), 0.2, 24)
        self.assertEqual(g["gallons"], 90 * 24)
        self.assertEqual(g["alt_gallons"], round(0.2 * 6000 * 0.623))
        zs = [zone(id="A", holes=[{"hole": 3, "share": 0.5}, {"hole": 4, "share": 0.5}]), zone(id="B", holes=[{"hole": 4, "share": 1.0}])]
        agg = engine.aggregate_gallons(zs, [{"zone_id": "A", "action": "Water", "gallons": 1000}, {"zone_id": "B", "action": "Water", "gallons": 400},
                                            {"zone_id": "B", "action": "Hold"}])
        self.assertEqual(agg["course"], 1400)
        self.assertEqual(sum(agg["by_hole"].values()), 1400)

    def test_cycle_soak_shortened_on_slope(self):
        flat = engine.cycle_plan(zone(slope_pct=2, precip_rate_in_hr=0.3), 60)
        steep = engine.cycle_plan(zone(slope_pct=10, precip_rate_in_hr=0.3), 60)
        self.assertGreater(len(steep["cycles"]), len(flat["cycles"]))
        tiny = engine.cycle_plan(zone(slope_pct=10, precip_rate_in_hr=2.0), 60)
        self.assertGreaterEqual(min(tiny["cycles"]), 10)  # rotors never cycled below 10 min


CFG = {"allowed_start": "21:00", "allowed_end": "06:00", "pump_gpm": 300, "max_concurrent": 6, "round_hours": 4.5, "buffer_min": 30, "tz": "America/Detroit"}


class Scheduler(unittest.TestCase):
    def tees(self, d, times):
        return [{"date": d, "time": t} for t in times]

    def test_overnight_window_and_pump_cap(self):
        items = [{"zone_id": f"Z{i}", "kind": "green", "cycles": [10, 10], "soak_min": 30, "gpm": 120} for i in range(6)]
        s = scheduler.schedule(date(2026, 7, 15), items, CFG, self.tees("2026-07-15", ["06:30", "15:00"]) + self.tees("2026-07-16", ["06:30"]), [])
        self.assertEqual(s["window"]["minutes"], 540)
        self.assertLessEqual(s["peak_gpm"], 300)
        self.assertFalse(s["unscheduled"])
        for p in s["placements"]:
            for c in p["cycles"]:
                self.assertTrue(c["start"] >= "2026-07-15T21:00" and c["end"] <= "2026-07-16T06:00")

    def test_play_blocks_and_unscheduled_constraint(self):
        items = [{"zone_id": "Z", "kind": "fairway", "cycles": [60], "soak_min": 0, "gpm": 100}]
        tees = self.tees("2026-07-15", ["06:30", "20:00"]) + self.tees("2026-07-16", ["00:30"])
        s = scheduler.schedule(date(2026, 7, 15), items, CFG, tees, [])
        self.assertEqual(s["unscheduled"][0]["zone_id"], "Z")
        self.assertIn("window", s["unscheduled"][0]["constraint"].lower())
        big = [{"zone_id": "B", "kind": "green", "cycles": [10], "soak_min": 0, "gpm": 400}]
        s = scheduler.schedule(date(2026, 7, 15), big, CFG, tees, [])
        self.assertIn("exceeds pump", s["unscheduled"][0]["constraint"])

    def test_missing_tee_coverage_needs_confirmation(self):
        s = scheduler.schedule(date(2026, 7, 15), [], CFG, self.tees("2026-07-15", ["07:00"]), [])
        self.assertEqual(s["status"], "needs_confirmation")
        s = scheduler.schedule(date(2026, 7, 15), [], CFG, self.tees("2026-07-15", ["07:00"]), [], coverage_confirmed=True)
        self.assertEqual(s["status"], "ok")

    def test_dst_fall_back_night_is_one_hour_longer(self):
        s = scheduler.schedule(date(2026, 10, 31), [], CFG, [], [])
        self.assertEqual(s["window"]["minutes"], 600)  # 21:00 EDT → 06:00 EST
        s = scheduler.schedule(date(2026, 3, 7), [], CFG, [], [])
        self.assertEqual(s["window"]["minutes"], 480)  # spring forward

    def test_runoff_shortens_cycles_for_slope_and_low_spot(self):
        flat = engine.cycle_plan(zone(slope_pct=2, precip_rate_in_hr=0.3), 60)
        steep = engine.cycle_plan(zone(slope_pct=9.4, slope_source="USGS 3DEP", precip_rate_in_hr=0.3), 60)
        low = engine.cycle_plan(zone(slope_pct=9.4, terrain={"low_spot": True, "tpi_ft": -4.2}, precip_rate_in_hr=0.3), 60)
        self.assertEqual(flat["runoff_factor"], 1.0)
        self.assertEqual(steep["runoff_factor"], 0.5)
        self.assertLess(low["runoff_factor"], steep["runoff_factor"])
        self.assertGreater(len(low["cycles"]), len(flat["cycles"]))
        self.assertAlmostEqual(sum(low["cycles"]), 60, delta=0.2)  # same total water, split into more cycles

    def test_sequenced_vih_zone_uses_area_volume(self):
        g = engine.gallons(zone(kind="fairway", vih_sequenced=True, gpm=94, area_sqft=40000), 0.2, 30)
        self.assertEqual(g["gallons"], round(0.2 * 40000 * 0.623))
        g2 = engine.gallons(zone(gpm=60, area_sqft=10000), 0.2, 30)
        self.assertEqual(g2["gallons"], 1800)
        self.assertIsNotNone(g2["discrepancy_pct"])  # both methods shown when both are available


class Seed(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import seed
        cls.holes, cls.zones, cls.assets = seed.build_um()
        cls.by_id = {a["id"]: a for a in cls.assets}

    def test_eighteen_holes_from_osm(self):
        self.assertEqual([h["number"] for h in self.holes], list(range(1, 19)))
        self.assertTrue(all("OpenStreetMap" in h["placement"] for h in self.holes))
        for h in self.holes:  # inside the U-M property
            self.assertTrue(42.252 < h["green"][0] < 42.265 and -83.751 < h["green"][1] < -83.740)

    def test_every_head_traces_to_the_flow_meter(self):
        heads = [a for a in self.assets if a["kind"] == "rotor"]
        self.assertGreater(len(heads), 400)
        for hd in heads[::25]:
            cur, seen = self.by_id.get("LAT-" + hd["zone"]), 0
            while cur and cur["id"] != "FM-1" and seen < 40:
                cur, seen = self.by_id.get(cur["upstream"]), seen + 1
            self.assertIsNotNone(cur, hd["id"])
            self.assertEqual(cur["id"], "FM-1", hd["id"])

    def test_zone_ids_unique_and_scenario_zones_present(self):
        ids = [z["id"] for z in self.zones]
        self.assertEqual(len(ids), len(set(ids)))
        for zid in ("G07", "F09L", "G12", "T05", "F14R", "R0304", "PG"):
            self.assertIn(zid, ids)



class Pressure(unittest.TestCase):
    Z = {"id": "Z", "precip_rate_in_hr": 0.5, "gpm": 100.0}

    def test_orifice_law(self):
        z, info = engine.pressure_adjust(self.Z, 45, 80)
        self.assertAlmostEqual(info["flow_factor"], 0.75, places=3)  # sqrt(45/80)
        self.assertAlmostEqual(z["precip_rate_in_hr"], 0.375, places=3)
        self.assertAlmostEqual(z["gpm"], 75.0, places=1)
        self.assertEqual(self.Z["gpm"], 100.0)  # original untouched
        self.assertTrue(info["notes"])  # 45 psi is well below rated 80

    def test_no_pressure_means_no_change(self):
        z, info = engine.pressure_adjust(self.Z, None, 80)
        self.assertIs(z, self.Z)
        self.assertIsNone(info)

    def test_rated_pressure_no_warning_and_longer_runtime_when_low(self):
        _, info = engine.pressure_adjust(self.Z, 78, 80)
        self.assertEqual(info["notes"], [])
        low, _ = engine.pressure_adjust(self.Z, 60, 80)
        self.assertGreater(60 * 0.5 / low["precip_rate_in_hr"], 60 * 0.5 / self.Z["precip_rate_in_hr"])

    def test_high_pressure_warns(self):
        _, info = engine.pressure_adjust(self.Z, 100, 70, 70)
        self.assertTrue(any("above" in n for n in info["notes"]))

if __name__ == "__main__":
    unittest.main()
