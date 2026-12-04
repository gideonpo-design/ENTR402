import os
import sqlite3
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server as SV  # noqa: E402
import weatherlink as WL  # noqa: E402


def payload(**fields):
    return {"station_id": 1234, "sensors": [{"lsid": 1, "sensor_type": 45, "data": [dict(ts=1784160000, **fields)]}]}


class Parse(unittest.TestCase):
    """Reading a WeatherLink /v2/current reply, whatever model sent it."""

    def test_weatherlink_live_fields(self):
        o = WL.parse_current(WL.sample_payload())
        self.assertEqual(o["values"]["temp_f"], 81.4)
        self.assertEqual(o["values"]["wind_mph"], 6.2)  # 10-minute average preferred over the last gust
        self.assertEqual(o["used"]["wind_mph"], "wind_speed_avg_last_10_min")
        self.assertEqual(o["values"]["et_day_in"], 0.17)
        self.assertEqual(o["missing"], [])

    def test_vantage_names_and_mm_rain(self):
        o = WL.parse_current(payload(temp_out=70.0, hum_out=55, wind_speed=4, rain_day_mm=25.4))
        self.assertEqual(o["values"]["temp_f"], 70.0)
        self.assertEqual(o["values"]["rh_pct"], 55)
        self.assertAlmostEqual(o["values"]["rain_day_in"], 1.0)
        self.assertEqual(o["used"]["rain_day_in"], "rain_day_mm")

    def test_missing_et_stays_unknown(self):
        o = WL.parse_current(payload(temp=60, hum=50))
        self.assertIsNone(o["values"]["et_day_in"])
        self.assertIn("ET today", o["missing"])
        self.assertIn("Rain today", o["missing"])

    def test_rejects_non_weather_replies(self):
        with self.assertRaises(WL.LinkError):
            WL.parse_current({"error": "nope"})
        with self.assertRaises(WL.LinkError):
            WL.parse_current(payload(bar_sea_level=29.9))
        with self.assertRaises(WL.LinkError):
            WL.parse_current(payload(temp=True))  # a flag is not a reading

    def test_needs_key_and_secret(self):
        with self.assertRaises(WL.LinkError):
            WL.fetch_current("1", "", "s")

    def test_daily_record_keeps_extremes(self):
        a = WL.to_daily(WL.parse_current(payload(temp=80, hum=40, rainfall_daily_in=0.1)), "2026-07-16")
        b = WL.to_daily(WL.parse_current(payload(temp=75, hum=60, rainfall_daily_in=0.3, et_day=0.2)), "2026-07-16", a)
        self.assertEqual((b["temp_max_f"], b["rh_min"], b["rain_in"], b["et0"]), (80, 40, 0.3, 0.2))
        self.assertEqual((b["source"], b["kind"]), ("station", "observed"))


class Link(unittest.TestCase):
    """The server side: the secret never leaves, sample data never reaches the water balance."""

    def setUp(self):
        self.old = SV.CX
        SV.CX = sqlite3.connect(":memory:", check_same_thread=False)
        SV.CX.execute("create table docs(course text, kind text, id text, data text, primary key(course, kind, id))")
        SV.LOCK.acquire()  # the request handler holds the lock when it calls do_wxlink

    def tearDown(self):
        SV.LOCK.release()
        SV.CX = self.old

    def test_sample_link_is_never_used_for_watering(self):
        code, j = SV.do_wxlink("t", {"op": "save", "provider": "sample"}, "Supt")
        self.assertEqual(code, 200)
        rec = j["record"]
        self.assertEqual((rec["source"], rec["kind"]), ("sample", "sample"))
        self.assertEqual(SV.wx_public("t")["status"], "ok")

    def test_real_link_hides_secret_and_writes_station_record(self):
        with mock.patch.object(WL, "_get", return_value=payload(temp=82, hum=35, rainfall_daily_in=0.2, et_day=0.21)) as g:
            code, j = SV.do_wxlink("t", {"op": "save", "provider": "weatherlink", "api_key": "abcdKEY9876",
                                         "api_secret": "TOPSECRET", "station_id": "1234", "station_name": "Range"}, "Supt")
        self.assertEqual(code, 200)
        self.assertEqual(g.call_args[0][1:], ("abcdKEY9876", "TOPSECRET"))
        pub = SV.wx_public("t")
        self.assertNotIn("TOPSECRET", str(pub))
        self.assertNotIn("abcdKEY9876", str(pub))
        self.assertEqual(pub["key_hint"], "…9876")
        rec = j["record"]
        self.assertEqual((rec["source"], rec["kind"], rec["et0"], rec["rain_in"]), ("station", "observed", 0.21, 0.2))
        self.assertTrue(SV.get("t", "weather", rec["date"] + ":cloud"))

    def test_failed_sync_is_reported_and_keeps_link(self):
        with mock.patch.object(WL, "_get", return_value=payload(temp=82)):
            SV.do_wxlink("t", {"op": "save", "provider": "weatherlink", "api_key": "k", "api_secret": "s", "station_id": "1"}, "Supt")
        with mock.patch.object(WL, "_get", side_effect=WL.LinkError("WeatherLink refused the API key or secret.")):
            code, j = SV.do_wxlink("t", {"op": "sync"}, "Supt")
        self.assertEqual(code, 400)
        self.assertEqual(SV.wx_public("t")["status"], "error")
        self.assertIn("refused", SV.wx_public("t")["error"])

    def test_bad_credentials_save_nothing(self):
        with mock.patch.object(WL, "_get", side_effect=WL.LinkError("refused")):
            code, _ = SV.do_wxlink("t", {"op": "save", "provider": "weatherlink", "api_key": "k", "api_secret": "s", "station_id": "1"}, "Supt")
        self.assertEqual(code, 400)
        self.assertIsNone(SV.wx_public("t"))


if __name__ == "__main__":
    unittest.main()
