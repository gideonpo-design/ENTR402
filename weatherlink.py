"""Cloud weather link: read an on-site station's data from its maker's cloud, with no hardware on Fairway's side.

Davis WeatherLink v2 (api.weatherlink.com): the station owner makes an API key and secret on weatherlink.com
(Account -> Generate v2 key). The key goes in the `api-key` query parameter, the secret in the `X-Api-Secret`
header (never in the URL). /v2/stations lists the account's stations; /v2/current/{station-id} returns
{"station_id", "sensors": [{"lsid", "sensor_type", "data_structure_type", "data": [{...}]}]}.

Field names differ by station model (WeatherLink Live, Vantage Pro2 via WeatherLink IP/console, EnviroMonitor),
so the parser looks for each value under every name it is known by and reports which field it used.
A value the station does not send stays None (unknown), never zero."""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

BASE = "https://api.weatherlink.com/v2"
MM_PER_IN = 25.4

# value -> candidate field names, most specific first. "_mm" fields are converted to inches.
FIELDS = {
    "temp_f": ["temp", "temp_out", "temp_last", "temp_avg"],
    "rh_pct": ["hum", "hum_out", "hum_last", "hum_avg"],
    "wind_mph": ["wind_speed_avg_last_10_min", "wind_speed_avg_last_2_min", "wind_speed_avg", "wind_speed_last", "wind_speed"],
    "rain_day_in": ["rainfall_daily_in", "rain_day_in", "rainfall_day_in", "rainfall_daily_mm", "rain_day_mm", "rainfall_day_mm"],
    "rain_rate_in_hr": ["rain_rate_last_in", "rain_rate_in", "rain_rate_last_mm", "rain_rate_mm"],
    "et_day_in": ["et_day", "et_day_in"],
    "solar_wm2": ["solar_rad", "solar_rad_avg", "solar_rad_last"],
    "temp_hi_f": ["temp_day_hi", "temp_hi_day", "temp_hi"],
    "temp_lo_f": ["temp_day_lo", "temp_lo_day", "temp_lo"],
}
LABELS = {"temp_f": "Temperature", "rh_pct": "Humidity", "wind_mph": "Wind", "rain_day_in": "Rain today", "rain_rate_in_hr": "Rain rate",
          "et_day_in": "ET today", "solar_wm2": "Solar", "temp_hi_f": "High today", "temp_lo_f": "Low today"}


class LinkError(Exception):
    """A problem the superintendent can fix (wrong key, wrong station, no data); the message says how."""


def parse_current(payload):
    """WeatherLink /current JSON -> {ts, station_id, values{...}, used{value: field}, sensors, missing[]}."""
    if not isinstance(payload, dict) or not isinstance(payload.get("sensors"), list):
        raise LinkError("That isn't WeatherLink current-conditions data (no 'sensors' list).")
    records = []
    for s in payload["sensors"]:
        for d in (s.get("data") or []):
            if isinstance(d, dict):
                records.append(d)
    values, used, ts = {}, {}, None
    for key, names in FIELDS.items():
        for name in names:
            hit = next((r[name] for r in records if isinstance(r.get(name), (int, float)) and not isinstance(r.get(name), bool)), None)
            if hit is not None:
                v = float(hit) / MM_PER_IN if name.endswith("_mm") else float(hit)
                values[key] = round(v, 3)
                used[key] = name
                break
        else:
            values[key] = None
    tss = [r["ts"] for r in records if isinstance(r.get("ts"), (int, float))]
    if tss:
        ts = datetime.fromtimestamp(max(tss), timezone.utc).isoformat(timespec="seconds")
    found = [k for k in ("temp_f", "rh_pct", "wind_mph", "rain_day_in", "et_day_in", "solar_wm2") if values.get(k) is not None]
    if not found:
        raise LinkError("The station answered, but none of its readings could be read (no temperature, humidity, wind, rain, ET or solar).")
    return {"ts": ts, "station_id": payload.get("station_id"), "values": values, "used": used,
            "sensors": len(payload["sensors"]), "missing": [LABELS[k] for k in ("rain_day_in", "et_day_in", "wind_mph", "temp_f") if values.get(k) is None]}


def _get(path, api_key, api_secret, timeout=12):
    if not api_key or not api_secret:
        raise LinkError("Enter both the API key and the API secret from weatherlink.com (Account -> API key v2).")
    url = f"{BASE}/{path}?" + urllib.parse.urlencode({"api-key": api_key.strip()})
    req = urllib.request.Request(url, headers={"X-Api-Secret": api_secret.strip(), "Accept": "application/json", "User-Agent": "Fairway/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise LinkError("WeatherLink refused the API key or secret. Check both on weatherlink.com -> Account.") from None
        if e.code == 404:
            raise LinkError("WeatherLink has no station with that ID on this account. Leave Station ID empty to list your stations.") from None
        if e.code == 429:
            raise LinkError("WeatherLink says too many requests. Try again in a minute.") from None
        raise LinkError(f"WeatherLink answered with an error ({e.code}).") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise LinkError(f"Couldn't reach WeatherLink from the Fairway server ({getattr(e, 'reason', e)}).") from None
    except ValueError:
        raise LinkError("WeatherLink sent something that isn't JSON.") from None


def list_stations(api_key, api_secret):
    j = _get("stations", api_key, api_secret)
    return [{"station_id": s.get("station_id"), "name": s.get("station_name") or s.get("name") or str(s.get("station_id")),
             "city": s.get("city"), "lat": s.get("latitude"), "lng": s.get("longitude")} for s in (j.get("stations") or [])]


def fetch_current(station_id, api_key, api_secret):
    sid = str(station_id or "").strip()
    if not sid:
        raise LinkError("Choose a station.")
    return parse_current(_get(f"current/{urllib.parse.quote(sid, safe='')}", api_key, api_secret))


def sample_payload(now=None):
    """A WeatherLink Live-shaped reply for trying the link without an account. Labelled 'sample' wherever it is shown."""
    ts = int((now or datetime.now(timezone.utc)).timestamp())
    return {"station_id": 0, "generated_at": ts, "sensors": [
        {"lsid": 1, "sensor_type": 45, "data_structure_type": 10, "data": [{
            "ts": ts, "temp": 81.4, "hum": 46.0, "wind_speed_last": 5.0, "wind_speed_avg_last_10_min": 6.2,
            "rainfall_daily_in": 0.12, "rain_rate_last_in": 0.0, "solar_rad": 712, "et_day": 0.17}]},
        {"lsid": 2, "sensor_type": 242, "data_structure_type": 12, "data": [{"ts": ts, "bar_sea_level": 29.98}]}]}


def to_daily(obs, local_date, prev=None):
    """Fold one reading into that day's weather record (the engine's 'station' source). Totals are day-to-date,
    so the latest reading wins; high temperature and low humidity keep the extreme seen so far."""
    v, p = obs["values"], prev or {}
    hi = max([x for x in (v.get("temp_hi_f"), v.get("temp_f"), p.get("temp_max_f")) if x is not None], default=None)
    rh = min([x for x in (v.get("rh_pct"), p.get("rh_min")) if x is not None], default=None)
    return {"date": local_date, "source": "station", "kind": "observed",
            "et0": v.get("et_day_in"), "rain_in": v.get("rain_day_in"),
            "temp_max_f": round(hi, 1) if hi is not None else None, "rh_min": round(rh) if rh is not None else None,
            "wind_mph": v.get("wind_mph"), "solar_wm2": v.get("solar_wm2"), "obs_ts": obs.get("ts")}
