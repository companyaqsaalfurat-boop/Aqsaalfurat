"""Synthetic local draft history only; no company files or live actions."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
import uuid

from bot.laptop.factory.estimate_history import HistoryError, get_estimate, list_estimates, save_estimate

ROOT = Path(__file__).resolve().parents[1]

def request():
    return json.loads((ROOT / 'tests/fixtures/costing-preview.json').read_text())

class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / 'drafts.sqlite3'
    def tearDown(self):
        self.tmp.cleanup()
    def test_saved_draft_is_recomputed_source_preserved_and_durable(self):
        data = request()
        result = save_estimate(self.db, data, idempotency_key='draft-key-0001')
        self.assertEqual(result['status'], 'draft')
        self.assertEqual(result['report']['estimate_total'], '200')
        self.assertEqual(result['report']['scope'], 'provided_lines_and_explicit_charges_only')
        self.assertEqual(result['request'], data)
        self.assertEqual(result['report']['lines'][0]['price']['source'], data['prices'][0]['source'])
        self.assertEqual(get_estimate(self.db, result['id']), result)
        self.assertRegex(result['created_at'], r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$')
        self.assertEqual(os.stat(self.db).st_mode & 0o777, 0o600)
        for kind in ('request', 'report'):
            encoded = json.dumps(result[kind], ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
            self.assertEqual(result[kind + '_sha256'], hashlib.sha256(encoded).hexdigest())
    def test_mutations_and_missing_prices_do_not_rewrite_snapshot_or_promote_to_final(self):
        data = request(); data['prices'] = []
        result = save_estimate(self.db, data, idempotency_key='draft-key-0001')
        data['lines'][0]['quantity'] = '999'
        result['report']['complete'] = True
        stored = get_estimate(self.db, result['id'])
        self.assertFalse(stored['report']['complete'])
        self.assertIsNone(stored['report']['estimate_total'])
        self.assertEqual(stored['status'], 'draft')
        self.assertEqual(stored['request']['lines'][0]['quantity'], '2')
    def test_canonical_request_idempotency_and_payload_conflict(self):
        data = request()
        first = save_estimate(self.db, data, idempotency_key='draft-key-0001')
        self.assertEqual(save_estimate(self.db, dict(reversed(list(data.items()))), idempotency_key='draft-key-0001'), first)
        data['options']['profit_pct'] = '0.0'  # Same arithmetic still a different explicit payload.
        with self.assertRaises(HistoryError) as context:
            save_estimate(self.db, data, idempotency_key='draft-key-0001')
        self.assertEqual(context.exception.code, 'idempotency_conflict')
        self.assertEqual(get_estimate(self.db, first['id']), first)
    def test_concurrent_idempotent_saves_create_one_immutable_record(self):
        list_estimates(self.db)
        with ThreadPoolExecutor(max_workers=8) as pool:
            saved = list(pool.map(lambda _: save_estimate(self.db, request(), idempotency_key='concurrent-key'), range(16)))
        self.assertEqual(len({item['id'] for item in saved}), 1)
        self.assertEqual(len(list_estimates(self.db)), 1)
    def test_first_open_concurrency_creates_one_record_without_initialization_failures(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            saved = list(pool.map(lambda _: save_estimate(self.db, request(), idempotency_key='new-database-key'), range(24)))
        self.assertEqual(len({item['id'] for item in saved}), 1)
        self.assertEqual(len(list_estimates(self.db)), 1)
    def test_sql_layer_refuses_rewrite_or_deletion_of_saved_drafts(self):
        saved = save_estimate(self.db, request(), idempotency_key='draft-key-0001')
        with sqlite3.connect(self.db) as db:
            for statement in ("UPDATE estimates SET status='draft'", 'DELETE FROM estimates'):
                with self.assertRaises(sqlite3.IntegrityError): db.execute(statement)
        self.assertEqual(get_estimate(self.db, saved['id']), saved)
    def test_foreign_database_permissions_and_corrupt_app_marker_remain_unchanged(self):
        list_estimates(self.db)
        with sqlite3.connect(self.db) as db: db.execute("UPDATE history_meta SET version=99")
        os.chmod(self.db, 0o640)
        before = self.db.read_bytes()
        with self.assertRaises(HistoryError) as context: list_estimates(self.db)
        self.assertEqual(context.exception.code, 'unknown_database')
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(os.stat(self.db).st_mode & 0o777, 0o640)
    def test_oversized_library_request_and_unknown_report_are_not_persisted(self):
        data = request(); data['prices'][0]['source'] = 'x' * (2*1024*1024)
        with self.assertRaises(HistoryError) as context: save_estimate(self.db, data, idempotency_key='draft-key-0001')
        self.assertEqual(context.exception.code, 'input_too_large')
        data = request(); data['report'] = {'estimate_total': '1'}
        with self.assertRaises(HistoryError): save_estimate(self.db, data, idempotency_key='draft-key-0001')
        self.assertFalse(self.db.exists())
    def test_concurrent_conflicting_requests_cannot_overwrite_winner(self):
        list_estimates(self.db)
        def attempt(quantity):
            data = request(); data['lines'][0]['quantity'] = str(quantity)
            try:
                return save_estimate(self.db, data, idempotency_key='conflicting-key')['id']
            except HistoryError as error:
                return error.code
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(attempt, range(1, 9)))
        self.assertEqual(results.count('idempotency_conflict'), 7)
        self.assertEqual(len(list_estimates(self.db)), 1)
    def test_list_is_bounded_summary_only_and_get_rejects_unknown(self):
        for index in range(3):
            save_estimate(self.db, request(), idempotency_key=f'draft-key-{index:04}')
        summaries = list_estimates(self.db, limit=2)
        self.assertEqual(len(summaries), 2)
        self.assertNotIn('request', summaries[0]); self.assertNotIn('report', summaries[0])
        self.assertEqual(summaries[0]['status'], 'draft')
        for limit in (0, 101, True, '1', 1.0):
            with self.assertRaises(HistoryError): list_estimates(self.db, limit=limit)
        with self.assertRaises(HistoryError) as context:
            get_estimate(self.db, '00000000-0000-4000-8000-000000000000')
        self.assertEqual(context.exception.code, 'not_found')
    def test_foreign_database_is_rejected_without_even_changing_file_bytes(self):
        with sqlite3.connect(self.db) as db:
            db.execute('CREATE TABLE company_secrets (private TEXT)')
            db.execute("INSERT INTO company_secrets VALUES ('DO-NOT-LOG')")
        before = self.db.read_bytes()
        for operation in (lambda: list_estimates(self.db), lambda: save_estimate(self.db, request(), idempotency_key='draft-key-0001')):
            with self.assertRaises(HistoryError) as context: operation()
            self.assertEqual(context.exception.code, 'unknown_database')
            self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual({p.name for p in self.db.parent.iterdir()}, {self.db.name})
    def test_invalid_app_schema_or_marker_is_rejected_unchanged(self):
        list_estimates(self.db)
        with sqlite3.connect(self.db) as db: db.execute('CREATE TABLE unexpected (x TEXT)')
        before = self.db.read_bytes()
        with self.assertRaises(HistoryError): list_estimates(self.db)
        self.assertEqual(self.db.read_bytes(), before)
    def test_symlink_and_non_database_files_are_rejected_unchanged(self):
        target = Path(self.tmp.name) / 'target'; target.write_text('private synthetic text')
        self.db.symlink_to(target)
        with self.assertRaises(HistoryError): list_estimates(self.db)
        self.assertEqual(target.read_text(), 'private synthetic text')
        self.db.unlink(); self.db.write_text('private synthetic text')
        with self.assertRaises(HistoryError): list_estimates(self.db)
        self.assertEqual(self.db.read_text(), 'private synthetic text')
    def test_invalid_library_input_cannot_create_database(self):
        for key in ('short', 'a'*81, 'contains spaces', 'ضربات', 100):
            with self.assertRaises(HistoryError): save_estimate(self.db, request(), idempotency_key=key)
        bad = request(); bad['final'] = True
        with self.assertRaises(HistoryError): save_estimate(self.db, bad, idempotency_key='draft-key-0001')
        bad = request(); bad['lines'][0]['quantity'] = float('nan')
        with self.assertRaises(HistoryError): save_estimate(self.db, bad, idempotency_key='draft-key-0001')
        self.assertFalse(self.db.exists())
    def cli(self, raw, *args):
        return subprocess.run(['python3', str(ROOT / 'bot/laptop/factory/estimate_history.py'), *args], input=raw, capture_output=True, text=True, cwd=ROOT)
    def test_explicit_cli_path_save_list_get_roundtrip(self):
        raw = json.dumps(dict(action='save', request=request(), idempotency_key='draft-key-0001'))
        saved = self.cli(raw, '--db', str(self.db))
        self.assertEqual(saved.returncode, 0, saved.stdout + saved.stderr)
        record = json.loads(saved.stdout)['estimate']
        listed = self.cli('{"action":"list"}', '--db', str(self.db))
        self.assertEqual(json.loads(listed.stdout)['estimates'][0]['id'], record['id'])
        detail = self.cli(json.dumps(dict(action='get', estimate_id=record['id'])), '--db', str(self.db))
        self.assertEqual(json.loads(detail.stdout)['estimate'], record)
    def test_corrupt_snapshot_shapes_hashes_and_json_fail_safely_for_list_get_and_replay(self):
        original = save_estimate(self.db, request(), idempotency_key='draft-key-0001')
        canonical = lambda value: json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        damaged_report = deepcopy(original['report']); damaged_report['complete'] = 'DO-NOT-LOG'
        damaged_line = deepcopy(original['report']); damaged_line['lines'][0]['price'] = []
        cases = [('{}', canonical(original['report']), None),
                 (canonical(original['request']), '{}', None),
                 (canonical(original['request']), '{DO-NOT-LOG', None),
                 (canonical(original['request']), canonical(damaged_report), None),
                 (canonical(original['request']), canonical(damaged_line), None),
                 (canonical(original['request']), canonical(original['report']), 'bad-hash')]
        for index, (request_json, report_json, override_hash) in enumerate(cases):
            db_path = Path(self.tmp.name) / f'corrupt-{index}.sqlite3'
            list_estimates(db_path)
            identifier = str(uuid.uuid4())
            with sqlite3.connect(db_path) as db:
                db.execute('INSERT INTO estimates VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                           (identifier, 'corrupt-record-key', original['created_at'], 'draft', request_json, report_json,
                            hashlib.sha256(request_json.encode()).hexdigest(), override_hash or hashlib.sha256(report_json.encode()).hexdigest()))
            for operation in (lambda: list_estimates(db_path), lambda: get_estimate(db_path, identifier)):
                with self.subTest(index=index):
                    with self.assertRaises(HistoryError) as context: operation()
                    self.assertEqual(context.exception.code, 'corrupt_record')
            for payload in ({'action':'list'}, {'action':'get','estimate_id':identifier}):
                result = self.cli(json.dumps(payload), '--db', str(db_path))
                self.assertEqual(result.returncode, 1)
                self.assertEqual(json.loads(result.stdout), {'ok':False,'error':'corrupt_record'})
                self.assertEqual(result.stderr, '')
                self.assertNotIn('DO-NOT-LOG', result.stdout)
        # Replaying an intact request key cannot conceal a damaged saved report.
        db_path = Path(self.tmp.name) / 'corrupt-5.sqlite3'
        with self.assertRaises(HistoryError) as context:
            save_estimate(db_path, request(), idempotency_key='corrupt-record-key')
        self.assertEqual(context.exception.code, 'corrupt_record')
    def test_snapshot_read_does_not_recompute_the_historical_cost_report(self):
        from unittest.mock import patch
        saved = save_estimate(self.db, request(), idempotency_key='draft-key-0001')
        with patch('bot.laptop.factory.estimate_history.estimate', side_effect=AssertionError('must not recompute history')):
            self.assertEqual(get_estimate(self.db, saved['id']), saved)
            self.assertEqual(list_estimates(self.db)[0]['estimate_total'], '200')
    def test_cli_rejects_duplicates_unknown_fields_actions_and_oversize_without_disclosure(self):
        cases = ['{"action":"list","action":"list"}', '{"action":"finalize"}',
                 '{"action":"list","db":"DO-NOT-LOG"}', '{"action":"list","limit":true}',
                 json.dumps(dict(action='save', request=request(), idempotency_key='short')),
                 'x' * (2*1024*1024+1), '{', 'NaN']
        for raw in cases:
            result = self.cli(raw, '--db', str(self.db))
            self.assertEqual(result.returncode, 1)
            self.assertFalse(json.loads(result.stdout)['ok'])
            self.assertNotIn('DO-NOT-LOG', result.stdout + result.stderr)
            self.assertNotIn('Traceback', result.stderr)
            self.assertNotIn(str(self.db), result.stdout + result.stderr)
        self.assertFalse(self.db.exists())
        missing = self.cli('{"action":"list"}')
        self.assertEqual(missing.returncode, 1); self.assertEqual(missing.stderr, '')
        self.assertFalse(json.loads(missing.stdout)['ok'])

if __name__ == '__main__': unittest.main()
