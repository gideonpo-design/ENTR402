# Fairway — irrigation atlas & decision support (class prototype)

Map-first irrigation management for golf course superintendents. Advisory mode only: nothing issues equipment commands.

## Run

```bash
cd "~/Downloads/ENTR402 Irrigation Project/fairway" && python3 server.py --reset
```

Open http://127.0.0.1:8640. Needs only macOS's built-in Python 3.9+, no installs. `--reset` reseeds the demo; the **Reset demo** button does the same in the app.
Network is needed only for the Leaflet library, the Esri aerial tiles and the live Open-Meteo card. Without it the map falls back to a plain schematic.

Tests: `python3 -m unittest tests.test_engine` (14 tests: Hold at 94% even with positive ET, stale probe gives Check, missing irrigation history is not treated as zero, forecast rain vs observed rain, rain credited once, missing rate gives Check, shared-zone gallons, overnight/DST windows, pump and window constraints, tee-time coverage).

## 90-second demo

1. **Search**: type "Michigan" → open **University of Michigan Golf Course** (or click *Open U-M demo*). Note the purple *Demo scenario* badge: simulated summer data, 15 Jul 2026.
2. **Hole 7** (left grid) → Green 7 is **Water**: a fresh probe reads 38% stored vs a 60% trigger. Open it to see stored-water gauge, net vs gross (efficiency applied once), runtime = 60 × gross ÷ in/hr, cycle/soak, gallons by both methods, proposed window.
3. **Hole 9** → Fairway 9 left is **Hold for rain**: below trigger, but 0.40 in forecast at 70% covers the deficit. Forecast rain is never credited to stored water.
4. **Hole 12** → Green 12 is **Check**: probe P-12 is stale (52 h, battery 3%), so the uncertainty band straddles the trigger. Hole 5 → Tee 5 is **Check** because the 13 Jul controller log is missing (unknown, not zero). Fairway 14 right is **Check** because it has no application rate, so no runtime.
5. Click any blue head dot → drawer with model and specs (Toro models from the 1992 as-built legend). Hydraulic trace runs source → pump → backflow → master → meter → mainline → gate valve → lateral → head. The control trace (24 VAC → satellite → comm cable → central, plus 120 V) is separate. Upstream shutoff and last repair are shown. Log service with a photo or GPS.
6. **Override**: Green 7 → *Override* → runtime 30 min, with a reason → recalculates; *History* tab shows before/after and the reason for the change.
7. **Plan**: overnight Gantt 21:00–06:00 with play, mowing and wind blackouts hatched. Pump is derated to 300 GPM (scenario: Pump 1 down). Shows existing Program A vs proposed, projected savings, and gallons by hole (the shared rough zone is split, not double-counted). Approve plan saves it for review only.
8. **Imports → Tee times → Load sample → Import**: a 6:00 PM shotgun pushes play to 23:00. Back on **Plan**, R0304 becomes **Unscheduled — pump capacity**. The sample's duplicate row is skipped and its bad time is rejected by row. In the schedule sample, `SAT-99/3` is rejected as unmapped (it is not guessed).
9. **Alerts**: off-cycle flow 04:15–05:00 (after the drain-down allowance), high flow and low pressure while watering, stale probe.
10. **Map → Drawings**: overlay of the supplied 1992 as-built. Click a feature on the drawing, then the aerial, ×3 or more → affine fit with RMS error and independent check points; *Save alignment*.
11. **Field** (phone width): find `7-3` or `IV-07` → upstream shutoff, last repair, service log; catch-can calibration → new in/hr → recalculates.

## What is live vs pending

| Area | State |
|---|---|
| Search, persistence (SQLite), engine, scheduler, imports, map editing/add/snap, GeoJSON export/import, overlay GCP alignment, service & calibration | **Working** |
| Basemap | Esri World Imagery (attributed). Google Maps JS needs `GOOGLE_MAPS_API_KEY`; not wired yet. |
| Weather | Scenario = simulated station. Sensors tab pulls **live Open-Meteo** for Ann Arbor (display only). |
| Hole placement | **Approximate schematic** inside the real course boundary. Needs an authoritative reference (scorecard/routing) or dragging into place. |
| Heads, pipes, wiring | **Simulated network** labelled as such. Equipment types and station naming come from the drawing legend. Full trace needs original scans/PDFs (not phone photos), GCP registration, then field GPS. |
| LiDAR / runoff | Slope factor implemented; USGS 3DEP DEM sampling not yet fetched (one zone has a labelled simulated DEM value). |
| Controller / telemetry | Simulated. Real data needs controller exports (Toro/Rain Bird CSV) and flow/pressure feeds. Write-back, acoustic leak localisation (MICRA) and failure prediction are future work. |

## Privacy

`private/` (the supplied U-M drawings and field photos) and `data/` are in `.gitignore`. They are served only from 127.0.0.1. Do not deploy them publicly.

## Methods

See the in-app **Methods** tab for the water-balance equations, scheduling rules, gallons methods and limits.
