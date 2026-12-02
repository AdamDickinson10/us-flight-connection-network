#!/usr/bin/env python3
"""Refresh the latest 12 released months of BTS T-100 domestic segments.

Only the Python standard library is required. Never produces synthetic statistics.
See DATA_NOTES.md for definitions, download recovery and validation limitations.
"""
from __future__ import annotations
import argparse
import calendar
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from decimal import Decimal
import csv
import hashlib
import html
from html.parser import HTMLParser
import http.cookiejar
import io
import json
import math
from pathlib import Path
import re
import sys
import urllib.parse
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent
FORM_URL = 'https://www.transtats.bts.gov/DL_SelectFields.aspx?QO_fu146_anzr=Nv4+Pn44vr45&gnoyr_VQ=GEE'
RELEASE_URL = 'https://www.transtats.bts.gov/releaseinfo.asp'
BULK_URL = 'https://www.bts.gov/browse-statistical-products-and-data/bts-publications/data-bank-28ds-t-100-domestic-segment-data'
OA_URL = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv'
SERVICE_URL = 'https://www.bts.gov/topics/airlines-and-airports/number-295-passengers-transported-all-cargo-aircraft-and-nonscheduled'
STATES = set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split())
DOMESTIC_REGIONS = STATES | {'AS', 'GU', 'MP', 'PR', 'VI', 'TT', 'UM'}
MIN_ROUTE_FLIGHTS_PER_YEAR = 12  # Combined both directions; roughly one operation per month.
MIN_CARRIER_FLIGHTS_PER_YEAR = 12
MIN_CARRIER_ACTIVE_MONTHS = 3
AIR_TIME_DISTANCE_INTERCEPT_MINUTES = 19.1
AIR_TIME_DISTANCE_SLOPE_MINUTES_PER_MILE = 0.1162
REQUIRED = set('YEAR MONTH CLASS AIRCRAFT_CONFIG PASSENGERS DEPARTURES_PERFORMED AIR_TIME SEATS ORIGIN_AIRPORT_ID ORIGIN ORIGIN_CITY_NAME ORIGIN_STATE_ABR DEST_AIRPORT_ID DEST DEST_CITY_NAME DEST_STATE_ABR UNIQUE_CARRIER UNIQUE_CARRIER_ENTITY AIRCRAFT_TYPE'.split())
CHECK_AIRPORTS = ('ANC', 'ORD', 'HNL', 'LSE', 'LAX', 'MSP', 'SEA')


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + '.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    temp.replace(path)


def integer(value):
    n = Decimal(str(value or '0'))
    if not n.is_finite() or n != n.to_integral_value() or n < 0:
        raise ValueError('Expected a nonnegative integral count, got ' + repr(value))
    return int(n)


def estimate_air_time_from_distance(origin, destination):
    """Estimate airborne minutes from great-circle distance when BTS time is absent."""
    lat1, lat2 = math.radians(origin['latitude']), math.radians(destination['latitude'])
    dlat = lat2 - lat1
    dlon = math.radians(destination['longitude'] - origin['longitude'])
    arc = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    miles = 3958.7613 * 2 * math.asin(math.sqrt(min(1, arc)))
    return round(AIR_TIME_DISTANCE_INTERCEPT_MINUTES + AIR_TIME_DISTANCE_SLOPE_MINUTES_PER_MILE * miles, 1)


def month_number(year, month):
    return int(year) * 12 + int(month) - 1


def month_string(number):
    return f'{number // 12:04d}-{number % 12 + 1:02d}'


