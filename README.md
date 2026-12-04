# Fairway — irrigation atlas & decision support (class prototype)

Map-first irrigation management for golf course superintendents. Advisory mode only: nothing issues equipment commands.

## Run

```bash
git clone https://github.com/gideonpo-design/ENTR402.git && cd ENTR402
python3 server.py --reset
```
On the Mac copy: `cd ~/Downloads/"ENTR402 Irrigation Project"/fairway && git pull && python3 server.py --reset`.

Open http://127.0.0.1:8640. Needs only macOS's built-in Python 3.9+, no installs. `--reset` reseeds the demo; the **Reset demo** button does the same in the app.
Network is needed only for the Leaflet library, the Esri aerial tiles and the live Open-Meteo card. Without it the map falls back to a plain schematic. Settings: see `.env.example` (export the variables; none are required).

The supplied U-M drawings are **not in the repo**. Copy them into `private/` (`um-irrigation-asbuilt-1992.jpg`, `um-irrigation-clute-1995.jpg`) to use the Drawings overlay.

Tests: `python3 -m unittest tests.test_engine` (23 tests: Hold at 94% even with positive ET, stale probe gives Check, missing irrigation history is not treated as zero, forecast rain vs observed rain, rain credited once, missing rate gives Check, shared-zone gallons, overnight/DST windows, pump and window constraints, tee-time coverage, slope/low-spot runoff, 10-min minimum cycle, VIH gallons, 18 OSM holes, every head traces to the flow meter, pressure-flow correction).

## 90-second demo

