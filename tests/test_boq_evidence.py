import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from bot.laptop.factory import boq_evidence, estimate_history

ROOT = Path(__file__).resolve().parents[1]
CSV = 'id,material_id,unit,quantity\nA,steel,kg,2\n'


class BoqEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Path(self.tmp.name) / 'drafts.sqlite'
        self.payload = dict(schemaVersion=1, as_of='2026-10-20', filename='quantities.csv', csv=CSV)
        self.record = estimate_history.save_boq_estimate(self.db, self.payload, idempotency_key='source-check-001')

    def query(self, **kwargs):
        return dict(estimate_id=self.record['id'], filename='quantities.csv', csv=CSV, **kwargs)

    def test_exact_bytes_and_name_match_without_writing_or_recalculating(self):
        before = self.db.read_bytes()
        report = boq_evidence.verify_boq(self.db, self.query())
        self.assertEqual(report, dict(schemaVersion=1, scope='byte_match_to_recorded_draft_source_only', matches=True))
        self.assertEqual(self.db.read_bytes(), before)
        for candidate in (dict(self.query(), csv='\ufeff'+CSV), dict(self.query(), filename='other.csv'),
                          dict(self.query(), csv=CSV.replace('2\n','2.0\n'))):
            self.assertFalse(boq_evidence.verify_boq(self.db, candidate)['matches'])

    def test_plain_draft_unknown_id_and_missing_db_fail_closed(self):
        plain = estimate_history.save_estimate(Path(self.tmp.name)/'plain.sqlite', self.record['request'], idempotency_key='plain-draft-001')
        with self.assertRaisesRegex(boq_evidence.EvidenceError, '^source_unavailable$'):
            boq_evidence.verify_boq(Path(self.tmp.name)/'plain.sqlite', dict(self.query(), estimate_id=plain['id']))
        with self.assertRaisesRegex(boq_evidence.EvidenceError, '^not_found$'):
            boq_evidence.verify_boq(self.db, dict(self.query(), estimate_id='00000000-0000-4000-8000-000000000000'))
        with self.assertRaisesRegex(boq_evidence.EvidenceError, '^not_found$'):
            boq_evidence.verify_boq(Path(self.tmp.name)/'absent.sqlite', self.query())
        self.assertFalse((Path(self.tmp.name)/'absent.sqlite').exists())

    def test_strict_input_and_cli_never_echo_source_or_path(self):
        for query in (dict(self.query(), command='print'), dict(self.query(), csv=42),
                      dict(self.query(), estimate_id='bad'), dict(self.query(), filename='../secret.csv')):
            with self.assertRaisesRegex(boq_evidence.EvidenceError, '^invalid_query$'):
                boq_evidence.verify_boq(self.db, query)
        script = ROOT/'bot/laptop/factory/boq_evidence.py'
        proc = subprocess.run([sys.executable, str(script), '--db', str(self.db)],
                              input=json.dumps(self.query()), text=True, capture_output=True, timeout=10)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(json.loads(proc.stdout)['evidence']['matches'])
        bad = subprocess.run([sys.executable, str(script), '--db', str(self.db)],
                             input=json.dumps(dict(self.query(), csv='private material changed')),
                             text=True, capture_output=True, timeout=10)
        self.assertEqual(bad.returncode, 0)
        self.assertFalse(json.loads(bad.stdout)['evidence']['matches'])
        self.assertNotIn('private material', bad.stdout + bad.stderr)
        malformed = subprocess.run([sys.executable, str(script), '--db', str(self.db)],
                                   input='{"estimate_id":"x","estimate_id":"y"}',
                                   text=True, capture_output=True, timeout=10)
        self.assertEqual(malformed.returncode, 1)
        self.assertEqual(json.loads(malformed.stdout)['error'], 'duplicate_field')

    def test_corrupted_record_is_rejected_and_input_is_bounded(self):
        with self.assertRaisesRegex(boq_evidence.EvidenceError, '^input_too_large$'):
            boq_evidence.verify_boq(self.db, dict(self.query(), csv='x'*(2*1024*1024+1)))
        with sqlite3.connect(self.db) as db:
            db.execute('DROP TRIGGER estimate_sources_no_update')
            db.execute('UPDATE estimate_sources SET source_sha256 = ? WHERE estimate_id = ?', ('0'*64, self.record['id']))
            db.execute(estimate_history.SOURCE_UPDATE_SQL)
        with self.assertRaisesRegex(boq_evidence.EvidenceError, '^corrupt_record$'):
            boq_evidence.verify_boq(self.db, self.query())


if __name__ == '__main__':
    unittest.main()
