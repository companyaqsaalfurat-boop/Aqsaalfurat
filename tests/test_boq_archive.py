import hashlib
import json
import os
from pathlib import Path
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from bot.laptop.factory import boq_archive, estimate_history

CSV = 'id,material_id,unit,quantity\nA,steel,kg,2\n'


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.db, self.archive = root/'estimates.sqlite', root/'archive'
        self.archive.mkdir(mode=0o700)
        self.payload = dict(schemaVersion=1, as_of='2026-10-20', filename='schedule.csv', csv=CSV)
        self.record = estimate_history.save_boq_estimate(self.db, self.payload, idempotency_key='archive-test-001')
        self.query = dict(estimate_id=self.record['id'], filename='schedule.csv', csv=CSV)

    def test_save_exact_source_immutable_and_read_verify(self):
        db_before = self.db.read_bytes()
        result = boq_archive.archive_boq(self.db, self.archive, self.query)
        self.assertEqual(result['status'], 'archived')
        self.assertEqual(result['sha256'], hashlib.sha256(CSV.encode()).hexdigest())
        target = self.archive/(self.record['id']+'.csv')
        self.assertEqual(target.read_bytes(), CSV.encode())
        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o600)
        self.assertEqual(boq_archive.verify_archive(self.db, self.archive, self.record['id'])['status'], 'verified')
        self.assertEqual(boq_archive.archive_boq(self.db, self.archive, self.query)['status'], 'already_archived')
        self.assertEqual(self.db.read_bytes(), db_before)
        self.assertEqual(list(self.archive.iterdir()), [target])

    def test_source_mismatch_and_missing_or_untrusted_root_never_write(self):
        for query in (dict(self.query, csv='\ufeff'+CSV), dict(self.query, filename='wrong.csv')):
            with self.assertRaisesRegex(boq_archive.ArchiveError, '^source_mismatch$'):
                boq_archive.archive_boq(self.db, self.archive, query)
        self.assertEqual(list(self.archive.iterdir()), [])
        open_root = Path(self.temp.name)/'public'
        open_root.mkdir(mode=0o777)
        open_root.chmod(0o755)
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^invalid_archive_directory$'):
            boq_archive.archive_boq(self.db, open_root, self.query)
        linked = Path(self.temp.name)/'linked'
        linked.symlink_to(self.archive, target_is_directory=True)
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^invalid_archive_directory$'):
            boq_archive.archive_boq(self.db, linked, self.query)
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^invalid_archive_directory$'):
            boq_archive.archive_boq(self.db, self.archive/'..'/'archive', self.query)
        self.assertEqual(list(self.archive.iterdir()), [])

    def test_existing_tampered_blob_is_never_overwritten(self):
        target = self.archive/(self.record['id']+'.csv')
        target.write_bytes(b'tampered')
        before = target.read_bytes()
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^archive_conflict$'):
            boq_archive.archive_boq(self.db, self.archive, self.query)
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^archive_conflict$'):
            boq_archive.verify_archive(self.db, self.archive, self.record['id'])
        self.assertEqual(target.read_bytes(), before)
        target.unlink()
        target.symlink_to(self.db)
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^archive_conflict$'):
            boq_archive.archive_boq(self.db, self.archive, self.query)
        self.assertEqual(target.resolve(), self.db)

    def test_concurrent_same_source_reuses_one_blob(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _: boq_archive.archive_boq(self.db, self.archive, self.query), range(6)))
        self.assertEqual(sorted(r['status'] for r in results), ['already_archived']*5 + ['archived'])
        self.assertEqual(len(list(self.archive.iterdir())), 1)

    def test_plain_draft_missing_and_corrupt_db_fail_closed(self):
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^archive_missing$'):
            boq_archive.verify_archive(self.db, self.archive, self.record['id'])
        plain_db = Path(self.temp.name)/'plain.sqlite'
        plain = estimate_history.save_estimate(plain_db, self.record['request'], idempotency_key='archive-plain-001')
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^source_unavailable$'):
            boq_archive.verify_archive(plain_db, self.archive, plain['id'])
        with sqlite3.connect(self.db) as db:
            db.execute('DROP TRIGGER estimate_sources_no_update')
            db.execute('UPDATE estimate_sources SET source_sha256 = ? WHERE estimate_id = ?', ('0'*64, self.record['id']))
            db.execute(estimate_history.SOURCE_UPDATE_SQL)
        with self.assertRaisesRegex(boq_archive.ArchiveError, '^corrupt_record$'):
            boq_archive.archive_boq(self.db, self.archive, self.query)
        self.assertEqual(list(self.archive.iterdir()), [])

    def test_failed_publish_cleans_temporary_and_cli_is_sanitized(self):
        with patch.object(boq_archive.os, 'link', side_effect=OSError('private path detail')):
            with self.assertRaisesRegex(boq_archive.ArchiveError, '^archive_unavailable$'):
                boq_archive.archive_boq(self.db, self.archive, self.query)
        self.assertEqual(list(self.archive.iterdir()), [])
        script = Path(boq_archive.__file__)
        save = subprocess.run([sys.executable, str(script), '--db', str(self.db), '--archive', str(self.archive)],
                              input=json.dumps(dict(action='save', **self.query)), text=True,
                              capture_output=True, timeout=10)
        self.assertEqual(save.returncode, 0, save.stderr)
        self.assertEqual(json.loads(save.stdout)['archive']['status'], 'archived')
        verified = subprocess.run([sys.executable, str(script), '--db', str(self.db), '--archive', str(self.archive)],
                                  input=json.dumps(dict(action='verify', estimate_id=self.record['id'])),
                                  text=True, capture_output=True, timeout=10)
        self.assertEqual(verified.returncode, 0, verified.stderr)
        self.assertEqual(json.loads(verified.stdout)['archive']['status'], 'verified')
        bad = subprocess.run([sys.executable, str(script), '--db', str(self.db), '--archive', str(self.archive)],
                             input='{"action":"verify","action":"save"}', text=True,
                             capture_output=True, timeout=10)
        self.assertEqual(bad.returncode, 1)
        self.assertEqual(json.loads(bad.stdout)['error'], 'duplicate_field')
        self.assertNotIn(str(self.db), bad.stdout + bad.stderr)


if __name__ == '__main__':
    unittest.main()