1. **Search**: type "Michigan" → open **University of Michigan Golf Course** (or click *Open U-M demo*). Note the purple *Demo scenario* badge: simulated summer data, 15 Jul 2026.
2. **Hole 7** (left grid) → the map flies to the real hole 7 → Green 7 is **Water**: a fresh probe reads 38% stored vs a 60% trigger. Open it to see the stored-water chart (trigger/refill lines, tonight's projected refill, hover for each day), the daily water budget bars, net vs gross (efficiency applied once), runtime = 60 × gross ÷ in/hr, cycle/soak, gallons by both methods, proposed window.
3. **Hole 9** → Fairway 9 left is **Hold for rain**: below trigger, but 0.40 in forecast at 70% covers the deficit. Forecast rain is never credited to stored water.
   Fairway 9 left is on a real 9.4% slope (USGS 3DEP), so its cycles are halved.
4. **Hole 12** → Green 12 is **Check**: probe P-12 is stale (52 h, battery 3%), so the uncertainty band straddles the trigger. Hole 5 → Tee 5 is **Check** because the 13 Jul controller log is missing (unknown, not zero). Fairway 14 right is **Check** because it has no application rate, so no runtime.
5. Heads stay hidden on the course view. Click a **hole** (e.g. 14) to see every lateral and head on it, coloured by its zone's call; click a **zone** to see only its heads. Heads pop in with their spray arc, station ID and throw-radius circle, plus its lateral; other zones fade. Hover a row in the zone's head table to find that head, or click any head → drawer with model and specs (Toro models from the 1992 as-built legend). Hydraulic trace runs source → pump → backflow → master → meter → mainline → gate valve → lateral → head. The control trace (24 VAC → satellite → comm cable → central, plus 120 V) is separate. Upstream shutoff and last repair are shown. Log service with a photo or GPS.
6. **Override**: Green 7 → *Override* → runtime 30 min, with a reason → recalculates; *History* tab shows before/after and the reason for the change.
7. **Plan**: pump-load chart against the 300 GPM limit, then the overnight Gantt 21:00–06:00 with play, mowing and wind blackouts hatched. Pump is derated to 300 GPM (scenario: Pump 1 down). Shows existing Program A vs proposed, projected savings, and gallons by hole (the shared rough zone is split, not double-counted). Approve plan saves it for review only.
8. **Imports → Tee times → Load sample → Import**: a 6:00 PM shotgun pushes play to 23:00. Back on **Plan**, R0304 becomes **Unscheduled — pump capacity** (it fits before the import). The sample's duplicate row is skipped and its bad time is rejected by row. In the schedule sample, `SAT-99/3` is rejected as unmapped (it is not guessed).
9. **Hydraulics**: set the pressure at the heads (course default or per zone) and runtimes, gallons and pump load recalculate (flow ∝ √pressure). For example, Green 7 at 55 psi instead of its rated 70 psi gives a 25.7 min run instead of 22.8, with a low-pressure warning. Add flow meters or pressure sensors (pump station or the mainline at any hole), set their alert limits, and log manual readings; a reading past a limit raises an alert.
10. **Alerts**: flow and pressure charts with the alert windows shaded; off-cycle flow 04:15–05:00 (after the drain-down allowance), high flow and low pressure while watering, stale probe.
11. **Map → Drawings**: overlay of the supplied 1992 as-built. Click a feature on the drawing, then the aerial, ×3 or more → affine fit with RMS error and independent check points; *Save alignment*.
12. **Field** (phone width): find `7-3` or `IV-07` → upstream shutoff, last repair, service log; catch-can calibration → new in/hr → recalculates.
13. **Work orders (superintendent → technician)**: on the map press **⚠ Report problem** and tap the exact spot, or tap a head, valve or pipe (or use *Report a problem* in any item's drawer, or *Create work order* on an alert). Drag the pin if needed, choose the item, write a note, set priority and assign it. Three open orders are seeded from the scenario (WO-101 high flow at head 10-29, WO-102 off-cycle leak on ML-12, WO-103 head 7-3 arc).
14. **Technician on a phone**: open `/?role=tech` (or press the role button in the header). The phone shows the work-order queue; tap one for the pin on the aerial, the superintendent's note, the item's model/nozzle/arc/station, the gate valve to shut off first, and walking directions in Google or Apple Maps. *Start work → Fixed* (with what was done, a photo and optional GPS) writes into the item's service record and turns it back to ok; the superintendent then closes it.

## Technicians' phones

There are no logins yet: the role button only changes the screens shown, so this is not access control. For phones on the same Wi-Fi as the computer running Fairway:

```
FAIRWAY_HOST=0.0.0.0 python3 server.py
```

Then open `http://<computer's IP>:8640/?role=tech` on the phone (find the IP in System Settings → Wi-Fi → Details). A link to one job: `/?role=tech&wo=WO-101`. The *Directions* buttons work over plain http. The live "you are here" dot uses the phone's GPS, which browsers only allow over https, so for that the app needs to be hosted with a certificate. Before real use, add sign-in and per-technician accounts.

## What is live vs pending

| Area | State |
|---|---|
| Search, persistence (SQLite), engine, scheduler, imports, map editing/add/snap, GeoJSON export/import, overlay GCP alignment, service & calibration | **Working** |
| Basemap | Esri World Imagery (attributed). Google Maps JS needs `GOOGLE_MAPS_API_KEY`; not wired yet. |
| Weather | Scenario = simulated station. Sensors tab pulls **live Open-Meteo** for Ann Arbor (display only). |
| Hole placement | **Real**: OpenStreetMap routing for holes 1–18 plus green, tee, fairway and bunker polygons (`geo/um_osm.json`, ODbL, rebuilt by `tools_osm.py`). Check against the scorecard. |
| Heads, pipes, wiring | **Simulated network fitted to the real OSM turf**: fairway zones are the two halves of each real fairway, head rows sit on its measured quarter-lines (337 of 340 fairway heads inside the mapped fairway), and the mainline (holes 1→18, 8″→6″→4″) runs 10 m outside the real right-hand fairway edge and detours around greens, bunkers and the pond (2 m of 7.5 km still clip a bunker). Laterals and the comm cable are daisy-chained. These are still not the as-built routes. Labelled simulated. Equipment types and station naming come from the drawing legend. A true trace needs the original scans/PDFs (not phone photos), GCP registration, then field GPS. |
| LiDAR / runoff | **Real**: USGS 3DEP 1 m LiDAR DEM (2017) sampled via EPQS. A 40 m grid (`geo/um_dem.json`) plus 1,541 in-zone samples (`geo/um_zone_terrain.json`) give grade, aspect, relief and low spots for all 74 zones; they shorten cycles. Rebuild: `python3 tools_dem.py && python3 tools_terrain.py`. |
| Controller / telemetry | Simulated. Real data needs controller exports (Toro/Rain Bird CSV) and flow/pressure feeds. Write-back, acoustic leak localisation (MICRA) and failure prediction are future work. |

## Privacy

`private/` (the supplied U-M drawings and field photos) and `data/` are in `.gitignore`. They are served only from 127.0.0.1. Do not deploy them publicly.

## Methods

See the in-app **Methods** tab for the water-balance equations, scheduling rules, gallons methods and limits.
