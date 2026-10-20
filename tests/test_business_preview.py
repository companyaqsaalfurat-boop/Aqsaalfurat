"""Real local CLI chain: synthetic CSV -> Decimal -> durable draft, no devices."""
import json
import hashlib
import sqlite3
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
FACTORY = ROOT / 'bot/laptop/factory'

class BusinessPreviewTests(unittest.TestCase):
    def run_cli(self, name, payload, *args, status=0):
        result = subprocess.run([sys.executable, str(FACTORY/name), *args], input=json.dumps(payload),
                                capture_output=True, text=True, cwd=ROOT, timeout=10)
        self.assertEqual(result.returncode, status, result.stderr + result.stdout)
        self.assertEqual(result.stderr, '')
        return json.loads(result.stdout)

    def test_import_recompute_save_replay_conflict_and_reopen_real_cli(self):
        fixture = json.loads((ROOT/'tests/fixtures/costing-preview.json').read_text())
        imported = self.run_cli('boq.py', dict(schemaVersion=1, as_of=fixture['as_of'],
            filename='boq-preview.csv', csv=(ROOT/'tests/fixtures/boq-preview.csv').read_text(),
            prices=fixture['prices']))
        self.assertEqual(imported['report']['estimate_total'], '200')
        self.assertEqual(imported['provenance']['rows'], [{'id':'example-line','line':2}])
        with tempfile.TemporaryDirectory(prefix='aqsa-synthetic-history-') as directory:
            args = ('--db', str(Path(directory)/'drafts.sqlite3'))
            payload = dict(action='save', request=imported['request'], idempotency_key='synthetic-import-0001')
            saved = self.run_cli('estimate_history.py', payload, *args)['estimate']
            self.assertEqual(saved['status'], 'draft')
            self.assertEqual(saved['report'], imported['report'])
            self.assertEqual(self.run_cli('estimate_history.py', payload, *args)['estimate'], saved)
            payload['request']['lines'][0]['quantity'] = '3'
            self.assertEqual(self.run_cli('estimate_history.py', payload, *args, status=1),
                             {'ok':False,'error':'idempotency_conflict'})
            listed = self.run_cli('estimate_history.py', {'action':'list'}, *args)['estimates']
            self.assertEqual(len(listed), 1)
            self.assertEqual(listed[0]['id'], saved['id'])
            reopened = self.run_cli('estimate_history.py', {'action':'get','estimate_id':saved['id']}, *args)
            self.assertEqual(reopened['estimate'], saved)

    def test_boq_source_is_derived_by_cli_and_survives_restart(self):
        fixture = json.loads((ROOT/'tests/fixtures/costing-preview.json').read_text())
        source = dict(schemaVersion=1, as_of=fixture['as_of'], filename='boq-preview.csv',
                      csv='\ufeff'+(ROOT/'tests/fixtures/boq-preview.csv').read_text(), prices=fixture['prices'])
        with tempfile.TemporaryDirectory(prefix='aqsa-synthetic-source-') as directory:
            args = ('--db', str(Path(directory)/'drafts.sqlite3'))
            payload = dict(action='save_boq', boq=source, idempotency_key='synthetic-source-0001')
            saved = self.run_cli('estimate_history.py', payload, *args)['estimate']
            self.assertEqual(saved['report']['estimate_total'], '200')
            self.assertEqual(saved['source']['filename'], 'boq-preview.csv')
            self.assertEqual(saved['source']['sha256'], hashlib.sha256(source['csv'].encode()).hexdigest())
            self.assertEqual(saved['source']['rows'], [{'id':'example-line','line':2}])
            self.assertNotIn('csv',saved['source'])
            self.assertEqual(self.run_cli('estimate_history.py', payload, *args)['estimate'], saved)
            source['csv'] = source['csv'].removeprefix('\ufeff')
            conflict = self.run_cli('estimate_history.py', payload, *args, status=1)
            self.assertEqual(conflict, {'ok':False,'error':'idempotency_conflict'})
            summaries = self.run_cli('estimate_history.py', {'action':'list'}, *args)['estimates']
            self.assertEqual(summaries[0]['has_source'], True)
            self.assertNotIn('source', summaries[0])
            self.assertNotIn('filename', summaries[0])
            detail = self.run_cli('estimate_history.py', {'action':'get','estimate_id':saved['id']}, *args)
            self.assertEqual(detail['estimate'], saved)

    def test_frozen_v1_database_requires_explicit_cli_migration(self):
        from bot.laptop.factory.costing import estimate
        request = json.loads((ROOT/'tests/fixtures/costing-preview.json').read_text())
        canonical = lambda value: json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))
        request_json, report_json = canonical(request), canonical(estimate(request))
        draft_id = '00000000-0000-4000-8000-000000000001'
        with tempfile.TemporaryDirectory(prefix='aqsa-synthetic-migration-') as directory:
            db = Path(directory)/'legacy.sqlite3'
            with sqlite3.connect(db) as connection:
                connection.executescript((ROOT/'tests/fixtures/history-v1.sql').read_text())
                connection.execute('INSERT INTO estimates VALUES (?,?,?,?,?,?,?,?)', (draft_id,'legacy-key-0001',
                    '2026-10-20T00:00:00.000000Z','draft',request_json,report_json,
                    hashlib.sha256(request_json.encode()).hexdigest(),hashlib.sha256(report_json.encode()).hexdigest()))
            args = ('--db',str(db))
            before = db.read_bytes()
            error = self.run_cli('estimate_history.py',{'action':'list'},*args,status=1)
            self.assertEqual(error,{'ok':False,'error':'migration_required'})
            self.assertEqual(before,db.read_bytes())
            self.assertTrue(self.run_cli('estimate_history.py',{'action':'migrate'},*args)['ok'])
            self.assertTrue(self.run_cli('estimate_history.py',{'action':'migrate'},*args)['ok'])
            reopened = self.run_cli('estimate_history.py',{'action':'get','estimate_id':draft_id},*args)['estimate']
            self.assertEqual(reopened['request'],request)
            self.assertEqual(reopened['report'],json.loads(report_json))
            self.assertEqual(reopened['id'],draft_id)
            self.assertEqual(reopened['created_at'],'2026-10-20T00:00:00.000000Z')
            self.assertIsNone(reopened['source'])
            self.assertIsNone(reopened['source_sha256'])
            replay = self.run_cli('estimate_history.py',{'action':'save','request':request,'idempotency_key':'legacy-key-0001'},*args)
            self.assertEqual(replay['estimate'],reopened)

    def test_saved_boq_prices_can_be_queried_without_promoting_to_current_prices(self):
        fixture=json.loads((ROOT/'tests/fixtures/costing-preview.json').read_text())
        boq=dict(schemaVersion=1,as_of=fixture['as_of'],filename='boq-preview.csv',
                 csv=(ROOT/'tests/fixtures/boq-preview.csv').read_text(),prices=fixture['prices'])
        with tempfile.TemporaryDirectory(prefix='aqsa-synthetic-price-history-') as directory:
            db=Path(directory)/'drafts.sqlite3';args=('--db',str(db))
            first=self.run_cli('estimate_history.py',dict(action='save_boq',boq=boq,idempotency_key='historical-price-0001'),*args)['estimate']
            boq['prices'][0]['amount']='125'
            second=self.run_cli('estimate_history.py',dict(action='save_boq',boq=boq,idempotency_key='historical-price-0002'),*args)['estimate']
            before=db.read_bytes()
            result=self.run_cli('price_history.py',dict(material_id='synthetic-example',unit='m',currency='IQD'),*args)['history']
            self.assertEqual(result['scope'],'recorded_draft_prices_not_current_or_approved')
            self.assertEqual(result['matching_occurrences'],2)
            self.assertEqual({entry['price']['amount'] for entry in result['prices']},{'100','125'})
            ids={occurrence['estimate_id'] for entry in result['prices'] for occurrence in entry['occurrences']}
            self.assertEqual(ids,{first['id'],second['id']})
            self.assertTrue(all(occurrence['used_in_calculation'] for entry in result['prices'] for occurrence in entry['occurrences']))
            self.assertTrue(all(occurrence['boq_source_sha256']==first['source']['sha256'] for entry in result['prices'] for occurrence in entry['occurrences']))
            self.assertFalse({'current_price','recommended_price','approved'} & result.keys())
            self.assertEqual(before,db.read_bytes())
            mismatch=self.run_cli('price_history.py',dict(material_id='synthetic-example',unit='kg'),*args)['history']
            self.assertEqual(mismatch['prices'],[])

if __name__ == '__main__':
    unittest.main()