def period_metadata(end):
    y, m = map(int, end.split('-'))
    if m not in range(1, 13):
        raise ValueError('Month must be between 01 and 12')
    last = month_number(y, m)
    first = last - 11
    sy, sm = first // 12, first % 12 + 1
    start_date = date(sy, sm, 1)
    next_date = date((last + 1) // 12, (last + 1) % 12 + 1, 1)
    return {'start': month_string(first), 'end': end,
            'label': f'{calendar.month_abbr[sm]} {sy} – {calendar.month_abbr[m]} {y}',
            'days': (next_date - start_date).days}


class DownloadForm(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hidden, self.fields = {}, {}
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'input' and a.get('name'):
            if a.get('type') == 'hidden':
                self.hidden[a['name']] = a.get('value', '')
            if a.get('type') == 'checkbox' and a['name'].isupper():
                self.fields[a['name']] = 'on'


class Downloader:
    def __init__(self, cache):
        self.cache = Path(cache)
        self.cache.mkdir(parents=True, exist_ok=True)
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.opener.addheaders = [('User-Agent', 'US-Flight-Network/1.0 (public aviation data research)')]
        self.attempts = []
    def get(self, url, data=None, timeout=180):
        try:
            with self.opener.open(url, data=data, timeout=timeout) as response:
                body = response.read()
                self.attempts.append({'url': url, 'status': response.status, 'bytes': len(body)})
                return body
        except Exception as exc:
            self.attempts.append({'url': url, 'error': str(exc)})
            raise
    def latest(self):
        page = self.get(FORM_URL).decode('utf-8', errors='replace')
        text = html.unescape(re.sub('<[^>]+>', ' ', page))
        match = re.search(r'Latest Available Data:\s*([A-Za-z]+)\s+(20\d\d)', text)
        if not match:
            raise RuntimeError('Cannot determine latest released BTS month; use --end YYYY-MM after checking BTS releases.')
        month = list(calendar.month_name).index(match[1])
        return f'{match[2]}-{month:02d}'
    def annual(self, year, refresh=False):
        path = self.cache / f'bts-{year}.zip'
        if path.exists() and not refresh and zipfile.is_zipfile(path):
            return path
        # First try the conventional official pre-zipped annual location.
        try:
            body = self.get(f'https://www.transtats.bts.gov/PREZIP/T_T100D_SEGMENT_ALL_CARRIER_{year}.zip')
            if zipfile.is_zipfile(io.BytesIO(body)):
                path.write_bytes(body)
                return path
        except Exception:
            pass
        # Current T-100 downloads are dynamically generated by the official form.
        parser = DownloadForm()
        parser.feed(self.get(FORM_URL).decode('utf-8', errors='replace'))
        if not REQUIRED <= set(parser.fields):
            raise RuntimeError('BTS form changed or returned an error page; required fields unavailable.')
        values = {**parser.hidden, **parser.fields, 'cboGeography': 'All', 'cboYear': str(year),
                  'cboPeriod': 'All', 'chkAllVars': 'on', 'btnDownload': 'Download'}
        body = self.get(FORM_URL, urllib.parse.urlencode(values).encode(), timeout=300)
        if not zipfile.is_zipfile(io.BytesIO(body)):
            # Some versions of TranStats return a link instead of the file itself.
            page = body.decode('utf-8', errors='replace')
            candidates = re.findall(r'''(?:href|src)=["']([^"']+\.zip[^"']*)''', page, re.I)
            for candidate in candidates:
                url = urllib.parse.urljoin(FORM_URL, html.unescape(candidate))
                if urllib.parse.urlparse(url).hostname not in ('www.transtats.bts.gov', 'transtats.bts.gov'):
                    continue
                body = self.get(url, timeout=300)
                if zipfile.is_zipfile(io.BytesIO(body)):
                    break
        if not zipfile.is_zipfile(io.BytesIO(body)):
            (self.cache / f'bts-{year}-error.html').write_bytes(body)
            raise RuntimeError(f'BTS {year} form did not return a ZIP. See .cache/bts-{year}-error.html.')
        path.write_bytes(body)
        return path
    def probe_bulk_fallback(self, end):
        """Try the official rolling bulk release and retain it for manual inspection.

        This fixed-width format has different identifiers from TranStats CSV. Do not
        silently reinterpret its fields or substitute a US-carriers-only series.
        """
        page = self.get(BULK_URL).decode('utf-8', errors='replace')
        matches = re.findall(r'''href=["']([^"']*DB28SEG[^"']*\.zip)["']''', page, re.I)
        token = end.replace('-', '')
        for item in matches:
            if f'.{token}.' in item:
                url = urllib.parse.urljoin(BULK_URL, html.unescape(item))
                content = self.get(url, timeout=300)
                if zipfile.is_zipfile(io.BytesIO(content)):
                    path = self.cache / Path(urllib.parse.urlparse(url).path).name
                    path.write_bytes(content)
                    return path
        raise RuntimeError('No downloadable official rolling bulk archive found for ' + end)
    def ourairports(self, refresh=False):
        path = self.cache / 'ourairports.csv'
        if not path.exists() or refresh:
            body = self.get(OA_URL, timeout=300)
            if b'latitude_deg' not in body[:1000] or b'iata_code' not in body[:1000]:
                raise RuntimeError('OurAirports response is not the expected CSV')
            path.write_bytes(body)
        return path


def csv_sources(paths):
    """Yield named text streams; reject duplicate files rather than double counts."""
    hashes = set()
    for path in paths:
        path = Path(path)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest in hashes:
            raise ValueError('Duplicate input file: ' + str(path))
        hashes.add(digest)
        if zipfile.is_zipfile(path):
            with zipfile.ZipFile(path) as archive:
                members = [n for n in archive.namelist() if n.lower().endswith('.csv') and not n.startswith('__MACOSX')]
                if not members:
                    raise ValueError('No CSV in ' + str(path) + '; fixed-width bulk files need the documented schema conversion.')
                for member in members:
                    with archive.open(member) as file:
                        yield str(path) + ':' + member, io.TextIOWrapper(file, encoding='utf-8-sig')
        else:
            with path.open(encoding='utf-8-sig', newline='') as file:
                yield str(path), file


def coordinates(ourairports):
    by_iata, by_local = defaultdict(list), defaultdict(list)
    with Path(ourairports).open(encoding='utf-8-sig', newline='') as file:
        for row in csv.DictReader(file):
            if row['iso_country'] != 'US' or row['type'] == 'closed':
                continue
            if row.get('iata_code'):
                by_iata[row['iata_code'].upper()].append(row)
            if row.get('local_code'):
                by_local[row['local_code'].upper()].append(row)
    return by_iata, by_local


def match_airport(info, lookup, bts_id=None):
    by_iata, by_local = lookup
    state = info['state']
    code = info['code']
    matches = [r for r in by_iata.get(code, []) if r['iso_region'] == 'US-' + state]
    method = 'BTS code = OurAirports IATA, validated state'
    # DCA is physically in Virginia but OurAirports/FAA associates it with DC.
    # Restrict this documented crosswalk to the stable BTS ID and ICAO identifier.
    if not matches and bts_id == '11278' and code == 'DCA' and state == 'VA':
        matches = [r for r in by_iata.get('DCA', []) if r['ident'] == 'KDCA' and r['iso_region'] == 'US-DC']
        method = 'Verified DCA crosswalk: BTS 11278 / OurAirports KDCA; physical Virginia, associated DC'
    if not matches:
        matches = [r for r in by_local.get(code, []) if r['iso_region'] == 'US-' + state]
        method = 'BTS code = OurAirports local/FAA code, validated state'
    if len(matches) != 1:
        return None, 'ambiguous coordinate join' if matches else 'no coordinate match'
    row = matches[0]
    iata = row.get('iata_code', '').upper()
    if not re.fullmatch('[A-Z]{3}', iata):
        return None, 'no three-letter IATA code'
    lat, lon = float(row['latitude_deg']), float(row['longitude_deg'])
    if not math.isfinite(lat) or not math.isfinite(lon) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
        return None, 'invalid coordinates'
    if state == 'AK':
        valid = 50 <= lat <= 73 and (lon <= -129 or lon >= 170)
    elif state == 'HI':
        valid = 18 <= lat <= 30 and -179 <= lon <= -154
    else:
        valid = 24 <= lat <= 50 and -125 <= lon <= -66
    if not valid:
        return None, 'coordinates outside regional bounds'
    return {'iata': iata, 'name': row['name'], 'latitude': round(lat, 6), 'longitude': round(lon, 6),
            'ourairportsId': row['id'], 'icao': row.get('icao_code') or row.get('ident'), 'coordinateJoin': method}, None


def process(paths, ourairports, end, limit=500, include_carrier_routes=False):
    period = period_metadata(end)
    last = month_number(*map(int, end.split('-')))
    wanted = set(range(last - 11, last + 1))
    departing = Counter()
    airports_info = {}
    directed = defaultdict(lambda: [0, 0, Decimal('0'), 0])
    carrier_segments = defaultdict(lambda: [0, 0, set()]) if include_carrier_routes else None
    seen = set()
    months = Counter()
    stats = Counter()
    raw_check = {code: {'departingPassengers': 0, 'departingFlights': 0, 'rows': 0} for code in CHECK_AIRPORTS}
    for name, file in csv_sources(paths):
        reader = csv.DictReader(file)
        reader.fieldnames = [f.strip().upper() for f in reader.fieldnames]
        missing = REQUIRED - set(reader.fieldnames)
        if missing:
            raise ValueError(f'{name}: missing required columns: {", ".join(sorted(missing))}')
        for row in reader:
            stats['inputRows'] += 1
            month = month_number(row['YEAR'], row['MONTH'])
            if month not in wanted:
                continue
            if row.get('DATA_SOURCE', 'D').strip().upper() != 'D':
                raise ValueError('International/combined segment input detected; use T-100 Domestic Segment (All Carriers)')
            for prefix in ('ORIGIN', 'DEST'):
                country = row.get(prefix + '_COUNTRY', 'US').strip().upper()
                if country != 'US' or row[prefix + '_STATE_ABR'].strip() not in DOMESTIC_REGIONS:
                    raise ValueError('Non-domestic airport geography in input; use the Domestic Segment table')
            months[month] += 1
            stats['periodRows'] += 1
            if row['CLASS'].strip() != 'F':
                stats['excludedNonScheduledPassengerRows'] += 1
                continue
            config = integer(row['AIRCRAFT_CONFIG'])
            if config not in (1, 2, 3, 4):
                raise ValueError('Unknown aircraft configuration: ' + row['AIRCRAFT_CONFIG'])
            if config == 2 or integer(row['SEATS']) == 0:
                stats['excludedCargoConfigurationOrNoSeatsRows'] += 1
                continue
            passengers, flights = integer(row['PASSENGERS']), integer(row['DEPARTURES_PERFORMED'])
            try:
                air_time = Decimal(row.get('AIR_TIME') or '0')
            except Exception as error:
                raise ValueError('Invalid AIR_TIME value in ' + name) from error
            if not air_time.is_finite() or air_time < 0:
                raise ValueError('Invalid AIR_TIME value in ' + name)
            if flights == 0:
                if passengers:
                    raise ValueError('Positive passengers with zero operated flights in ' + name)
                stats['excludedUnoperatedRows'] += 1
                continue
            key = tuple(row.get(k, '').strip() for k in ('YEAR','MONTH','UNIQUE_CARRIER','UNIQUE_CARRIER_ENTITY','ORIGIN_AIRPORT_ID','DEST_AIRPORT_ID','AIRCRAFT_TYPE','AIRCRAFT_CONFIG','CLASS'))
            if key in seen:
                raise ValueError('Duplicate monthly segment key (overlapping extracts or unmodeled dimension): ' + repr(key))
            seen.add(key)
            origin, dest = str(integer(row['ORIGIN_AIRPORT_ID'])), str(integer(row['DEST_AIRPORT_ID']))
            if carrier_segments is not None and origin != dest:
                carrier_source, carrier_target = sorted((origin, dest))
                carrier_code = row['UNIQUE_CARRIER'].strip()
                carrier_name = row['UNIQUE_CARRIER_NAME'].strip()
                if carrier_code and carrier_name:
                    carrier_segment = carrier_segments[(carrier_source, carrier_target, carrier_code, carrier_name)]
                    carrier_segment[0 if origin == carrier_source else 1] += flights
                    carrier_segment[2].add(month)
            stats['eligibleRows'] += 1
            stats['eligiblePassengers'] += passengers
            stats['eligibleFlights'] += flights
            departing[origin] += passengers
            for prefix, id_ in (('ORIGIN', origin), ('DEST', dest)):
                if id_ not in airports_info or month >= airports_info[id_]['month']:
                    airports_info[id_] = {'code': row[prefix].strip(), 'city': row[prefix + '_CITY_NAME'].strip().rsplit(', ', 1)[0], 'state': row[prefix + '_STATE_ABR'].strip(), 'month': month}
            directed[origin, dest][0] += passengers
            directed[origin, dest][1] += flights
            if air_time > 0:
                directed[origin, dest][2] += air_time
                directed[origin, dest][3] += flights
            if row['ORIGIN'] in raw_check:
                check = raw_check[row['ORIGIN']]
                check['departingPassengers'] += passengers
                check['departingFlights'] += flights
                check['rows'] += 1
    if set(months) != wanted:
        missing = ', '.join(month_string(m) for m in sorted(wanted - set(months)))
        raise ValueError('Incomplete rolling 12-month period; missing months: ' + missing)
    if not stats['eligibleRows']:
        raise ValueError('No scheduled passenger records in requested period')
    # Every directed input record is counted once. Do not halve or duplicate totals.
    combined = defaultdict(lambda: [0, 0, Decimal('0'), 0])
    all_neighbors = defaultdict(set)
    for (origin, dest), (passengers, flights, air_time, air_time_flights) in directed.items():
        if origin == dest:
            stats['selfLoopPassengers'] += passengers
            stats['selfLoopFlights'] += flights
            continue
        key = tuple(sorted((origin, dest)))
        combined[key][0] += passengers
        combined[key][1] += flights
        combined[key][2] += air_time
        combined[key][3] += air_time_flights
    for (origin, dest), (passengers, flights, air_time, air_time_flights) in combined.items():
        if passengers > 0 and flights >= MIN_ROUTE_FLIGHTS_PER_YEAR:
            all_neighbors[origin].add(dest)
            all_neighbors[dest].add(origin)
    ranked = sorted((id_ for id_, p in departing.items() if p > 0), key=lambda id_: (-departing[id_], id_))
    ranks = {id_: i + 1 for i, id_ in enumerate(ranked)}
    lookup = coordinates(ourairports)
    eligible_airports, omissions = [], []
    for id_ in ranked:
        info = airports_info[id_]
        if info['state'] not in STATES:
            omissions.append({'id': id_, 'code': info['code'], 'rank': ranks[id_], 'passengers': departing[id_], 'reason': 'outside 50 states + DC display scope'})
            continue
        point, error = match_airport(info, lookup, id_)
        if error:
            omissions.append({'id': id_, 'code': info['code'], 'rank': ranks[id_], 'passengers': departing[id_], 'reason': error})
            continue
        eligible_airports.append({'id': id_, **point, 'city': info['city'], 'state': info['state'], 'passengers': departing[id_], 'rank': ranks[id_], 'destinations': len(all_neighbors[id_])})
    airports = eligible_airports[:limit]
    selected = {a['id'] for a in airports}
    airport_by_id = {a['id']: a for a in airports}
    routes = [{'source': a, 'target': b, 'passengers': p, 'flights': f,
               'estimatedAirTimeMinutes': round(float(air_time / air_time_flights), 1) if air_time_flights else estimate_air_time_from_distance(airport_by_id[a], airport_by_id[b])}
              for (a,b),(p,f,air_time,air_time_flights) in combined.items()
              if a in selected and b in selected and p > 0 and f >= MIN_ROUTE_FLIGHTS_PER_YEAR]
    routes.sort(key=lambda r: (-r['passengers'], r['source'], r['target']))
    shown_neighbors = defaultdict(set)
    for r in routes:
        shown_neighbors[r['source']].add(r['target'])
        shown_neighbors[r['target']].add(r['source'])
    for airport in airports:
        airport['includedDestinations'] = len(shown_neighbors[airport['id']])
    assert len({a['id'] for a in airports}) == len(airports)
    assert len({a['iata'] for a in airports}) == len(airports), 'Repeated IATA code across BTS IDs requires manual resolution'
    assert sum(departing.values()) == stats['eligiblePassengers']
    assert sum(v[0] for v in combined.values()) + stats['selfLoopPassengers'] == stats['eligiblePassengers']
    assert sum(v[1] for v in combined.values()) + stats['selfLoopFlights'] == stats['eligibleFlights']
    by_code = {a['iata']: a for a in eligible_airports}
    checks = {}
    for code in CHECK_AIRPORTS:
        airport = by_code.get(code)
        checks[code] = {'sourceRows': raw_check[code], 'airport': airport, 'included': bool(airport and airport['id'] in selected), 'passengersMatchSource': bool(airport and airport['passengers'] == raw_check[code]['departingPassengers'])}
    metadata = {'status': 'ready', 'period': period, 'generatedAt': datetime.now(timezone.utc).isoformat(),
                'airportLimit': limit, 'airportCount': len(airports), 'routeCount': len(routes),
                'totalPassengers': sum(a['passengers'] for a in airports), 'nationalPassengers': stats['eligiblePassengers'],
                'nationalAirportCount': len(ranked), 'eligibleAirportCount': len(eligible_airports),
                'includedRoutePassengers': sum(r['passengers'] for r in routes),
                'includedRouteFlights': sum(r['flights'] for r in routes),
                'omittedAirportCount': len(omissions), 'sources': [
                    {'name': 'BTS T-100 Domestic Segment (All Carriers)', 'url': FORM_URL},
                    {'name': 'OurAirports', 'url': 'https://ourairports.com/data/'},
                    {'name': 'US Atlas / US Census Bureau', 'url': 'https://github.com/topojson/us-atlas'}],
                'definitions': {'service': 'Class F; aircraft configurations 1 (passenger), 3 (combi) or 4 (water landing); positive seats and performed departures.',
                                'ranking': 'Domestic scheduled passenger segment departures across the full dataset including US territories, before display limits.',
                                'airportPassengers': 'Departing segment passengers; includes domestic destinations outside the displayed network.',
                                'routePassengers': 'Sum of passengers in both directions, counted once per reported segment record.',
                                'routeFlights': 'Departures performed in both directions, including zero-passenger operations of eligible passenger service.',
                                'estimatedAirTime': 'Flight-weighted average of reported AIR_TIME across both directions when available; otherwise estimated from great-circle airport distance using a linear model calibrated on reported route times. Not a scheduled duration.',
                                'dailyFrequency': 'Both-direction flights divided by the actual number of calendar days in the reporting period.',
                                'destinations': f'Unique neighbors with positive annual passengers and at least {MIN_ROUTE_FLIGHTS_PER_YEAR} operated flights per year, combined both directions.',
                                'routeFrequencyFilter': f'Routes are displayed only when they have at least {MIN_ROUTE_FLIGHTS_PER_YEAR} operated flights in the reporting year, combined both directions; approximately one flight per month.',
                                'scope': 'Display up to the requested airport limit in the 50 states and DC with validated OurAirports coordinates and three-letter IATA codes.'},
                'routeMinimumFlightsPerYear': MIN_ROUTE_FLIGHTS_PER_YEAR,
                'caveat': 'Latest released months, subject to BTS revisions and missing carrier filings. Class F includes occasional diversions and extra sections; the annual route-frequency threshold removes very rare records but does not guarantee that every displayed connection is a currently bookable published schedule.'}
    validation = {'status': 'passed', 'period': period, 'counts': dict(stats), 'months': {month_string(k):v for k,v in sorted(months.items())},
                  'checks': checks, 'omissions': omissions, 'assertions': ['12 consecutive released months present', 'Unique monthly segment keys', 'Unique displayed BTS IDs and IATA codes', 'Unique unordered routes', 'Passenger and flight conservation before display filtering', 'Validated coordinate ranges and state matches'],
                  'limitations': ['Airport joins use stable BTS IDs for aggregation, then current airport code plus state to join OurAirports; ambiguous matches are excluded.', 'The seven airport checks independently accumulate source rows in the same source extract; they are not an external audit.']}
    if carrier_segments is not None:
        route_keys = {(route['source'], route['target']) for route in routes}
        carrier_routes = defaultdict(list)
        attributed_flights = Counter()
        qualifying_flights = 0
        for (source, target, code, name), (source_to_target, target_to_source, active_months) in carrier_segments.items():
            route_key = (source, target)
            if route_key not in route_keys:
                continue
            flights = source_to_target + target_to_source
            attributed_flights[route_key] += flights
            if flights < MIN_CARRIER_FLIGHTS_PER_YEAR or len(active_months) < MIN_CARRIER_ACTIVE_MONTHS:
                continue
            carrier_routes[f'{source}:{target}'].append({
                'code': code,
                'name': name,
                'flights': flights,
                'sourceToTargetFlights': source_to_target,
                'targetToSourceFlights': target_to_source,
                'activeMonths': len(active_months)
            })
            qualifying_flights += flights
        route_flights_by_key = {(route['source'], route['target']): route['flights'] for route in routes}
        total_route_flights = sum(route_flights_by_key.values())
        for route_key, flights in route_flights_by_key.items():
            if attributed_flights[route_key] != flights:
                raise ValueError(f'Carrier records do not reconcile to route total for {route_key}: {attributed_flights[route_key]} != {flights}')
        for records in carrier_routes.values():
            records.sort(key=lambda record: (-record['flights'], record['name'], record['code']))
        carrier_routes = dict(sorted(carrier_routes.items()))
        carrier_record_count = sum(len(records) for records in carrier_routes.values())
        qualifying_share = round(qualifying_flights / total_route_flights, 6) if total_route_flights else 0
        carrier_data = {
            'status': 'ready',
            'period': period,
            'minimumFlightsPerCarrierRoute': MIN_CARRIER_FLIGHTS_PER_YEAR,
            'minimumActiveMonths': MIN_CARRIER_ACTIVE_MONTHS,
            'routeCount': len(routes),
            'coveredRouteCount': len(carrier_routes),
            'carrierRouteRecordCount': carrier_record_count,
            'includedRouteFlights': total_route_flights,
            'qualifyingCarrierFlights': qualifying_flights,
            'qualifyingFlightShare': qualifying_share,
            'identity': 'BTS Unique Carrier reporting entity; may differ from the consumer-facing ticketing brand.',
            'frequencyDefinition': 'Annual operated departures summed in both directions and divided by calendar days; values below one per day are shown as weekly averages across both directions.',
            'routes': carrier_routes
        }
        metadata['carrierData'] = {
            'file': 'route-carriers.json',
            'minimumFlightsPerCarrierRoute': MIN_CARRIER_FLIGHTS_PER_YEAR,
            'minimumActiveMonths': MIN_CARRIER_ACTIVE_MONTHS,
            'routesWithCarrierData': len(carrier_routes),
            'carrierRouteRecordCount': carrier_record_count,
            'qualifyingFlightShare': qualifying_share,
            'identity': 'BTS Unique Carrier reporting entities, not a ticketing-brand crosswalk.'
        }
        return airports, routes, metadata, validation, carrier_data
    return airports, routes, metadata, validation


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--end', help='Last reporting month YYYY-MM; default: latest released month')
    parser.add_argument('--limit', type=int, default=500)
    parser.add_argument('--input', nargs='+', type=Path, help='Manual BTS CSV/ZIP files covering all 12 months')
    parser.add_argument('--ourairports', type=Path, help='Use an existing OurAirports airports.csv')
    parser.add_argument('--cache', type=Path, default=ROOT / '.cache')
    parser.add_argument('--output', type=Path, default=ROOT / 'data')
    parser.add_argument('--refresh', action='store_true', help='Redownload cached annual extracts and airport coordinates')
    parser.add_argument('--offline', action='store_true', help='Use cached inputs only; requires --end YYYY-MM')
    args = parser.parse_args(argv)
    if args.limit < 1:
        parser.error('--limit must be positive')
    if args.offline and not args.end:
        parser.error('--offline requires --end YYYY-MM so the period is explicit')
    if args.offline and args.refresh:
        parser.error('--offline and --refresh are mutually exclusive')
    downloader = Downloader(args.cache)
    try:
        end = args.end or downloader.latest()
        period = period_metadata(end)
        paths = args.input
        if not paths:
            years = sorted({int(period['start'][:4]), int(end[:4])})
            try:
                if args.offline:
                    paths = [args.cache / f'bts-{year}.zip' for year in years]
                    if not all(p.exists() and zipfile.is_zipfile(p) for p in paths):
                        raise RuntimeError('Required cached annual ZIPs are missing')
                else:
                    paths = [downloader.annual(year, args.refresh or not args.end) for year in years]
            except Exception as primary:
                if args.offline:
                    raise
                print('Official annual/form download failed: ' + str(primary), file=sys.stderr)
                try:
                    bulk = downloader.probe_bulk_fallback(end)
                    raise RuntimeError(f'Official bulk file retained at {bulk}. Obtain the TranStats CSV export described in DATA_NOTES.md; fixed-width schema is not silently guessed.') from primary
                except Exception as fallback:
                    raise RuntimeError(f'Unable to retrieve a complete BTS CSV release. Primary: {primary}. Bulk fallback: {fallback}. See DATA_NOTES.md for manual recovery.') from primary
        oa = args.ourairports or (args.cache / 'ourairports.csv' if args.offline else downloader.ourairports(args.refresh or not args.end))
        if not oa.exists():
            raise RuntimeError('OurAirports file is missing: ' + str(oa))
        geography = args.output / 'states.json'
        if not geography.exists() and not args.offline:
            topology = json.loads(downloader.get('https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/states-10m.json'))
            if topology.get('type') != 'Topology' or 'states' not in topology.get('objects', {}):
                raise RuntimeError('US Atlas response is not a state topology')
            write_json(geography, topology)
        result = process(paths, oa, end, args.limit, include_carrier_routes=True)
        result[2]['rawFiles'] = [{'name': Path(p).name, 'sha256': hashlib.sha256(Path(p).read_bytes()).hexdigest()} for p in paths]
        result[2]['ourairportsSha256'] = hashlib.sha256(oa.read_bytes()).hexdigest()
        for name, value in zip(('airports', 'routes', 'metadata', 'validation', 'route-carriers'), result):
            write_json(args.output / (name + '.json'), value)
        print(f"Processed {result[2]['airportCount']} airports, {result[2]['routeCount']} routes; {period['label']}.")
    finally:
        if downloader.attempts:
            write_json(args.cache / 'download-log.json', downloader.attempts)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        sys.exit(1)
