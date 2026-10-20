import json
from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import sqlite3
import os
import subprocess
import sys
import tempfile
import unittest

from bot.laptop.factory import price_catalogue as cat

SCRIPT = Path(__file__).resolve().parents[1] / 'bot/laptop/factory/price_catalogue.py'


class CatalogueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = Path(self.temp.name) / 'local-catalogue.sqlite'
        self.price = dict(id='sample-price-1', material_id='fictional-rod', unit='kg', currency='IQD',
                          amount='125', source='fictional test quote #A', observed_on='2026-10-19',
                          location='fictional location', kind='owner_reference', verification='unverified')
        self.proposal = dict(schemaVersion=1, price=self.price)

    def test_propose_review_and_immutable_replay(self):
        first = cat.propose(self.db, self.proposal, idempotency_key='proposal-001')
        self.assertEqual(first['state'], 'proposed_unreviewed')
        self.assertEqual(first['usage'], 'never_automatic_costing_input')
        self.assertEqual(first, cat.propose(self.db, self.proposal, idempotency_key='proposal-001'))
        review = dict(proposal_id=first['id'], proposal_sha256=first['payload_sha256'],
                      decision='marked_reviewed', reviewer_reference='test-only:harith',
                      review_reference='test-only:review-1', note='fictional example only')
        reviewed = cat.record_review(self.db, review, idempotency_key='review-001')
        self.assertEqual(reviewed['state'], 'review_recorded_identity_unverified')
        self.assertEqual(reviewed, cat.record_review(self.db, review, idempotency_key='review-001'))
        self.assertEqual(cat.get(self.db, first['id'])['review'], reviewed)
        self.assertEqual(cat.list_records(self.db)[0]['id'], first['id'])
        self.assertEqual(len(cat.events(self.db, first['id'])), 2)
        before = self.db.read_bytes()
        cat.get(self.db, first['id'])
        self.assertEqual(before, self.db.read_bytes())

    def test_idempotency_conflict_stale_hash_and_one_review_only(self):
        p = cat.propose(self.db, self.proposal, idempotency_key='proposal-001')
        with self.assertRaisesRegex(cat.CatalogueError, '^idempotency_conflict$'):
            cat.propose(self.db, dict(self.proposal, price=dict(self.price, amount='126')),
                        idempotency_key='proposal-001')
        base = dict(proposal_id=p['id'], proposal_sha256=p['payload_sha256'], decision='needs_correction',
                    reviewer_reference='test-only:harith', review_reference='test-only:2', note='fictional')
        with self.assertRaisesRegex(cat.CatalogueError, '^stale_proposal$'):
            cat.record_review(self.db, dict(base, proposal_sha256='0'*64), idempotency_key='review-001')
        cat.record_review(self.db, base, idempotency_key='review-001')
        with self.assertRaisesRegex(cat.CatalogueError, '^idempotency_conflict$'):
            cat.record_review(self.db, dict(base, note='changed'), idempotency_key='review-001')
        with self.assertRaisesRegex(cat.CatalogueError, '^already_reviewed$'):
            cat.record_review(self.db, dict(base, review_reference='test-only:3'), idempotency_key='review-002')
        second = cat.propose(self.db, dict(self.proposal, price=dict(self.price, id='sample-price-2')),
                             idempotency_key='proposal-002')
        with self.assertRaisesRegex(cat.CatalogueError, '^review_reference_conflict$'):
            cat.record_review(self.db, dict(base, proposal_id=second['id'],
                    proposal_sha256=second['payload_sha256']), idempotency_key='review-003')

    def test_version_correction_preserves_previous(self):
        p = cat.propose(self.db, self.proposal, idempotency_key='proposal-001')
        newer = cat.propose(self.db, dict(schemaVersion=1, price=dict(self.price, amount='126'),
                                          supersedes=p['id']), idempotency_key='proposal-002')
        self.assertEqual(newer['supersedes'], p['id'])
        self.assertEqual(cat.get(self.db, p['id'])['price']['amount'], '125')
        with self.assertRaisesRegex(cat.CatalogueError, '^invalid_supersedes$'):
            cat.propose(self.db, dict(schemaVersion=1, price=dict(self.price, unit='ton'),
                                      supersedes=p['id']), idempotency_key='proposal-003')

    def test_invalid_provenance_and_untrusted_review_identity(self):
        for price in (dict(self.price, source=''), dict(self.price, amount='1e3'),
                      dict(self.price, observed_on='2030-01-01'), dict(self.price, unit=''),
                      dict(self.price, verified_by='harith'), dict(self.price, kind='commodity_indicator'),
                      dict(self.price, verification='verified'),
                      {key:value for key,value in self.price.items() if key!='verification'}):
            with self.assertRaisesRegex(cat.CatalogueError, '^invalid_proposal$'):
                cat.propose(self.db, dict(schemaVersion=1, price=price), idempotency_key='proposal-001')
        self.assertFalse(self.db.exists())
        with self.assertRaisesRegex(cat.CatalogueError, '^invalid_proposal$'):
            cat.propose(self.db, dict(schemaVersion=1, price=dict(self.price, source='\ud800')),
                        idempotency_key='proposal-001')
        p = cat.propose(self.db, self.proposal, idempotency_key='proposal-001')
        with self.assertRaisesRegex(cat.CatalogueError, '^invalid_review$'):
            cat.record_review(self.db, dict(proposal_id=p['id'], proposal_sha256=p['payload_sha256'],
                                            decision='approve_bid', reviewer_reference='harith',
                                            review_reference='x', note=''), idempotency_key='review-001')

    def test_read_only_fail_closed_unknown_db_and_tamper(self):
        with self.assertRaisesRegex(cat.CatalogueError, '^not_found$'):
            cat.list_records(self.db)
        self.assertFalse(self.db.exists())
        p = cat.propose(self.db, self.proposal, idempotency_key='proposal-001')
        with sqlite3.connect(self.db) as db:
            db.execute('DROP TRIGGER proposals_no_update')
            db.execute('UPDATE proposals SET payload_sha256 = ? WHERE id = ?', ('0'*64, p['id']))
        with self.assertRaisesRegex(cat.CatalogueError, '^(unknown_database|corrupt_record)$'):
            cat.get(self.db, p['id'])

    def test_cli_bounded_strict_no_echo_and_no_price_usage(self):
        cmd = [sys.executable, str(SCRIPT), '--db', str(self.db)]
        proc = subprocess.run(cmd, input=json.dumps(dict(action='propose', proposal=self.proposal,
                              idempotency_key='proposal-001')), text=True, capture_output=True, timeout=10)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn('never_automatic_costing_input', proc.stdout)
        for raw in ('{"action":"list","action":"get"}', json.dumps(dict(action='calculate', secret='private-data'))):
            fail = subprocess.run(cmd, input=raw, text=True, capture_output=True, timeout=10)
            self.assertEqual(fail.returncode, 1)
            self.assertNotIn('private-data', fail.stdout+fail.stderr)
        self.assertFalse(hasattr(cat, 'as_costing_price'))

    def test_existing_empty_foreign_and_symlink_database_are_not_overwritten(self):
        self.db.write_bytes(b'')
        self.db.chmod(0o600)
        with self.assertRaisesRegex(cat.CatalogueError, '^unknown_database$'):
            cat.propose(self.db, self.proposal, idempotency_key='proposal-001')
        self.assertEqual(self.db.read_bytes(), b'')
        self.db.write_bytes(b'foreign, not SQLite')
        with self.assertRaisesRegex(cat.CatalogueError, '^unknown_database$'):
            cat.propose(self.db, self.proposal, idempotency_key='proposal-001')
        link = Path(self.temp.name)/'link.sqlite'
        link.symlink_to(self.db)
        with self.assertRaisesRegex(cat.CatalogueError, '^invalid_database_path$'):
            cat.list_records(link)

    def test_concurrent_same_key_after_initialization_has_one_event(self):
        cat.propose(self.db, self.proposal, idempotency_key='initial-001')
        with ThreadPoolExecutor(max_workers=6) as pool:
            results=list(pool.map(lambda _:cat.propose(self.db,self.proposal,idempotency_key='concurrent-001'), range(6)))
        self.assertEqual(len({result['id'] for result in results}),1)
        self.assertEqual(len(cat.list_records(self.db)),2)

    def test_existing_db_requires_private_mode_and_no_automatic_chmod(self):
        cat.propose(self.db,self.proposal,idempotency_key='proposal-001')
        if os.name!='posix':self.skipTest('POSIX file mode check')
        self.db.chmod(0o644)
        with self.assertRaisesRegex(cat.CatalogueError,'^invalid_database_path$'):
            cat.list_records(self.db)
        with self.assertRaisesRegex(cat.CatalogueError,'^invalid_database_path$'):
            cat.propose(self.db,self.proposal,idempotency_key='proposal-002')
        self.assertEqual(self.db.stat().st_mode & 0o777,0o644)

    def test_review_link_to_proposal_hash_is_checked_on_get(self):
        p=cat.propose(self.db,self.proposal,idempotency_key='proposal-001')
        review=dict(proposal_id=p['id'],proposal_sha256=p['payload_sha256'],decision='marked_reviewed',
                    reviewer_reference='test-only:harith',review_reference='test-only:review',note='fictional')
        cat.record_review(self.db,review,idempotency_key='review-001')
        bad=dict(review,proposal_sha256='0'*64)
        payload=json.dumps(bad,sort_keys=True,separators=(',',':'),ensure_ascii=False)
        with sqlite3.connect(self.db) as db:
            db.execute('DROP TRIGGER reviews_no_update')
            db.execute('UPDATE reviews SET payload_json=?,payload_sha256=?,proposal_sha256=?',
                       (payload,hashlib.sha256(payload.encode()).hexdigest(),'0'*64))
            db.execute(cat.TRIGGERS[2])
        with self.assertRaisesRegex(cat.CatalogueError,'^corrupt_record$'):
            cat.get(self.db,p['id'])

    def test_failed_initial_transaction_leaves_unknown_private_file_without_overwriting(self):
        candidate=dict(self.proposal,supersedes='00000000-0000-4000-8000-000000000000')
        with self.assertRaisesRegex(cat.CatalogueError,'^invalid_supersedes$'):
            cat.propose(self.db,candidate,idempotency_key='proposal-001')
        self.assertTrue(self.db.exists())
        before=self.db.read_bytes()
        with self.assertRaisesRegex(cat.CatalogueError,'^unknown_database$'):
            cat.propose(self.db,self.proposal,idempotency_key='proposal-002')
        self.assertEqual(before,self.db.read_bytes())


if __name__ == '__main__':
    unittest.main()
