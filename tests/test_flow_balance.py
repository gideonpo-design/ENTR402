import os
import sqlite3
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server as SV  # noqa: E402


def meter(id_, role, zone=None):
    return {"id": id_, "kind": "flow_meter", "props": {"role": role, "zone": zone}, "geom": {"type": "Point", "coords": [0, 0]}}


class FlowBalance(unittest.TestCase):
    """Leak check: field-valve meters vs their heads, and the master meter vs the field-valve meters added up."""

    def setUp(self):
        self.old = SV.CX
        SV.CX = sqlite3.connect(":memory:")
        SV.CX.execute("create table docs(course text, kind text, id text, data text, primary key(course, kind, id))")
        for a in (meter("FM-1", "master"), meter("FS-A", "zone", "A"), meter("FS-B", "zone", "B")):
            SV.put("t", "asset", a["id"], a)
        for z in ("A", "B"):
            SV.put("t", "zone", z, {"id": z, "name": "Zone " + z})

    def tearDown(self):
        SV.CX = self.old

    def night(self, a_gpm, b_gpm, leak):
        for i in range(6):
            ts = f"2026-07-15T01:{i * 5:02d}:00-04:00"
            SV.put("t", "zoneflow", ts + "|A", {"ts": ts, "meter": "FS-A", "zone": "A", "expected_gpm": 100, "gpm": a_gpm})
            SV.put("t", "zoneflow", ts + "|B", {"ts": ts, "meter": "FS-B", "zone": "B", "expected_gpm": 80, "gpm": b_gpm})
            SV.put("t", "telemetry", ts, {"ts": ts, "meter": "FM-1", "gpm": a_gpm + b_gpm + leak})

    def test_balanced_system_has_no_findings(self):
        self.night(101, 79, 0)
        fb = SV.flow_balance("t")
        self.assertEqual(fb["findings"], [])
        self.assertEqual({z["state"] for z in fb["zones"]}, {"ok"})

    def test_leak_inside_a_zone(self):
        self.night(150, 80, 0)
        f = SV.flow_balance("t")["findings"]
        self.assertEqual([(x["type"], x["zone"]) for x in f], [("zone_high", "A")])

    def test_mainline_leak_between_master_and_field_valves(self):
        self.night(100, 80, 25)
        f = SV.flow_balance("t")["findings"]
        self.assertEqual(len(f), 1)
        self.assertEqual(f[0]["type"], "mainline")
        self.assertAlmostEqual(f[0]["gpm"], 25)
        self.assertEqual(f[0]["readings"], 6)

    def test_low_flow_and_meter_noise(self):
        self.night(60, 84, 4)  # A plugged; B +5% and 4 GPM unaccounted are inside tolerance
        f = SV.flow_balance("t")["findings"]
        self.assertEqual([(x["type"], x["zone"]) for x in f], [("zone_low", "A")])


if __name__ == "__main__":
    unittest.main()
