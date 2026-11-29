"""Synthetic fixtures are isolated tests, never shipped as displayed aviation data."""
import csv
import importlib.util
from pathlib import Path
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location('process_data', Path(__file__).parents[1] / 'process_data.py')
pipeline = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pipeline)


class PipelineTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.csv = self.root / 'bts.csv'
        self.oa = self.root / 'airports.csv'
        self.rows = []
        for month in range(1, 13):
            row = dict(YEAR='2024', MONTH=str(month), CLASS='F', AIRCRAFT_CONFIG='1',
                       PASSENGERS='100.00', DEPARTURES_PERFORMED='2.00', DEPARTURES_SCHEDULED='2.00', SEATS='200',
                       ORIGIN_AIRPORT_ID='13930', ORIGIN='ORD', ORIGIN_CITY_NAME='Chicago, IL', ORIGIN_STATE_ABR='IL',
                       DEST_AIRPORT_ID='12954', DEST='LSE', DEST_CITY_NAME='La Crosse, WI', DEST_STATE_ABR='WI',
                       UNIQUE_CARRIER='AA', UNIQUE_CARRIER_ENTITY='01', AIRCRAFT_TYPE='123')
            self.rows.append(row)
            reverse = dict(row, PASSENGERS='40', DEPARTURES_PERFORMED='1')
            for field in ('AIRPORT_ID', 'CITY_NAME', 'STATE_ABR'):
                reverse['ORIGIN_' + field], reverse['DEST_' + field] = row['DEST_' + field], row['ORIGIN_' + field]
            reverse['ORIGIN'], reverse['DEST'] = row['DEST'], row['ORIGIN']
            self.rows.extend([reverse, dict(row, UNIQUE_CARRIER='DL', PASSENGERS='20', DEPARTURES_PERFORMED='1')])
            self.rows.extend([dict(row, CLASS='L', PASSENGERS='999'), dict(row, CLASS='G', PASSENGERS='999'), dict(row, AIRCRAFT_CONFIG='2', PASSENGERS='999')])
        with self.oa.open('w', newline='') as f:
            fields = 'id ident type name latitude_deg longitude_deg iso_country iso_region iata_code local_code'.split()
            writer = csv.DictWriter(f, fieldnames=fields)
            writer.writeheader()
            writer.writerow(dict(zip(fields, ['1','KORD','large_airport','OHare','41.974','-87.907','US','US-IL','ORD','ORD'])))
            writer.writerow(dict(zip(fields, ['2','KLSE','medium_airport','La Crosse','43.88','-91.26','US','US-WI','LSE','LSE'])))
        self.write_rows()
    def tearDown(self):
        self.temp.cleanup()
    def write_rows(self):
        with self.csv.open('w', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=sorted(set().union(pipeline.REQUIRED, *(r.keys() for r in self.rows))))
            writer.writeheader()
            writer.writerows(self.rows)
    def run_pipeline(self, limit=500):
        return pipeline.process([self.csv], self.oa, '2024-12', limit)
    def test_exact_aggregation_and_prelimit_ranking(self):
        airports, routes, meta, validation = self.run_pipeline()
        self.assertEqual(airports[0]['iata'], 'ORD')
        self.assertEqual(airports[0]['passengers'], 1440)
        self.assertEqual(airports[1]['passengers'], 480)
        self.assertEqual(airports[1]['rank'], 2)
        self.assertEqual(len(routes), 1)
        self.assertEqual(routes[0]['passengers'], 1920)
        self.assertEqual(routes[0]['flights'], 48)
        self.assertEqual(meta['period']['days'], 366)
        self.assertTrue(validation['checks']['LSE']['passengersMatchSource'])
        a, r, m, _ = self.run_pipeline(limit=1)
        self.assertEqual(a[0]['passengers'], 1440)
        self.assertEqual(a[0]['destinations'], 1)
        self.assertEqual(a[0]['includedDestinations'], 0)
        self.assertEqual(r, [])
        self.assertEqual(m['nationalPassengers'], 1920)
    def test_non_domestic_geography_is_rejected(self):
        self.rows[0]['DEST_STATE_ABR'] = 'ON'
        self.write_rows()
        with self.assertRaisesRegex(ValueError, 'Non-domestic airport geography'):
            self.run_pipeline()
    def test_international_data_source_is_rejected(self):
        for row in self.rows:
            row['DATA_SOURCE'] = 'D'
        self.rows[0]['DATA_SOURCE'] = 'I'
        self.write_rows()
        with self.assertRaisesRegex(ValueError, 'International/combined segment'):
            self.run_pipeline()
    def test_foreign_country_is_rejected(self):
        for row in self.rows:
            row['ORIGIN_COUNTRY'] = 'US'
        self.rows[0]['ORIGIN_COUNTRY'] = 'CA'
        self.write_rows()
        with self.assertRaisesRegex(ValueError, 'Non-domestic airport geography'):
            self.run_pipeline()
    def test_unknown_aircraft_configuration_is_rejected(self):
        self.rows[0]['AIRCRAFT_CONFIG'] = '9'
        self.write_rows()
        with self.assertRaisesRegex(ValueError, 'Unknown aircraft configuration'):
            self.run_pipeline()
    def test_missing_month_is_rejected(self):
        self.rows = [r for r in self.rows if r['MONTH'] != '7']
        self.write_rows()
        with self.assertRaisesRegex(ValueError, 'missing months: 2024-07'):
            self.run_pipeline()
    def test_duplicate_segment_is_rejected(self):
        self.rows.append(dict(self.rows[0]))
        self.write_rows()
        with self.assertRaisesRegex(ValueError, 'Duplicate monthly segment'):
            self.run_pipeline()
    def test_duplicate_file_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Duplicate input file'):
            pipeline.process([self.csv, self.csv], self.oa, '2024-12')
    def test_invalid_coordinates_are_omitted_and_reported(self):
        self.oa.write_text(self.oa.read_text().replace('43.88', '143.88'))
        airports, routes, _, validation = self.run_pipeline()
        self.assertEqual(len(airports), 1)
        self.assertEqual(routes, [])
        self.assertEqual(validation['omissions'][0]['reason'], 'invalid coordinates')
    def test_negative_or_fractional_counts_are_rejected(self):
        for value in ('-1', '3.5', 'NaN'):
            with self.assertRaises(ValueError):
                pipeline.integer(value)
    def test_zero_passenger_flights_count_on_passenger_route(self):
        self.rows.append(dict(self.rows[0], UNIQUE_CARRIER='ZZ', PASSENGERS='0', DEPARTURES_PERFORMED='3'))
        self.write_rows()
        _, routes, _, _ = self.run_pipeline()
        self.assertEqual(routes[0]['passengers'], 1920)
        self.assertEqual(routes[0]['flights'], 51)
    def test_dca_crosswalk_is_narrowly_scoped(self):
        row = {'id': '3483', 'ident': 'KDCA', 'iso_region': 'US-DC', 'iata_code': 'DCA', 'latitude_deg': '38.8521', 'longitude_deg': '-77.037697', 'name': 'Reagan National'}
        lookup = ({'DCA': [row]}, {})
        info = {'state': 'VA', 'code': 'DCA'}
        point, error = pipeline.match_airport(info, lookup, '11278')
        self.assertIsNone(error)
        self.assertEqual(point['iata'], 'DCA')
        point, error = pipeline.match_airport(info, lookup, '99999')
        self.assertIsNone(point)
        self.assertEqual(error, 'no coordinate match')
    def test_rolling_period_and_leap_year(self):
        period = pipeline.period_metadata('2024-08')
        self.assertEqual(period['start'], '2023-09')
        self.assertEqual(period['days'], 366)
        self.assertEqual(pipeline.period_metadata('2026-08')['days'], 365)


if __name__ == '__main__':
    unittest.main()
