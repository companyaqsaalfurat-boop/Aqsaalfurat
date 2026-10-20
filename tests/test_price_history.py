"""Synthetic read-only history lookup; never market prices or approved catalogue."""
from copy import deepcopy
import hashlib
import importlib
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from bot.laptop.factory import estimate_history as h

ROOT=Path(__file__).resolve().parents[1]

def request():
    return json.loads((ROOT/'tests/fixtures/costing-preview.json').read_text())

class PriceHistoryTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue((ROOT/'bot/laptop/factory/price_history.py').exists(),'price history lookup is not implemented')
        self.engine=importlib.import_module('bot.laptop.factory.price_history')
        self.tmp=tempfile.TemporaryDirectory();self.db=Path(self.tmp.name)/'history.sqlite3'
    def tearDown(self):
        if hasattr(self,'tmp'):self.tmp.cleanup()
    def save(self, data=None, key='synthetic-key-0001'):
        return h.save_estimate(self.db,request() if data is None else data,idempotency_key=key)
    def query(self,**options):
        return self.engine.lookup_prices(self.db,{'material_id':'synthetic-example','unit':'m',**options})
    def test_source_metadata_and_used_flag_are_returned_without_recompute_or_write(self):
        saved=self.save();before=self.db.read_bytes();names=set(self.db.parent.iterdir());self.db.chmod(0o440)
        with patch.object(h,'estimate',side_effect=AssertionError('no calculation')),patch('bot.laptop.factory.costing._calculate',side_effect=AssertionError('no calculation')):
            result=self.query()
        self.assertEqual(result['scope'],'recorded_draft_prices_not_current_or_approved')
        version=result['prices'][0]
        self.assertEqual(version['price'],saved['request']['prices'][0])
        self.assertEqual(version['version_key'],hashlib.sha256(h._canonical(version['price']).encode()).hexdigest())
        self.assertEqual(version['occurrences'],[{'estimate_id':saved['id'],'saved_at':saved['created_at'],'as_of':saved['request']['as_of'],'used_in_calculation':True,'boq_source_sha256':None}])
        self.assertEqual(before,self.db.read_bytes());self.assertEqual(set(self.db.parent.iterdir()),names)
        self.assertEqual(self.db.stat().st_mode&0o777,0o440)
    def test_unverified_and_unused_prices_remain_recorded_metadata(self):
        data=request();data['prices'][0]['verification']='unverified'
        self.save(data)
        result=self.query();self.assertEqual(result['prices'][0]['price']['verification'],'unverified')
        self.assertFalse(result['prices'][0]['occurrences'][0]['used_in_calculation'])
        self.assertNotIn('approved',result['prices'][0]);self.assertNotIn('current_price',result)
    def test_unused_matching_catalogue_price_is_not_reported_as_used(self):
        data=request();extra=deepcopy(data['prices'][0]);extra.update(id='unused-price',amount='101');data['prices'].append(extra)
        self.save(data)
        prices={entry['price']['id']:entry for entry in self.query()['prices']}
        self.assertTrue(prices['synthetic-price']['occurrences'][0]['used_in_calculation'])
        self.assertFalse(prices['unused-price']['occurrences'][0]['used_in_calculation'])

    def test_read_transaction_uses_consistent_snapshot_and_blocks_writer_commit(self):
        import threading
        self.save();first_read=threading.Event();write_attempted=threading.Event();finished=threading.Event();failures=[]
        original_record=h._record
        def writer():
            first_read.wait(5)
            try:
                with sqlite3.connect(self.db,timeout=5,isolation_level=None) as db:
                    db.execute('BEGIN IMMEDIATE')
                    row=db.execute('SELECT * FROM estimates').fetchone()
                    db.execute('INSERT INTO estimates VALUES (?,?,?,?,?,?,?,?)',('00000000-0000-4000-8000-000000000002','concurrent-key-0002',*row[2:]))
                    write_attempted.set();db.commit()
                finished.set()
            except BaseException as error:failures.append(error);write_attempted.set()
        thread=threading.Thread(target=writer);thread.start()
        def guarded_record(row):
            first_read.set();self.assertTrue(write_attempted.wait(5));self.assertFalse(finished.is_set())
            return original_record(row)
        with patch.object(h,'_record',side_effect=guarded_record):result=self.query()
        thread.join(5);self.assertFalse(thread.is_alive());self.assertEqual(failures,[])
        self.assertTrue(finished.is_set());self.assertEqual(result['scanned_estimates'],1)
        self.assertEqual(self.query()['scanned_estimates'],2)

    def test_exact_filters_never_convert_units_currency_or_material(self):
        self.save()
        for options in [{'unit':'kg'},{'material_id':'SYNTHETIC-EXAMPLE'},{'currency':'USD'}]:
            query={'material_id':'synthetic-example','unit':'m',**options}
            self.assertEqual(self.engine.lookup_prices(self.db,query)['prices'],[])
        self.assertEqual(len(self.query(currency='IQD')['prices']),1)
    def test_versions_sort_observation_date_and_preserve_exact_price_strings(self):
        old=request();old['prices'][0].update(amount='100.00',observed_on='2026-10-18');self.save(old,'old-key-0001')
        newer=request();newer['prices'][0].update(amount='99',observed_on='2026-10-19');self.save(newer,'new-key-0001')
        self.save(old,'old-key-0002')
        result=self.query(limit=1)
        self.assertEqual(result['prices'][0]['price']['amount'],'99')
        self.assertTrue(result['more_prices']);self.assertEqual(result['matching_occurrences'],3)
        allprices=self.query()['prices'];self.assertEqual([x['price']['amount'] for x in allprices],['99','100.00'])
        self.assertEqual(allprices[1]['occurrence_count'],2)
    def test_duplicate_versions_reference_caps_and_scan_limits_are_explicit(self):
        for index in range(7):self.save(key=f'synthetic-key-{index:04}')
        result=self.query();price=result['prices'][0]
        self.assertEqual(price['occurrence_count'],7);self.assertEqual(len(price['occurrences']),5)
        self.assertTrue(price['occurrences_truncated']);self.assertFalse(result['more_prices'])
        limited=self.query(scan_limit=2)
        self.assertEqual(limited['scanned_estimates'],2);self.assertTrue(limited['more_estimates'])
        self.assertEqual(limited['matching_occurrences'],2)
        self.assertEqual(limited['prices'][0]['occurrence_count'],2)
    def test_boq_reference_is_preserved_without_returning_raw_document(self):
        data=request();source={'schemaVersion':1,'as_of':data['as_of'],'filename':'synthetic.csv',
          'csv':'id,material_id,unit,quantity,price_id\na,synthetic-example,m,2,synthetic-price\n','prices':data['prices']}
        saved=h.save_boq_estimate(self.db,source,idempotency_key='boq-key-0001')
        result=self.query()
        self.assertEqual(result['prices'][0]['occurrences'][0]['boq_source_sha256'],saved['source']['sha256'])
        self.assertNotIn('csv',json.dumps(result));self.assertNotIn('filename',json.dumps(result))
    def test_every_scanned_record_is_validated_even_if_material_does_not_match(self):
        saved=self.save()
        with sqlite3.connect(self.db) as db:
            db.execute('DROP TRIGGER estimates_no_update');db.execute("UPDATE estimates SET report_sha256='DO-NOT-LOG'");db.execute(h.UPDATE_SQL)
        before=self.db.read_bytes()
        with self.assertRaises(self.engine.PriceHistoryError) as caught:self.query(material_id='unmatched')
        self.assertEqual(caught.exception.code,'corrupt_record');self.assertEqual(before,self.db.read_bytes())
    def test_missing_empty_foreign_and_v1_are_not_created_or_migrated(self):
        with self.assertRaises(self.engine.PriceHistoryError) as caught:self.query()
        self.assertEqual(caught.exception.code,'not_found');self.assertFalse(self.db.exists())
        self.db.write_bytes(b'');before=self.db.read_bytes()
        with self.assertRaises(self.engine.PriceHistoryError):self.query()
        self.assertEqual(self.db.read_bytes(),before)
        self.db.unlink()
        with sqlite3.connect(self.db) as db:db.executescript((ROOT/'tests/fixtures/history-v1.sql').read_text())
        before=self.db.read_bytes()
        with self.assertRaises(self.engine.PriceHistoryError) as caught:self.query()
        self.assertEqual(caught.exception.code,'migration_required');self.assertEqual(self.db.read_bytes(),before)
        self.db.unlink()
        with sqlite3.connect(self.db) as db:db.execute('CREATE TABLE private(data TEXT)')
        before=self.db.read_bytes()
        with self.assertRaises(self.engine.PriceHistoryError) as caught:self.query()
        self.assertEqual(caught.exception.code,'unknown_database');self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual({p.name for p in self.db.parent.iterdir()},{self.db.name})
    def test_symlinks_and_wal_storage_are_rejected_without_changes(self):
        target=Path(self.tmp.name)/'target';target.write_text('private synthetic text');self.db.symlink_to(target)
        with self.assertRaises(self.engine.PriceHistoryError):self.query()
        self.assertEqual(target.read_text(),'private synthetic text');self.db.unlink();self.save()
        with sqlite3.connect(self.db) as db:db.execute('PRAGMA journal_mode=WAL')
        before=self.db.read_bytes();names={p.name for p in self.db.parent.iterdir()}
        with self.assertRaises(self.engine.PriceHistoryError) as caught:self.query()
        self.assertEqual(caught.exception.code,'unsupported_storage_mode')
        self.assertEqual(self.db.read_bytes(),before);self.assertEqual({p.name for p in self.db.parent.iterdir()},names)
    def test_pending_rollback_journal_fails_closed_without_attempting_repair(self):
        self.save();journal=Path(str(self.db)+'-journal');journal.write_bytes(b'\x01'*1024)
        before=self.db.read_bytes();journal_before=journal.read_bytes();names={p.name for p in self.db.parent.iterdir()}
        with self.assertRaises(self.engine.PriceHistoryError) as caught:self.query()
        self.assertEqual(caught.exception.code,'database_unavailable')
        self.assertEqual(self.db.read_bytes(),before);self.assertEqual(journal.read_bytes(),journal_before)
        self.assertEqual({p.name for p in self.db.parent.iterdir()},names)

    def test_query_schema_and_limits_are_strict_before_opening_database(self):
        cases=[{'limit':True},{'limit':0},{'limit':21},{'scan_limit':51},{'scan_limit':0},{'scan_limit':True},{'currency':'EUR'},{'unit':''},{'material_id':'x'*81},{'extra':'DO-NOT-LOG'}]
        for options in cases:
            with self.subTest(options=options),self.assertRaises(self.engine.PriceHistoryError):self.query(**options)
        self.assertFalse(self.db.exists())
    def test_empty_known_database_returns_empty_bounded_history(self):
        h.list_estimates(self.db);result=self.query()
        self.assertEqual(result['scanned_estimates'],0);self.assertFalse(result['more_estimates'])
        self.assertFalse(result['more_prices']);self.assertEqual(result['prices'],[])
    def test_cli_success_duplicate_keys_and_errors_do_not_echo_data_or_paths(self):
        self.save();cli=[sys.executable,str(ROOT/'bot/laptop/factory/price_history.py'),'--db',str(self.db)]
        result=subprocess.run(cli,input='{"material_id":"synthetic-example","unit":"m"}',capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr);self.assertEqual(json.loads(result.stdout)['history']['prices'][0]['price']['amount'],'100')
        for raw in ['{"material_id":"DO-NOT-LOG","material_id":"x","unit":"m"}','DO-NOT-LOG','x'*(2*1024*1024+1),'{"material_id":"x","unit":"m","extra":"DO-NOT-LOG"}']:
            result=subprocess.run(cli,input=raw,capture_output=True,text=True)
            self.assertEqual(result.returncode,1);self.assertFalse(json.loads(result.stdout)['ok'])
            self.assertEqual(result.stderr,'');self.assertNotIn('DO-NOT-LOG',result.stdout);self.assertNotIn(str(self.db),result.stdout)
        result=subprocess.run(cli[:2],input='{}',capture_output=True,text=True)
        self.assertEqual(json.loads(result.stdout),{'ok':False,'error':'invalid_arguments'});self.assertEqual(result.stderr,'')

if __name__=='__main__':unittest.main()
