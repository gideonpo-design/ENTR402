# Fairway — irrigation atlas & decision support (class prototype)

<img src="static/brand/lockup.svg" alt="Fairway — irrigation, hole by hole" width="320">

Map-first irrigation management for golf course superintendents. Advisory mode only: nothing issues equipment commands.

## Run

```bash
git clone https://github.com/gideonpo-design/ENTR402.git && cd ENTR402
python3 server.py --reset
```
On the Mac copy: `cd ~/Downloads/"ENTR402 Irrigation Project"/fairway && git pull && python3 server.py --reset`.

Open http://127.0.0.1:8640 and sign in. Needs only macOS's built-in Python 3.9+, no installs. `--reset` puts the U-M demo back to its seeded scenario; the **Reset demo** button (U-M superintendents only) does the same in the app. Neither touches accounts or other courses.

**Demo logins** (made on first start; a password you change is kept):

| Username | Password | Can open |
|---|---|---|
| `umich` | `GoBlue-Fairway26` | U-M Golf Course (the full demo), as superintendent |
| `umtech` | `GoBlue-Tech26` | U-M, as technician (the phone view) |
| `huronhills` | `HuronHills-2026` | Huron Hills **and** U-M, as superintendent of both |

Anyone can *Create account*; a new account sees no course until it adds one (see Accounts below).
Network is needed only for the Leaflet library, the Esri aerial tiles and the live Open-Meteo card. Without it the map falls back to a plain schematic. Settings: see `.env.example` (export the variables; none are required).

The supplied U-M drawings are **not in the repo**. Copy them into `private/` (`um-irrigation-asbuilt-1992.jpg`, `um-irrigation-clute-1995.jpg`) to use the Drawings overlay.

Tests: `python3 -m unittest discover tests` (42 tests. Weather link: WeatherLink fields from different station models, mm rain converted, missing ET stays unknown, secret never sent to the browser, sample readings never used for watering, a failed check keeps the link and shows why. Leak check: balanced night, leak inside a zone, mainline leak, low flow with meter noise ignored. Accounts: passwords hashed, weak passwords refused, sessions stored hashed, lockout, per-course access. Engine: Hold at 94% even with positive ET, stale probe gives Check, missing irrigation history is not treated as zero, forecast rain vs observed rain, rain credited once, missing rate gives Check, shared-zone gallons, overnight/DST windows, pump and window constraints, tee-time coverage, slope/low-spot runoff, 10-min minimum cycle, VIH gallons, 18 OSM holes, every head traces to the flow meter, pressure-flow correction).

## 90-second demo

