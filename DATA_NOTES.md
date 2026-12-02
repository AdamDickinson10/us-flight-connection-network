# Aviation data and validation

## Current release

The distributed application contains **actual BTS statistics**, not demonstration data. It covers **September 2025 through August 2026**, 365 calendar days. August 2026 was the latest released month on December 2, 2026, verified through the [BTS download page](https://www.transtats.bts.gov/DL_SelectFields.aspx?QO_fu146_anzr=Nv4+Pn44vr45&gnoyr_VQ=GEE) and [BTS release history](https://www.transtats.bts.gov/ReleaseInfo.asp?6o=GEE&qv52ynB=qn6n).

The annual 2025 and 2026 **T-100 Domestic Segment (All Carriers)** extracts were downloaded through that official page with geography **All**, period **All Months**, and **all fields** selected. The combined inputs contain 766,206 records; 461,795 fall within the reporting period; 359,302 satisfy the passenger-service filters. The processor scans the complete inputs before selecting display airports. It selects the 500 highest-ranking **eligible** airports after geographic and coordinate checks; the national rank values are retained and can have gaps. Manual combined/international extracts are rejected when country/data-source fields or non-domestic state codes identify them; callers must still choose the All Carriers table because a US-carriers-only CSV can have the same schema.

| Measure | Result |
| --- | ---: |
| Airports with positive eligible domestic departures, including territories | 716 |
| Airports eligible for display after geographic/IATA/coordinate validation | 689 |
| Displayed airports | 500 |
| Displayed unordered nonstop connections | 4,256 |
| Full-dataset departing segment passengers | 841,719,996 |
| Full-dataset eligible departures performed | 8,344,433 |
| Departing passengers at the 500 displayed airports | 834,088,002 |
| Passengers on displayed connections, both directions | 826,369,872 |
| Operated flights on displayed connections, both directions | 8,058,358 |
| Routes with at least one qualifying carrier record | 4,091 |
| Qualifying route–carrier records | 7,686 |
| Flights represented by qualifying carrier records | 8,030,967 (99.66%) |

All 4,256 route totals reconcile exactly to the BTS carrier-level segment sums before the carrier recurrence filter. The separate `data/route-carriers.json` contains only carrier records meeting the rule below; 165 routes have no qualifying carrier list. Their routes remain in the network. The qualifying carrier rows account for 99.66% of displayed route flights.

These measures have different scopes. Airport totals include departures to domestic airports outside the displayed network; route totals include only connections with both endpoints displayed. Domestic here follows BTS and includes US territories in processing and national rankings, although the map displays the 50 states and DC. A connecting passenger can appear on more than one flight segment; these are **segment passenger boardings**, not unique people or complete journeys.

## Service classification

The [BTS accounting and reporting directive No. 295](https://www.bts.gov/topics/airlines-and-airports/number-295-passengers-transported-all-cargo-aircraft-and-nonscheduled) verifies **F = Scheduled Passenger/Cargo**, **L = Nonscheduled Civilian Passenger/Cargo**, and **N = Nonscheduled Military Passenger/Cargo**. The [official service-class lookup](https://www.transtats.bts.gov/Download_Lookup.asp?Y11x72=Y_fReiVPR_PYNff) is linked by the table's download form.

The processor retains class **F** only, aircraft configurations **1 (passenger), 3 (combi), or 4 (water landing)**, positive available seats, and positive **DEPARTURES_PERFORMED**. It excludes cargo configuration 2 even if a small number of passengers were reported, plus charter/nonscheduled, all-cargo and unoperated records. It does **not** require DEPARTURES_SCHEDULED to be positive: small carriers can report performed passenger service with zero scheduled-departure counts. Zero-passenger flights of otherwise eligible passenger service contribute to actual flight totals; a connection appears only if its aggregate annual passenger count is positive.

Class F identifies reported service class, not a live timetable. BTS may include extra sections, diversions and other occasional operations in this class. BTS also instructs carriers to report nonscheduled passengers carried on a scheduled flight under F; T-100 cannot separate those individuals. To remove very rare records, a displayed route must have at least **12 operated flights in the reporting year**, combined across both directions (about one per month). This rule does **not** guarantee a currently bookable published schedule; BTS filings can also be incomplete or revised. For example, MCN retains recurring connections to IAD, BWI, and FLL, while its lower-frequency recorded destinations are omitted.

“Complete rolling 12 months” means 12 consecutive **released monthly periods**. It cannot guarantee that every airline has filed complete or final data. BTS revises historical months and its [carrier release status](https://transtats.bts.gov/ReleaseInfo.asp?6o=GEE&qv52ynB=qn6n) can show missing filings. The updater refreshes both annual extracts by default to capture revisions.

## Aggregation and identifiers

- Aggregate airports by stable **ORIGIN_AIRPORT_ID / DEST_AIRPORT_ID**, not the potentially reusable three-letter code.
- Sum each directed carrier/entity/aircraft/configuration/service/month record once. A repeated monthly segment key causes a hard failure; overlapping extracts are not silently summed or deduplicated.
- Calculate national ranks over the full eligible domestic dataset before coordinate filtering or the display limit. Ties use BTS ID as a deterministic secondary order.
- Combine directed routes into sorted pairs of BTS airport IDs. A→B plus B→A is one connection whose passengers and flights are the sum of the underlying records. Do not halve these totals or count them twice.
- Estimate a route's airborne time by summing reported `AIR_TIME` and dividing by the operated flights in rows with positive `AIR_TIME`, after combining both directions. If no reported airborne time is available, estimate it from great-circle airport distance using `19.1 + 0.1162 × miles`; this linear model is calibrated with flight-weighted route averages that have reported time. These values are estimates, not scheduled or guaranteed trip durations.
- Rank and report annual departing passengers at each airport independently of route grouping. Self-loops (11,804 passengers and 12,136 flights) remain in full departure statistics but are excluded from connections, because their two endpoints are the same airport.
- `destinations` and `includedDestinations` count neighbors that pass the display rule: positive annual passengers and at least 12 operated flights per year, combined both directions. Airport passenger rankings remain based on all eligible records. Average daily frequency is **both-direction flights / 365**, not round trips and not flights in each direction.

## Carrier identity, recurrence, and frequency

The [BTS T-100 field definitions](https://www.transtats.bts.gov/Fields.asp?gnoyr_VQ=GEE) define `UNIQUE_CARRIER` and `UNIQUE_CARRIER_NAME` for the carrier reporting each segment. The application shows that operating/reporting entity and its code; it does not infer the airline brand on which a customer may have booked. This preserves the distinction between an operator such as SkyWest and a marketing brand such as United Express. Wikipedia and current airport/schedule listings can spot-check whether a marketed route is publicly listed, but they do not replace the historical carrier-level operation counts.

The processor aggregates each eligible BTS monthly segment once by unordered BTS airport IDs, carrier code/name, and direction. The carrier list includes an operator on a displayed route only when it has **at least 12 operated flights across at least 3 distinct months** in the 12-month reporting period. All carrier totals are reconciled to the route flight totals before applying this display filter. A route remains visible even if none of its operators meets the carrier threshold; in that case, the carrier section is omitted.

The list is sorted by operated flights. Its frequency is `(flights in both directions / 2) / reporting-period calendar days`, rounded to one decimal. At one or more flights per day, the label says daily; below one per day, the average is multiplied by seven and shown weekly. These are average frequencies per direction, so a materially uneven schedule in each direction can differ from the average. They describe BTS-reported historical operations, not a current bookable timetable.

The data refresh writes `data/route-carriers.json` and carrier coverage metadata alongside the airport and route files. With the September 2025–August 2026 release, 4,091 of 4,256 routes contain at least one qualifying carrier; their qualifying rows represent 8,030,967 of 8,058,358 route flights (99.66%). The other 165 routes are retained without a carrier list.

## Coordinates and names

Names and coordinates come from the [OurAirports public dataset](https://ourairports.com/data/), downloaded from its maintained [GitHub source](https://github.com/davidmegginson/ourairports-data). Current BTS airport code plus state must match a unique OurAirports IATA or local/FAA code. Closed airports, ambiguous matches, missing three-letter IATA codes and invalid regional coordinate ranges are excluded and listed in `data/validation.json`. Code reuse across countries is prevented by requiring US records. No approximate city coordinates or invented airport statistics are substituted.

One narrow documented crosswalk is necessary: **BTS airport ID 11278 / DCA / state VA → OurAirports KDCA / state DC**. DCA is physically in Virginia, while OurAirports associates it with DC. The [airport authority overview](https://www.flyreagan.com/airport-overview) confirms the airport is situated in Virginia; its [official directions](https://www.flyreagan.com/directions-ronald-reagan-washington-national-airport-dca) identify Arlington. The exception checks the stable BTS ID, DCA code, KDCA identifier, and both specific state values. It does not loosen state validation for other airports.

Of the 716 ranked airports, 27 are excluded before the display cap: 15 outside the 50-state/DC scope, 10 without an unambiguous coordinate match, and 2 without a three-letter IATA code. **RBH (Brooks Lodge, rank 426; 6,642 departing passengers)** is the only unresolved coordinate match that would otherwise fall within the first 500 eligible airports. The other unresolved matches are small airports ranked 654 or below. The remaining 189 eligible airports are outside the top-500 display cap. Exact omissions, counts and reasons are retained in `data/validation.json`.

## Requested airport checks

Every requested airport has valid coordinates, a unique BTS ID, a unique displayed IATA code, and an annual departing-passenger total matching a separately accumulated sum of its source rows. These are internal reconciliation checks against the downloaded source, not an independent audit of the airlines' submissions.

| Airport | BTS ID | National rank | Departing passengers | Departing flights | Full / displayed neighbors | Latitude | Longitude |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ANC | 10299 | 59 | 2,691,435 | 37,723 | 73 / 56 | 61.179004 | -149.992561 |
| ORD | 13930 | 3 | 35,067,182 | 387,282 | 229 / 224 | 41.978600 | -87.904800 |
| HNL | 12173 | 32 | 8,502,647 | 72,905 | 40 / 37 | 21.318387 | -157.925670 |
| LSE | 13076 | 270 | 56,728 | 1,107 | 13 / 13 | 43.879002 | -91.256699 |
| LAX | 12892 | 5 | 24,576,537 | 195,201 | 150 / 150 | 33.942501 | -118.407997 |
| MSP | 13487 | 15 | 15,405,352 | 140,524 | 168 / 166 | 44.880081 | -93.221741 |
| SEA | 14747 | 10 | 21,829,216 | 182,606 | 140 / 139 | 47.447943 | -122.310276 |

The processor asserts 12-month coverage, unique source segment keys, unique displayed IDs/IATA codes, valid coordinates, and conservation of all passenger and flight counts before display filtering. Thirteen isolated synthetic-fixture unit tests verify bidirectional aggregation, multi-carrier sums, pre-limit rankings, zero-passenger flights, invalid coordinates, duplicate inputs, missing months, count validity, leap years, the DCA crosswalk, rejection of non-domestic geography, and unknown aircraft configurations. Those test fixtures are never displayed by the application.

## Updating and offline reprocessing

From the project directory:

```sh
# Detect newest released month and download current annual extracts (including revisions).
python3 process_data.py

# Explicit period, force updated inputs.
python3 process_data.py --end 2026-08 --refresh --limit 500

# Reuse the supplied .cache inputs with no network access.
python3 process_data.py --end 2026-08 --offline --limit 100
python3 process_data.py --end 2026-08 --offline --limit 500

# Run isolated processor tests.
python3 -m unittest discover -s tests -p 'test_process_data.py' -v
```

The script uses Python 3.9+ and the standard library only. If `data/states.json` is absent during an online run, it downloads the pinned US Atlas 3.0.1 state topology; it preserves an existing geographic asset. Aviation refreshes regenerate route carrier attribution from the same BTS inputs, so a rolling-period update can be reviewed as one pull request. Raw annual ZIPs and the complete OurAirports CSV belong in ignored `.cache/`, never in Git or a deployed static site. `data/metadata.json` records SHA-256 hashes of the input files. `--offline` requires an explicit reporting end month and cannot be combined with `--refresh`.

## Official download attempts and manual recovery

The direct annual PREZIP location returned **404** on November 26, 2026. The alternative official rolling bulk archive returned **403** from this environment:

`https://www.bts.gov/sites/bts.dot.gov/files/docs/airline-data/domestic-segments/DB28SEG.DD.WAC.202509.202608.REL01.04NOV2026.zip`

The official **TranStats ASP.NET form succeeded for both 2025 and 2026**, so no manual download was required. The updater implements that form request, including its current hidden fields, and tries PREZIP first. If the form fails in a future run, it also attempts the corresponding official rolling bulk link from the [Data Bank 28DS page](https://www.bts.gov/browse-statistical-products-and-data/bts-publications/data-bank-28ds-t-100-domestic-segment-data). The legacy fixed-width bulk schema is not silently interpreted as the TranStats CSV schema; a downloaded fixed-width file is retained for inspection and a clear error is issued.

If automation stops working:

1. Open **T-100 Domestic Segment (All Carriers)** at the download link above. Do not use Domestic Market, US Carriers Only, International Segment, or the combined Domestic/International Segment table.
2. For the current reporting window, download the **2025** and **2026** extracts separately (or the corresponding two years for a later window). Choose geography **All**, period **All Months**, and **Select all fields**. Retain each downloaded ZIP under a distinct filename. Both ZIPs can contain an identically named internal CSV; that is normal.
3. Required fields are `YEAR`, `MONTH`, `CLASS`, `AIRCRAFT_CONFIG`, `PASSENGERS`, `DEPARTURES_PERFORMED`, `SEATS`, `UNIQUE_CARRIER`, `UNIQUE_CARRIER_ENTITY`, `AIRCRAFT_TYPE`, `ORIGIN_AIRPORT_ID`, `ORIGIN`, `ORIGIN_CITY_NAME`, `ORIGIN_STATE_ABR`, `DEST_AIRPORT_ID`, `DEST`, `DEST_CITY_NAME`, and `DEST_STATE_ABR`. Selecting all fields is strongly recommended to preserve the full source identity.
4. Download `airports.csv` from OurAirports if it is not already cached.
5. Process the downloaded files, supplying the actual latest released end month:

```sh
python3 process_data.py --end 2026-08 --limit 500 \
  --input /path/to/2025.zip /path/to/2026.zip \
  --ourairports /path/to/airports.csv
```

The script rejects missing months, invalid schema/counts and duplicate records, and leaves the previously generated application data untouched when processing fails. It does not replace real statistics with sample data.
