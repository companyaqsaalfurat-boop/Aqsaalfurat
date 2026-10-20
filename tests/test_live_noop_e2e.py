"""Real local HTTP + bundled Worker + SQLite + Python agent. No office devices."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('noop', ROOT/'bot/laptop/live_noop_agent.py')
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)

class NoopIntegrationTests(unittest.TestCase):
    def test_lost_result_response_restarts_safely_against_real_worker_and_sqlite(self):
        process = subprocess.Popen(['node','tests/helpers/live-jobs-server.mjs'],cwd=ROOT,
                                   stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        journal = None
        try:
            config = json.loads(process.stdout.readline())
            base = f"http://127.0.0.1:{config['port']}"
            opener = build_opener(ProxyHandler({}))
            def owner(path, body=None):
                request = Request(base+'/live/jobs'+path,headers={'X-Office-Pin':'fixture-owner','Content-Type':'application/json'},
                                  data=json.dumps(body).encode() if body else None)
                with opener.open(request,timeout=10) as response:
                    return json.load(response)
            body = dict(schemaVersion=1,type='noop',payload={'probe':'connectivity'},idempotencyKey='e2e-safe-key-0001')
            created = owner('',body)['job']
            self.assertEqual(created['state'],'queued')
            self.assertEqual(owner('',body)['job']['id'],created['id'])
            class LostResponse(agent.HttpTransport):
                lost = False
                def call(self,path,body):
                    response = super().call(path,body)
                    if path == '/result' and not self.lost:
                        self.lost = True
                        raise agent.TransportError()  # Database committed; network reply lost.
                    return response
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp)/'journal.sqlite'
                journal = agent.Journal(path)
                transport = LostResponse(base,'fixture-only-independent-token-00000001')
                self.assertEqual(agent.run_once(transport,journal)['state'],'pending')
                self.assertEqual(owner('?id='+created['id'])['job']['state'],'completed')
                journal.close()
                journal = agent.Journal(path)
                recovered = agent.HttpTransport(base,'fixture-only-independent-token-00000001')
                self.assertEqual(agent.run_once(recovered,journal)['state'],'idle')
                self.assertEqual(journal.execution_count(created['id']),1)
                self.assertEqual(journal.pending(),[])
                confirmed = owner('?id='+created['id'])['job']
                self.assertEqual(confirmed['result'],{'probe':'connectivity','agent':'aqsa-noop-v1'})
                self.assertEqual(confirmed['attempts'],1)
                self.assertNotIn('leaseToken',confirmed)
                journal.close()
                journal = None
        finally:
            if journal:
                journal.close()
            process.terminate()
            try:
                process.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.communicate()

if __name__ == '__main__':
    unittest.main()
