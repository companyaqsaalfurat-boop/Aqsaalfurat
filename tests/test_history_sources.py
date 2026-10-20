"""Synthetic BOQ provenance and explicit local migration contract."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from bot.laptop.factory import estimate_history as h

ROOT = Path(__file__).resolve().parents[1]
def request():
    return json.loads((ROOT/'tests/fixtures/costing-preview.json').read_text())
def boq():
    return {'schemaVersion':1,'as_of':'2026-10-20','filename':'synthetic.csv',
            'csv':'id,material_id,unit,quantity\na,synthetic,unit,2\n'}

class SourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.db=Path(self.tmp.name)/'draft.sqlite3'
    def tearDown(self): self.tmp.cleanup()
    def test_authoritative_source_is_durable_and_summary_private(self):
        payload=boq(); saved=h.save_boq_estimate(self.db,payload,idempotency_key='source-key-0001')
        self.assertEqual(saved,h.get_estimate(self.db,saved['id']))
        self.assertEqual(saved['source'],{'filename':'synthetic.csv','sha256':hashlib.sha256(payload['csv'].encode()).hexdigest(),'format':'csv','rows':[{'id':'a','line':2}]})
        self.assertEqual(saved['source_sha256'],h._digest(h._canonical(saved['source'])))
        self.assertNotIn('csv', saved['source']); self.assertFalse(saved['report']['complete'])
        summary=h.list_estimates(self.db)[0]; self.assertTrue(summary['has_source'])
        self.assertNotIn('source',summary); self.assertNotIn('filename',summary)
        raw=self.db.read_bytes(); self.assertNotIn(payload['csv'].encode(),raw)
    def test_same_source_replays_and_every_source_difference_conflicts(self):
        payload=boq(); saved=h.save_boq_estimate(self.db,payload,idempotency_key='source-key-0001')
        self.assertEqual(h.save_boq_estimate(self.db,deepcopy(payload),idempotency_key='source-key-0001'),saved)
        for changes in ({'filename':'other.csv'},{'csv':'\ufeff'+payload['csv']},{'csv':payload['csv'].replace('\na,','\n\na,')},{'csv':payload['csv'].replace('2\n','٢\n')}):
            changed={**payload,**changes}
            with self.assertRaises(h.HistoryError) as ctx: h.save_boq_estimate(self.db,changed,idempotency_key='source-key-0001')
            self.assertEqual(ctx.exception.code,'idempotency_conflict')
        with self.assertRaises(h.HistoryError) as ctx: h.save_estimate(self.db,saved['request'],idempotency_key='source-key-0001')
        self.assertEqual(ctx.exception.code,'idempotency_conflict')
    def test_plain_key_cannot_be_attached_and_source_table_immutable(self):
        from bot.laptop.factory.boq import import_boq
        saved=h.save_estimate(self.db,import_boq(boq())['request'],idempotency_key='source-key-0001')
        self.assertIsNone(saved['source']); self.assertIsNone(saved['source_sha256'])
        with self.assertRaises(h.HistoryError): h.save_boq_estimate(self.db,boq(),idempotency_key='source-key-0001')
        linked=h.save_boq_estimate(self.db,boq(),idempotency_key='source-key-0002')
        with sqlite3.connect(self.db) as db:
            for sql in ('UPDATE estimate_sources SET source_sha256=source_sha256','DELETE FROM estimate_sources'):
                with self.assertRaises(sqlite3.IntegrityError): db.execute(sql)
        self.assertEqual(h.get_estimate(self.db,linked['id']),linked)
    def test_concurrent_source_save_atomic(self):
        h.list_estimates(self.db)
        with ThreadPoolExecutor(max_workers=8) as pool:
            results=list(pool.map(lambda _:h.save_boq_estimate(self.db,boq(),idempotency_key='source-key-0001'),range(16)))
        self.assertEqual(len({v['id'] for v in results}),1)
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM estimates').fetchone()[0],1)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM estimate_sources').fetchone()[0],1)
    def legacy(self, malformed=False):
        # Generate a legitimate saved snapshot separately, retain exact V1 schema.
        other=Path(self.tmp.name)/'seed.sqlite3'; saved=h.save_estimate(other,request(),idempotency_key='legacy-key-0001')
        with sqlite3.connect(self.db) as db:
            for sql in (h.META_SQL,h.RECORD_SQL,h.UPDATE_SQL,h.DELETE_SQL): db.execute(sql)
            db.execute('INSERT INTO history_meta VALUES (1,?,1)',(h.APP,))
            values=(saved['id'],'legacy-key-0001',saved['created_at'],'draft',h._canonical(saved['request']),h._canonical(saved['report']),saved['request_sha256'],saved['report_sha256'])
            if malformed: values=(*values[:-1],'DO-NOT-LOG')
            db.execute('INSERT INTO estimates VALUES (?,?,?,?,?,?,?,?)',values)
        return saved
    def test_v1_requires_explicit_migration_preserves_snapshot_and_idempotency(self):
        saved=self.legacy(); before=self.db.read_bytes(); self.db.chmod(0o640)
        for operation in (lambda:h.list_estimates(self.db),lambda:h.get_estimate(self.db,saved['id']),lambda:h.save_estimate(self.db,request(),idempotency_key='legacy-key-0001')):
            with self.assertRaises(h.HistoryError) as ctx: operation()
            self.assertEqual(ctx.exception.code,'migration_required'); self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual(self.db.stat().st_mode&0o777,0o640)
        result=h.migrate_history(self.db); self.assertEqual(result,{'version':2,'migrated':True})
        self.assertEqual(h.get_estimate(self.db,saved['id']),saved)
        self.assertEqual(h.save_estimate(self.db,request(),idempotency_key='legacy-key-0001'),saved)
        after=self.db.read_bytes(); self.assertEqual(h.migrate_history(self.db),{'version':2,'migrated':False}); self.assertEqual(self.db.read_bytes(),after)
    def test_absent_foreign_malformed_migration_has_no_effect(self):
        with self.assertRaises(h.HistoryError): h.migrate_history(self.db)
        self.assertFalse(self.db.exists())
        self.legacy(malformed=True); before=self.db.read_bytes()
        with self.assertRaises(h.HistoryError) as ctx: h.migrate_history(self.db)
        self.assertEqual(ctx.exception.code,'corrupt_record'); self.assertEqual(self.db.read_bytes(),before)
        foreign=Path(self.tmp.name)/'foreign.sqlite3'
        with sqlite3.connect(foreign) as db: db.execute('CREATE TABLE private(x)')
        before=foreign.read_bytes()
        with self.assertRaises(h.HistoryError): h.migrate_history(foreign)
        self.assertEqual(foreign.read_bytes(),before)
    def test_source_corruption_exactshape_row_order_and_hash_fail_closed(self):
        source=boq(); source['csv']+='b,synthetic,unit,3\n'
        saved=h.save_boq_estimate(self.db,source,idempotency_key='source-key-0001')
        cases=[]
        for change in ({'filename':'../secret.csv'},{'rows':[{'id':'b','line':2},{'id':'a','line':3}]},{'rows':[{'id':'a','line':True},{'id':'b','line':3}]},{'rows':[{'id':'a','line':3},{'id':'b','line':2}]},{'sha256':'bad'},{'extra':'DO-NOT-LOG'}):
            cases.append({**saved['source'],**change})
        for index,bad in enumerate(cases):
            clone=Path(self.tmp.name)/f'corrupt{index}.sqlite3'
            with sqlite3.connect(self.db) as db, sqlite3.connect(clone) as dest: db.backup(dest)
            with sqlite3.connect(clone) as db:
                db.execute('DROP TRIGGER estimate_sources_no_update')
                encoded=h._canonical(bad); db.execute('UPDATE estimate_sources SET source_json=?,source_sha256=?',(encoded,h._digest(encoded)))
                db.execute(h.SOURCE_UPDATE_SQL)
            with self.assertRaises(h.HistoryError) as ctx: h.get_estimate(clone,saved['id'])
            self.assertEqual(ctx.exception.code,'corrupt_record')
    def test_source_hash_corruption_and_noncanonical_json_are_rejected_without_disclosure(self):
        saved=h.save_boq_estimate(self.db,boq(),idempotency_key='source-key-0001')
        with sqlite3.connect(self.db) as db:
            db.execute('DROP TRIGGER estimate_sources_no_update')
            db.execute("UPDATE estimate_sources SET source_sha256='DO-NOT-LOG'")
            db.execute(h.SOURCE_UPDATE_SQL)
        for operation in (lambda:h.get_estimate(self.db,saved['id']),lambda:h.list_estimates(self.db),lambda:h.save_boq_estimate(self.db,boq(),idempotency_key='source-key-0001')):
            with self.assertRaises(h.HistoryError) as ctx: operation()
            self.assertEqual(ctx.exception.code,'corrupt_record')
        with sqlite3.connect(self.db) as db:
            db.execute('DROP TRIGGER estimate_sources_no_update')
            encoded=json.dumps(saved['source'])
            db.execute('UPDATE estimate_sources SET source_json=?,source_sha256=?',(encoded,h._digest(encoded)))
            db.execute(h.SOURCE_UPDATE_SQL)
        with self.assertRaises(h.HistoryError) as ctx: h.get_estimate(self.db,saved['id'])
        self.assertEqual(ctx.exception.code,'corrupt_record')
    def test_migration_failure_rolls_back_schema_and_records(self):
        from unittest.mock import patch
        self.legacy(); before=self.db.read_bytes()
        with patch.object(h,'SOURCE_UPDATE_SQL','INTENTIONALLY INVALID SQL'):
            with self.assertRaises(h.HistoryError) as ctx: h.migrate_history(self.db)
        self.assertEqual(ctx.exception.code,'database_unavailable'); self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual(h.migrate_history(self.db),{'version':2,'migrated':True})
    def test_malformed_legacy_request_and_key_rejected_before_any_write(self):
        from unittest.mock import patch
        for field,value in [('lines',[None]),('lines',[]),('prices',[None]),('options',{'profit_pct':'101'}),('options',{'tax_pct':'2'}),('idempotency_key','invalid!')]:
            with self.subTest(field=field,value=value):
                if self.db.exists(): self.db.unlink()
                saved=self.legacy()
                with sqlite3.connect(self.db) as db:
                    db.execute('DROP TRIGGER estimates_no_update')
                    if field=='idempotency_key': db.execute('UPDATE estimates SET idempotency_key=?',(value,))
                    else:
                        data=deepcopy(saved['request']); data[field]=value; encoded=h._canonical(data)
                        db.execute('UPDATE estimates SET request_json=?, request_sha256=?',(encoded,h._digest(encoded)))
                    db.execute(h.UPDATE_SQL)
                before=self.db.read_bytes()
                with patch('bot.laptop.factory.costing._calculate',side_effect=AssertionError('no arithmetic during migration')):
                    with self.assertRaises(h.HistoryError) as ctx: h.migrate_history(self.db)
                self.assertEqual(ctx.exception.code,'corrupt_record'); self.assertEqual(self.db.read_bytes(),before)
    def test_failure_after_both_inserts_rolls_back_both_tables(self):
        from unittest.mock import patch
        h.list_estimates(self.db)
        with patch.object(h,'_with_source',side_effect=h.HistoryError('corrupt_record')):
            with self.assertRaises(h.HistoryError): h.save_boq_estimate(self.db,boq(),idempotency_key='source-key-0001')
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM estimates').fetchone()[0],0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM estimate_sources').fetchone()[0],0)
    def test_cli_fixed_actions_reject_caller_source_report(self):
        def cli(payload): return subprocess.run(['python3',str(ROOT/'bot/laptop/factory/estimate_history.py'),'--db',str(self.db)],input=json.dumps(payload),capture_output=True,text=True)
        saved=cli({'action':'save_boq','boq':boq(),'idempotency_key':'source-key-0001'})
        self.assertEqual(saved.returncode,0,saved.stdout+saved.stderr)
        for key in ('source','report','source_sha256'):
            response=cli({'action':'save_boq','boq':boq(),'idempotency_key':'source-key-0001',key:'DO-NOT-LOG'})
            self.assertEqual(json.loads(response.stdout),{'ok':False,'error':'invalid_schema'}); self.assertEqual(response.stderr,'')
        nested=boq(); nested['provenance']={'filename':'DO-NOT-LOG'}
        response=cli({'action':'save_boq','boq':nested,'idempotency_key':'source-key-0001'})
        self.assertFalse(json.loads(response.stdout)['ok']); self.assertNotIn('DO-NOT-LOG',response.stdout+response.stderr)
        self.assertEqual(json.loads(cli({'action':'migrate'}).stdout),{'ok':True,'version':2,'migrated':False})

if __name__=='__main__': unittest.main()
