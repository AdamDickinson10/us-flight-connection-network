# US Flight Connection Network

A lightweight D3/SVG atlas of domestic scheduled passenger connections. No build step, backend application, database or npm install is required. All browser dependencies are included locally. The original project code is released under the BSD Zero Clause License (0BSD); see [LICENSE](LICENSE).

## Open the flight map

<a href="https://adamdickinson10.github.io/us-flight-connection-network/" target="_blank" rel="noopener noreferrer">Open the US Flight Connection Map in the web browser</a>

The included release covers **September 2025–August 2026**, the latest released complete 12-month window verified in BTS release information on December 2, 2026. It displays **500 airports and 4,256 recurring connections**. These are actual BTS statistics, not sample data.

<p align="center"><img src="screenshot.jpg" alt="US Flight Connection Network web application showing Chicago O’Hare and its domestic connections" width="100%"></p>

## Run locally

Open `US-Flight-Network.code-workspace` in VS Code. In its terminal:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Visit http://127.0.0.1:8000 . A static file server is needed for JSON loading; double-clicking index.html will not work. Stop the server with Ctrl+C. VS Code also includes a **Preview flight atlas** task.

Select an airport, search by city/name/IATA, or tab to a marker and press Enter. Connected markers remain clickable. Click empty map space or press Escape to clear. Scroll/pinch or use +/− to zoom; drag to pan; the fit button restores the initial view. `/` focuses search. Search covers the displayed airports.

## Update data

Python 3.9+ and its standard library suffice; requirements.txt has no external dependencies.

```sh
python3 process_data.py --limit 500
```

This discovers the latest released month, downloads both relevant annual official BTS extracts and OurAirports, and replaces the compact JSON files after validation. It refreshes annual extracts to capture revisions. Raw files stay in ignored `.cache/`. No JavaScript changes are needed. An unsuccessful download leaves existing processed data in place. See DATA_NOTES.md for exact manual-download fields and alternate official download methods.

To change the display limit using the included cache:

```sh
python3 process_data.py --offline --end 2026-08 --limit 100
python3 process_data.py --offline --end 2026-08 --limit 500
```

Use the current period's end month after future updates. The application was initially tested at 100 airports, then expanded to 500.

## Definitions and limitations

BTS T-100 Domestic Segment (All Carriers) supplies traffic; OurAirports supplies names, IATA codes and coordinates. Class F identifies scheduled passenger/cargo service; cargo configurations and unoperated records are excluded. Airport and route totals aggregate all operators and aircraft types. Stable BTS airport IDs identify endpoints; unordered routes sum each directed record once. Actual flights use departures performed, not scheduled departures. Route-wide daily frequency counts both directions and divides by the actual reporting-window days. A selected route also lists recurring BTS operators and their average flights per day across both directions.

Rankings and the header's national passenger total use the full domestic dataset, including territories, before display limits. Airport passengers include domestic destinations outside this map. The map displays the 500 highest-ranked eligible airports within the 50 states and DC, with unique validated coordinates and IATA codes. Missing/ambiguous joins are explicitly listed in data/validation.json. RBH, rank 426, lacks a matching OurAirports record and is excluded. DCA has an explicitly verified Virginia/DC crosswalk. No missing values are invented.

Carrier rows show a familiar ticketing airline brand when the operator has a clear match; otherwise they use a shortened BTS reporting name. The flight counts remain historical BTS operated departures, combined across both directions. An operator is listed only after at least 12 performed flights across at least three distinct months in the reporting year. When the combined daily average is below one flight, the row shows the combined weekly average. Routes without an operator meeting that threshold have no carrier list.

**Recorded connections are not a current flight schedule.** Displayed routes must have at least 12 operated flights during the reporting year, combined across both directions (about one flight per month). This removes very rare records but cannot guarantee that every displayed connection remains in the current published schedule. Passenger counts represent segment boardings, not unique travelers. Monthly presence does not certify every carrier's filing completeness; BTS may revise released statistics.

US Atlas's already simplified, unprojected states-10m TopoJSON preserves shared boundaries. Three equirectangular projections share one SVG; Alaska and Hawaii are separately scaled/repositioned with identical airport transformations. Longitude-only Alaska rotation accommodates the Aleutians. Spherical resampling is disabled to keep latitude segments straight. Curves are schematic connections, not geographic flight tracks. Marker area and route width are proportional above minimum visible sizes.

## Validate

```sh
python3 -m unittest discover -s tests -v
node tests/geometry.cjs
```

The pipeline checks 12-month coverage, duplicates, coordinate validity, conservation of passengers/flights, and source-row totals for ANC, ORD, HNL, LSE, LAX, MSP and SEA. The geometry test checks all state paths, airport projections, straight parallels/meridians, and exact route endpoints. Browser QA covered real-data selection, connected-airport navigation, search, zoom and clearing at 100 and 500 airports. See DATA_NOTES.md and data/validation.json for audit detail.

## GitHub Pages

The public site is deployed from the `main` branch root at [adamdickinson10.github.io/us-flight-connection-network](https://adamdickinson10.github.io/us-flight-connection-network/). `.gitignore` excludes raw downloads, caches, environments and exports. All paths are relative, so the project works from a GitHub Pages subpath. `.nojekyll` is supplied. No build command, secrets or server hosting are required.

## Image export

Choose a view and use **Export** to download a JPEG, PNG or WebP image of the current map view, including its zoom and pan. Exports are 2400 pixels wide with height fitted to the map and show the contiguous 48 states. Alaska and Hawaii are included when the displayed connections serve them. PNG and WebP keep the dark map background transparent; JPEG uses the application's dark background. The export includes a centered title, reporting period, map, airports, selected connections and labels.

## Files and licenses

`map.js` implements interactions; `projections.js` contains reusable map geometry; `process_data.py` updates data; `data/` contains compact outputs. D3 and TopoJSON are vendored with ISC licenses in `vendor/`; US Atlas's license is included there as well. OurAirports provides public-domain data; federal BTS and Census data are public information. Original application code is available under the BSD Zero Clause License (0BSD) in LICENSE. The licenses for bundled third-party software remain separate and are preserved in `vendor/`; this project license does not replace them.