1. **Sign in** as `umich` → the U-M course opens (the logo always goes back to your course list). Note the purple *Demo scenario* badge: simulated summer data, 15 Jul 2026.
2. **Hole 7** (left grid) → the map flies to the real hole 7 → Green 7 is **Water**: a fresh probe reads 38% stored vs a 60% trigger. Open it to see the stored-water chart (trigger/refill lines, tonight's projected refill, hover for each day), the daily water budget bars, net vs gross (efficiency applied once), runtime = 60 × gross ÷ in/hr, cycle/soak, gallons by both methods, proposed window.
3. **Hole 9** → Fairway 9 left is **Hold for rain**: below trigger, but 0.40 in forecast at 70% covers the deficit. Forecast rain is never credited to stored water.
   Fairway 9 left is on a real 9.4% slope (USGS 3DEP), so its cycles are halved.
4. **Hole 12** → Green 12 is **Check**: probe P-12 is stale (52 h, battery 3%), so the uncertainty band straddles the trigger. Hole 5 → Tee 5 is **Check** because the 13 Jul controller log is missing (unknown, not zero). Fairway 14 right is **Check** because it has no application rate, so no runtime.
5. Heads stay hidden on the course view. Click a **hole** (e.g. 14) to see every lateral and head on it, coloured by its zone's call; click a **zone** to see only its heads. Heads pop in with their spray arc, station ID and throw-radius circle, plus its lateral; other zones fade. Hover a row in the zone's head table to find that head, or click any head → drawer with model and specs (Toro models from the 1992 as-built legend). Hydraulic trace runs source → pump → backflow → master → meter → mainline → gate valve → lateral → head. The control trace (24 VAC → satellite → comm cable → central, plus 120 V) is separate. Upstream shutoff and last repair are shown. Log service with a photo or GPS.
6. **Override**: Green 7 → *Override* → runtime 30 min, with a reason → recalculates; *History* tab shows before/after and the reason for the change.
7. **Plan → Run times**: pick zones (tonight's watering, all greens/tees/fairways, a hole, or one zone) and see exactly how long to run each one tonight, to the second: every cycle with its start and finish, the soak between, total run time, inches and gallons. Zones that should not run say why (Hold, or Check with what's missing). Export or print the selection. Below it: pump-load chart against the 300 GPM limit, then the overnight Gantt 21:00–06:00 with play, mowing and wind blackouts hatched. Pump is derated to 300 GPM (scenario: Pump 1 down). **Gallons by hole** is a bar chart split by greens, tees, fairways and rough, with a tick for the existing Program A; hover for the numbers, click a hole to put its zones in the run sheet (a shared zone is split by area, not double-counted). Existing Program A vs proposed, zone by zone, is below. Approve plan saves it for review only.
8. **Calendar**: one column per night, 20:00 → 07:00, with the 21:00–06:00 watering window in white. Week view groups each night's runs by hole (click for the zones and times); Day view shows every zone cycle; Month shows totals. Proposed plan, controller logs, the existing Program A and blocked times (play, mowing, wind) can each be shown or hidden; the red line is the scenario clock.
9. **Imports → Tee times → Load sample → Import**: a 6:00 PM shotgun pushes play to 23:00. Back on **Plan**, R0304 becomes **Unscheduled — pump capacity** (it fits before the import). The sample's duplicate row is skipped and its bad time is rejected by row. In the schedule sample, `SAT-99/3` is rejected as unmapped (it is not guessed).
10. **Hydraulics**: set the pressure at the heads (course default or per zone) and runtimes, gallons and pump load recalculate (flow ∝ √pressure). For example, Green 7 at 55 psi instead of its rated 70 psi gives a 25.7 min run instead of 22.8, with a low-pressure warning. Add flow meters or pressure sensors (pump station or the mainline at any hole), set their alert limits, and log manual readings; a reading past a limit raises an alert.
11. **Leak check** (top of **Hydraulics**): a flow sensor sits before every field valve (`FS-<zone>`) and one at the master valve (`FM-1`). Two comparisons on every reading: each zone's sensor vs what its heads should draw, and the master vs all open field-valve sensors added up. The simulated night shows all three cases: **Fairway 10 right** reads +49% (water escaping after its field valve: the broken head in WO-101), **Tee 3** reads −36% (plugged nozzle or valve not fully open), and between 01:20 and 02:40 the master reads 30 GPM more than the field valves together (a **mainline leak**, shaded red on the chart). Click a zone to see it on the map; tolerances are editable.
12. **Alerts**: flow and pressure charts with the alert windows shaded; off-cycle flow 04:15–05:00 (after the drain-down allowance), the three leak-check findings, low pressure while watering, stale probe.
13. **Map → Drawings**: overlay of the supplied 1992 as-built. Click a feature on the drawing, then the aerial, ×3 or more → affine fit with RMS error and independent check points; *Save alignment*.
14. **Field** (phone width): find `7-3` or `IV-07` → upstream shutoff, last repair, service log; catch-can calibration → new in/hr → recalculates.
15. **Work orders (superintendent → technician)**: on the map press **⚠ Report problem** and tap the exact spot, or tap a head, valve or pipe (or use *Report a problem* in any item's drawer, or *Create work order* on an alert). Drag the pin if needed, choose the item, write a note, set priority and assign it. Three open orders are seeded from the scenario (WO-101 leak inside Fairway 10 right at head 10-29, WO-102 off-cycle leak on ML-12, WO-103 head 7-3 arc).
16. **Technician on a phone**: sign in as `umtech` (a superintendent can press the role button for a *Technician preview*). The phone shows the work-order queue; tap one for the pin on the aerial, the superintendent's note, the item's model/nozzle/arc/station, the gate valve to shut off first, and walking directions in Google or Apple Maps. *Start work → Fixed* (with what was done, a photo and optional GPS) writes into the item's service record and turns it back to ok; the superintendent then closes it.

17. **Another course, your own irrigation map**: sign out, sign in as `huronhills` → pick **Huron Hills** (real 18 holes from OpenStreetMap, no irrigation yet) → **⬆ Upload CSV** on the map → choose `samples/irrigation_sample_huron_hills.csv` (a *simulated* layout for holes 1–3). Every row is checked first and shown in orange; *Add to the map* saves it: 24 heads in 6 new zones, gate valves, satellites, laterals and a mainline. Click a zone to see its heads.

## Accounts, courses and privacy

- **Sign in** with a username and password. Passwords are stored only as salted PBKDF2-SHA256 hashes; a sign-in is a random token in an HttpOnly, SameSite=Strict cookie (the database keeps only its hash) and lasts 14 days. 5 wrong passwords lock the account for 10 minutes.
- **Courses are private.** Every request for a course's map, work orders, photos or readings is checked on the server against its team. Search shows only course names.
- **Several courses per person.** On the start page, search for a course and add it: if nobody manages it on Fairway yet, you become its superintendent. If it already has one, they add you from **Account → Team** (by username, or by making a login for a new technician there). *Set up a new property* makes a course that isn't listed, with you as its superintendent.
- **Roles.** A superintendent has full access and manages the team. A technician sees the map and work orders, updates orders, logs service and meter readings, and cannot change plans, settings, the map or the team.
- **Account page** (👤 in the header): name, password (other devices are signed out), *sign out of all other devices*, leave a course, delete the account. Privacy settings: show my name on updates (or only my role); attach my phone's location to updates (off = never stored). Per course: technicians see every order or only the ones assigned to them.

## Uploading your irrigation map

On the map, superintendents get **⬆ Upload CSV**. One row per head, valve, controller, meter or sensor, with `lat`/`lng` in decimal degrees (GPS survey, traced as-builts, or a central-control export). Pipes and wires are several rows sharing a `line_id`, in `seq` order. Columns: `id, kind, lat, lng, zone, zone_kind, label, line_id, seq, manufacturer, model, arc, radius_ft, rated_gpm, rated_psi, diameter_in, station, controller, upstream, notes` (only `kind`, `lat`, `lng` are required). Kinds: rotor/head, spray, isolation_valve/valve, main_valve, quick_coupler, controller/satellite, pump, backflow, water_source, flow_meter, pressure_sensor, soil_sensor, weather_station, mainline, lateral, comm_cable, control_wire, power_120v. A new `zone` id creates the zone (type from `zone_kind`, else guessed from where its heads sit; agronomy defaults for that type; outline drawn around its heads). Rows more than 4 km from the course, unknown kinds, repeated ids and one-point pipes are rejected by row; nothing is saved until every row passes. Uploaded items are marked *uploaded — field-verify*. Template: `samples/irrigation_template.csv`.

## The other courses

The 14 searchable courses besides U-M show their real routing: holes 1–18 (with greens, tees, fairways where mapped) from OpenStreetMap, picked from each course's own OSM outline (`geo/<id>_osm.json`, ODbL). Multi-course sites are separated by their OSM tags: Bethpage *Black*, Pinehurst *#2*, Sawgrass *Stadium*, Whistling Straits (the lakeside route), Augusta's 18 (not the par-3 course), Torrey *South*, Oakland Hills *South*. Huron Hills has holes but no green/tee polygons in OSM, so those are drawn as small estimates and labelled so. Rebuild: download each course's area from the OSM API to a folder, then `python3 tools_osm_courses.py <folder>`. No irrigation data exists for these courses until their superintendent uploads it.

## Technicians' phones

For phones on the same Wi-Fi as the computer running Fairway:

```
FAIRWAY_HOST=0.0.0.0 python3 server.py
```

Then open `http://<computer's IP>:8640` on the phone (find the IP in System Settings → Wi-Fi → Details) and sign in as the technician. A link to one job: `/?wo=WO-101`. The *Directions* buttons work over plain http. The live "you are here" dot uses the phone's GPS, which browsers only allow over https, so for that the app needs to be hosted with a certificate; set `FAIRWAY_HTTPS=1` there so the sign-in cookie is marked Secure. Over plain http on shared Wi-Fi, passwords travel unencrypted: fine for a class demo, not for real use.

## Leak detection from flow sensors

Fairway balances water through the system the way a superintendent would by hand, with no extra hardware beyond the meters:

- **Inside a zone.** The meter just before a field valve sees only that zone. Its reading is compared with the flow its heads should draw at their operating pressure (rated GPM × √(P ÷ P<sub>rated</sub>), from the head list). The median of the zone's readings over its run is used, so one spike does not raise an alert. Above the tolerance (default 15% *and* at least 10 GPM) means water escapes after the valve: a broken or stuck-open head, a swing joint or the lateral. Below it means a plugged nozzle or filter, heads not popping up, a valve not fully open, or low pressure.
- **On the mainline.** At each timestamp the master meter should equal the sum of the field-valve meters of the zones that are open. A gap above the tolerance (default 3% of master flow *and* 10 GPM) for 2+ readings in a row means water is leaving between the master valve and the field valves. Close isolation valves one at a time during a run and watch the gap to bracket it. With no field valve open, any flow at the master is the off-cycle alert.
- **Your sensors.** On **Hydraulics → Add a meter**, choose *Before the field valve of …* for a zone sensor, or tick *Master meter* at the main valve. In an irrigation CSV, a `flow_meter` row with a `zone` is that zone's field-valve sensor; one labelled "master" is the master. On the map they are a separate layer (*Field-valve flow sensors*, off by default).
- **Limits.** Meter accuracy (typically ±1–2% for mag meters, worse for paddle wheels at low flow) sets how small a leak can be seen; the 10 GPM floor is there for that. The demo's readings are simulated; real use needs the controller's flow log or the sensors' own feed.

## Brand

The logo is a water droplet with a fairway running through it: the dots are the sprinkler heads along it, the flag is the hole. Files in `static/brand/` (vector SVGs, so they stay sharp at any size):

| File | Use |
|---|---|
| `mark.svg` | App icon / browser tab icon |
| `lockup.svg` | Logo with the name, on light backgrounds (slides, documents, printouts) |
| `lockup-light.svg` | Logo with the name, on dark backgrounds |
| `icon-180.png`, `icon-512.png` | Phone home-screen icon, and a large PNG for slides |

Colours: deep green `#0c2a1c` (header, text), course green `#1d5a3c`, turf `#8be0a8`, water blue `#1f6fd6`, sky `#6cc4ff`. Tagline: *Irrigation · hole by hole*. The logo appears in the header, sign-in, start page, Methods page and on printed run sheets.

## What is live vs pending

| Area | State |
|---|---|
| Search, persistence (SQLite), engine, scheduler, imports, map editing/add/snap, GeoJSON export/import, overlay GCP alignment, service & calibration, accounts & course teams, irrigation CSV upload | **Working** |
| Basemap | Esri World Imagery (attributed). Google Maps JS needs `GOOGLE_MAPS_API_KEY`; not wired yet. |
| Weather | Scenario = simulated station. Sensors tab pulls **live Open-Meteo** for Ann Arbor (display only). A **cloud weather link** (Davis WeatherLink v2) reads a real station's cloud with no hardware; *Try it with sample data* shows the flow without an account, and those readings are labelled sample and never used. |
| Hole placement | **Real**: OpenStreetMap routing for holes 1–18 plus green, tee, fairway and bunker polygons (`geo/um_osm.json`, ODbL, rebuilt by `tools_osm.py`). Check against the scorecard. |
| Heads, pipes, wiring | **Simulated network fitted to the real OSM turf**: fairway zones are the two halves of each real fairway, head rows sit on its measured quarter-lines (337 of 340 fairway heads inside the mapped fairway), and the mainline (holes 1→18, 8″→6″→4″) runs 10 m outside the real right-hand fairway edge and detours around greens, bunkers and the pond (2 m of 7.5 km still clip a bunker). Laterals and the comm cable are daisy-chained. These are still not the as-built routes. Labelled simulated. Equipment types and station naming come from the drawing legend. A true trace needs the original scans/PDFs (not phone photos), GCP registration, then field GPS. |
| LiDAR / runoff | **Real**: USGS 3DEP 1 m LiDAR DEM (2017) sampled via EPQS. A 40 m grid (`geo/um_dem.json`) plus 1,541 in-zone samples (`geo/um_zone_terrain.json`) give grade, aspect, relief and low spots for all 74 zones; they shorten cycles. Rebuild: `python3 tools_dem.py && python3 tools_terrain.py`. |
| Controller / telemetry | Simulated. Real data needs controller exports (Toro/Rain Bird CSV) and flow/pressure feeds. Leak check (flow balance) works on whatever readings are loaded. Write-back, acoustic leak localisation (MICRA) and failure prediction are future work. |

## Weather station cloud link (no hardware)

Many on-course weather stations already upload to their maker's cloud. **Sensors → Weather station cloud link** lets the superintendent connect that cloud to Fairway; nothing is installed on the course.

- **Davis WeatherLink** (Vantage Pro2, Vantage Vue, WeatherLink Live, EnviroMonitor): on weatherlink.com go to *Account → Generate v2 key*. Paste the API key and API secret, press *Find my stations*, pick the station, *Test reading*, then *Connect*.
- Fairway calls `GET api.weatherlink.com/v2/current/{station}` with the key in the URL and the secret in the `X-Api-Secret` header, every 15 minutes and on *Check now*. The fetch runs on the Fairway server; the secret is stored there and never sent back to the browser (the page shows only the last 4 characters of the key).
- It reads temperature, humidity, wind (10-minute average first), rain today, rain rate, ET today and solar, under whichever field names that station model uses (`weatherlink.py`), and shows which field each value came from. Each day becomes one station record: ET and rain are day-to-date, high temperature and low humidity keep the extreme. A value the station does not send stays unknown (for example ET on stations without a solar sensor), and the water balance then falls back to provider or manual ET.
- Cloud readings count as **observed station data**, which the engine prefers over provider ET and forecast rain.
- *Try it with sample data* runs the same steps on a built-in WeatherLink-shaped reply. Those records are tagged `sample` and the engine ignores them.
- The click-through demo page cannot call WeatherLink (browsers block it), so the link only works in the running app.

## Privacy

`private/` (the supplied U-M drawings and field photos) and `data/` (the database, including accounts) are in `.gitignore`. Field photos are served only to signed-in team members. Do not deploy the drawings publicly. See *Accounts, courses and privacy* above for what the app itself protects.

## Methods

See the in-app **Methods** tab for the water-balance equations, scheduling rules, gallons methods and limits.
