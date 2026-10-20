"""Real local CLI chain: synthetic CSV -> Decimal -> durable draft, no devices."""
import json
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

if __name__ == '__main__':
    unittest.main()
