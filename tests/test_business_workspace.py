import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from bot.laptop.factory import business_workspace, estimate_history

CSV = 'id,material_id,unit,quantity\nA,steel,kg,2\n'


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.db, self.archive = root/'drafts.sqlite', root/'archive'
        self.payload = dict(schemaVersion=1, as_of='2026-10-20', filename='schedule.csv', csv=CSV)
        self.key = 'workspace-001'

    def test_save_archive_and_retry_one_immutable_draft(self):
        self.archive.mkdir(mode=0o700)
        first = business_workspace.save_with_source(self.db, self.archive, self.payload, idempotency_key=self.key)
        self.assertEqual(first['state'], 'draft_archived')
        self.assertEqual((self.archive/(first['estimate_id']+'.csv')).read_bytes(), CSV.encode())
        before = self.db.read_bytes()
        again = business_workspace.save_with_source(self.db, self.archive, self.payload, idempotency_key=self.key)
        self.assertEqual(again['state'], 'draft_archived')
        self.assertEqual(again['estimate_id'], first['estimate_id'])
        self.assertEqual(again['archive_status'], 'already_archived')
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(len(estimate_history.list_estimates(self.db)), 1)

    def test_archive_failure_is_visible_and_recoverable_without_duplicate(self):
        pending = business_workspace.save_with_source(self.db, self.archive, self.payload, idempotency_key=self.key)
        self.assertEqual(pending['state'], 'draft_saved_archive_pending')
        self.assertEqual(pending['archive_error'], 'invalid_archive_directory')
        self.assertEqual(len(estimate_history.list_estimates(self.db)), 1)
        self.archive.mkdir(mode=0o700)
        resumed = business_workspace.save_with_source(self.db, self.archive, self.payload, idempotency_key=self.key)
        self.assertEqual(resumed['state'], 'draft_archived')
        self.assertEqual(resumed['estimate_id'], pending['estimate_id'])
        self.assertEqual(len(estimate_history.list_estimates(self.db)), 1)

    def test_conflicting_retry_does_not_archive_other_source(self):
        self.archive.mkdir(mode=0o700)
        first = business_workspace.save_with_source(self.db, self.archive, self.payload, idempotency_key=self.key)
        with self.assertRaisesRegex(estimate_history.HistoryError, '^idempotency_conflict$'):
            business_workspace.save_with_source(self.db, self.archive,
                dict(self.payload, csv=CSV.replace('2\n', '3\n')), idempotency_key=self.key)
        self.assertEqual((self.archive/(first['estimate_id']+'.csv')).read_bytes(), CSV.encode())

    def test_cli_reports_partial_state_without_echoing_content(self):
        script = Path(business_workspace.__file__)
        proc = subprocess.run([sys.executable, str(script), '--db', str(self.db), '--archive', str(self.archive)],
            input=json.dumps(dict(action='save_with_source', boq=self.payload, idempotency_key=self.key)),
            text=True, capture_output=True, timeout=10)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(json.loads(proc.stdout)['state'], 'draft_saved_archive_pending')
        self.assertNotIn(CSV, proc.stdout+proc.stderr)
        self.assertNotIn(str(self.db), proc.stdout+proc.stderr)

    def test_existing_public_database_rejects_before_saving_or_archiving(self):
        if os.name != 'posix':
            self.skipTest('POSIX mode and owner check')
        estimate_history.save_boq_estimate(self.db, self.payload, idempotency_key='existing-001')
        self.db.chmod(0o644)
        self.archive.mkdir(mode=0o700)
        before = self.db.read_bytes()
        with self.assertRaisesRegex(estimate_history.HistoryError, '^invalid_database_path$'):
            business_workspace.save_with_source(self.db, self.archive, self.payload, idempotency_key=self.key)
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(self.db.stat().st_mode & 0o777, 0o644)
        self.assertEqual(list(self.archive.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
