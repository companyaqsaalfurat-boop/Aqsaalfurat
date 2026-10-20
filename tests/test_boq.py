"""Synthetic CSV imports, no business files or market prices."""
import hashlib
import json
from pathlib import Path
import subprocess
import unittest

from bot.laptop.factory import boq

ROOT = Path(__file__).resolve().parents[1]


def payload(csv='id,material_id,unit,quantity,price_id\n1,fixture-material,m,2,fixture-price\n'):
    return dict(schemaVersion=1, as_of='2026-10-20', filename='example.csv', csv=csv)


def price(**changes):
    return dict(id='fixture-price', material_id='fixture-material', unit='m', currency='IQD', amount='100',
                source='synthetic-only', observed_on='2026-10-19', location='fixture-only',
                verification='verified', verified_by='harith', **changes)


class BoqTests(unittest.TestCase):
    def test_import_uses_actual_cost_engine_and_raw_source_hash(self):
        data = payload(); data['prices'] = [price()]
        result = boq.import_boq(data)
        self.assertTrue(result['report']['complete'])
        self.assertEqual(result['report']['estimate_total'], '200')
        self.assertEqual(result['request']['currency'], 'IQD')
        self.assertEqual(result['provenance'], dict(filename='example.csv', format='csv',
            sha256=hashlib.sha256(data['csv'].encode()).hexdigest(), rows=[dict(id='1', line=2)]))
        self.assertEqual(data['csv'], payload()['csv'])

    def test_arabic_headers_digits_decimal_and_categories(self):
        result = boq.import_boq(payload('ت,معرف المادة,الوحدة,الكمية,الصنف,معرف السعر,الوصف\n١,m,m,۱۲٫۵,labor,p,تفصيل\n'))
        line = result['request']['lines'][0]
        self.assertEqual(line, dict(id='١', material_id='m', unit='m', quantity='12.5', category='labor', price_id='p'))
        self.assertFalse(result['report']['complete'])
        self.assertIsNone(result['report']['estimate_total'])

    def test_missing_price_is_reserved_marker_never_a_catalogue_guess(self):
        data = payload('id,material_id,unit,quantity\n1,fixture-material,m,2\n')
        data['prices'] = [price()]
        result = boq.import_boq(data)
        self.assertEqual(result['request']['lines'][0]['price_id'], 'missing:1')
        self.assertEqual(result['report']['missing'][0]['reason'], 'missing_price')
        data['prices'][0]['id'] = 'missing:1'
        self.bad(data, 'reserved_price_id')
        self.bad(payload('id,material_id,unit,quantity,price_id\n1,m,m,1,missing:1\n'), 'reserved_price_id')

    def test_blank_lines_and_multiline_description_preserve_physical_rows(self):
        result = boq.import_boq(payload('id,material_id,unit,quantity,description\n\n1,m,m,1,"one\ntwo"\n , , , , \n2,m,m,2,test\n'))
        self.assertEqual(result['provenance']['rows'], [dict(id='1', line=3), dict(id='2', line=6)])

    def bad(self, data, code=None, row=None):
        with self.assertRaises(boq.BoqError) as caught:
            boq.import_boq(data)
        if code is not None: self.assertEqual(caught.exception.code, code)
        if row is not None: self.assertEqual(caught.exception.row, row)
        self.assertNotIn('SECRET', str(caught.exception))

    def test_rejects_invalid_schema_and_names(self):
        for change in [dict(schemaVersion=True), dict(schemaVersion=2), dict(extra='SECRET'),
                       dict(as_of='2026-02-30'), dict(csv=1), dict(prices={})]:
            self.bad({**payload(), **change})
        for name in ['../secret.csv', 'C:\\secret.csv', '/secret.csv', 'file.xlsx', '', 'a\n.csv', 'x'*121+'.csv']:
            self.bad({**payload(), 'filename': name}, 'invalid_filename')
        self.bad(None, 'invalid_schema')

    def test_rejects_unknown_duplicate_missing_or_mixed_headers(self):
        for header in ['id,material_id,unit,quantity,unit', 'id,material_id,unit,quantity,unit_price',
                       'id,unit,quantity', 'id,material_id,الوحدة,quantity', ' id,material_id,unit,quantity']:
            self.bad(payload(header+'\n1,m,m,1,p\n'), 'invalid_headers')

    def test_rejects_ragged_duplicate_empty_and_malformed_rows(self):
        self.bad(payload('id,material_id,unit,quantity\n1,m,m\n'), 'invalid_row', 2)
        self.bad(payload('id,material_id,unit,quantity\n1,m,m,1\n1,m,m,2\n'), 'duplicate_id', 3)
        for row in [',m,m,1', '1,,m,1', '1,m,,1', '1,m,m,']:
            self.bad(payload('id,material_id,unit,quantity\n'+row+'\n'), row=2)
        self.bad(payload('id,material_id,unit,quantity\n1,"m,m,1\n'), 'invalid_csv')
        self.bad(payload('id,material_id,unit,quantity\n\n'), 'empty_boq')

    def test_rejects_unsafe_or_nonpositive_quantities_without_echo(self):
        for quantity in ['=SECRET()', '+1', '-1', '0', '0.0', '1e3', 'NaN', 'Infinity', '1٬000', '1 000',
                         '01', '1.', '.5', '1.123456789', '1000000000000000000', '@SUM(1)']:
            self.bad(payload('id,material_id,unit,quantity\n1,m,m,'+quantity+'\n'), 'invalid_quantity', 2)
        self.bad(payload('id,material_id,unit,quantity,category\n1,m,m,1,unknown\n'), 'invalid_category', 2)

    def test_limits_and_utf8_are_bounded(self):
        self.bad(payload('id,material_id,unit,quantity\n'+''.join(f'{i},m,m,1\n' for i in range(501))), 'too_many_rows')
        self.bad(payload('id,material_id,unit,quantity,description\n1,m,m,1,'+'x'*4097), 'cell_too_large', 2)
        self.bad(payload('x'*(2*1024*1024+1)), 'input_too_large')
        self.bad(payload('\ud800'), 'invalid_encoding')

    def test_passes_explicit_options_and_fx_without_promoting_metadata(self):
        data = payload(); data['prices'] = [price()]; data['options'] = dict(overhead_pct='10')
        self.assertEqual(boq.import_boq(data)['report']['estimate_total'], '220')
        data['prices'][0]['verification'] = 'unverified'
        self.assertFalse(boq.import_boq(data)['report']['complete'])
        data['prices'][0]['amount'] = 'SECRET'
        self.bad(data, 'invalid_costing_input')

    def test_bom_hash_and_long_ids_have_valid_missing_references(self):
        data = payload('\ufeffid,material_id,unit,quantity\n'+'x'*80+',m,m,1\n')
        result = boq.import_boq(data)
        self.assertEqual(result['provenance']['sha256'], hashlib.sha256(data['csv'].encode()).hexdigest())
        marker = result['request']['lines'][0]['price_id']
        self.assertTrue(marker.startswith('missing:'))
        self.assertLessEqual(len(marker), 80)
        self.assertEqual(result['report']['missing'][0]['reason'], 'missing_price')

    def test_too_many_columns_are_rejected_even_on_blank_rows(self):
        self.bad(payload('id,material_id,unit,quantity\n'+','*12+'\n1,m,m,1\n'), 'invalid_row', 2)

    def test_exact_currency_conversion_requires_explicit_fx(self):
        data = payload(); data['prices'] = [price()]
        data['prices'][0].update(currency='USD', amount='0.1')
        self.assertFalse(boq.import_boq(data)['report']['complete'])
        data['fx_rate'] = dict(from_currency='USD', to_currency='IQD', rate='1320', source='synthetic-fx',
            observed_on='2026-10-19', location='fixture', verification='verified', verified_by='harith')
        self.assertEqual(boq.import_boq(data)['report']['estimate_total'], '264')

    def test_oversized_csv_reader_field_and_nonfinite_prices_are_sanitized(self):
        self.bad(payload('id,material_id,unit,quantity,description\n1,m,m,1,'+'x'*131073), 'invalid_csv')
        for amount in [True, float('nan'), float('inf'), 'NaN', 'Infinity']:
            data = payload(); data['prices'] = [price()]; data['prices'][0]['amount'] = amount
            self.bad(data, 'invalid_schema' if isinstance(amount, float) else 'invalid_costing_input')
        data = payload(); data['options'] = dict(allow_historical=1)
        self.bad(data, 'invalid_costing_input')

    def test_cli_success_and_sanitized_duplicate_json_error(self):
        cli = [__import__('sys').executable, str(ROOT/'bot/laptop/factory/boq.py')]
        result = subprocess.run(cli, input=json.dumps(payload()), text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['provenance']['filename'], 'example.csv')
        invalid = payload('id,material_id,unit,quantity\n1,m,m,=SECRET()\n')
        result = subprocess.run(cli, input=json.dumps(invalid), text=True, capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(json.loads(result.stdout), dict(ok=False, error='invalid_quantity', row=2))
        self.assertEqual(result.stderr, '')
        self.assertNotIn('SECRET', result.stdout)
        for raw in ['{"schemaVersion":1,"schemaVersion":1,"secret":"SECRET"}', '{"secret":"SECRET"', 'x'*(2*1024*1024+1)]:
            result = subprocess.run(cli, input=raw, text=True, capture_output=True)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stderr, '')
            self.assertEqual(json.loads(result.stdout)['ok'], False)
            self.assertNotIn('SECRET', result.stdout)


if __name__ == '__main__': unittest.main()
