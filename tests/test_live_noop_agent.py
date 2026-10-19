"""Harmless agent contract tests: fake transport, temporary SQLite, no devices."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

MODULE = Path(__file__).resolve().parents[1] / 'bot/laptop/live_noop_agent.py'
spec = importlib.util.spec_from_file_location('live_noop_agent', MODULE)
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)

JOB_ID = '11111111-1111-4111-8111-111111111111'
TOKEN = '22222222-2222-4222-8222-222222222222'

def job(**changes):
    value = dict(schemaVersion=1, id=JOB_ID, type='noop', payload={'probe':'connectivity'},
                 leaseToken=TOKEN, leaseUntil=2000000000000)
    return {**value, **changes}

class Transport:
    def __init__(self, jobs=(), failure=None):
        self.jobs, self.failure, self.calls = list(jobs), failure, []
    def call(self, path, body):
        self.calls.append((path, body))
        if path == '/claim':
            return {'ok':True,'job':self.jobs.pop(0)} if self.jobs else None
        if path == '/result' and self.failure:
            raise self.failure
        return {'ok':True,'id':body['id'],'state':'running' if path=='/ack' else 'completed'}

class NoopAgentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'journal.sqlite'
        self.journal = agent.Journal(self.path)
    def tearDown(self):
        self.journal.close()
        self.tmp.cleanup()
    def test_claim_ack_result_are_distinct_and_only_supported_constant_result_is_sent(self):
        transport = Transport([job()])
        status = agent.run_once(transport, self.journal)
        self.assertEqual([p for p, _ in transport.calls], ['/claim','/ack','/result'])
        self.assertEqual(transport.calls[-1][1], dict(schemaVersion=1,id=JOB_ID,leaseToken=TOKEN,ok=True,
                         result={'probe':'connectivity','agent':'aqsa-noop-v1'}))
        self.assertEqual(status['state'], 'confirmed')
        self.assertEqual(self.journal.execution_count(JOB_ID), 1)
    def test_unsupported_operation_or_injected_payload_never_gets_acknowledged(self):
        for value in [job(type='print'), job(payload={'probe':'connectivity','command':'anything'}),
                      job(schemaVersion=2), job(id='../file'), job(leaseToken='bad')]:
            transport = Transport([value])
            with self.assertRaises(agent.ProtocolError):
                agent.run_once(transport, self.journal)
            self.assertEqual([p for p,_ in transport.calls], ['/claim'])
    def test_unacknowledged_result_survives_restart_and_retries_before_next_claim(self):
        transport = Transport([job()], agent.TransportError(503))
        self.assertEqual(agent.run_once(transport,self.journal)['state'], 'pending')
        self.journal.close()
        self.journal = agent.Journal(self.path)
        recovered = Transport()
        agent.run_once(recovered,self.journal)
        self.assertEqual([p for p,_ in recovered.calls], ['/result','/claim'])
        self.assertEqual(self.journal.execution_count(JOB_ID),1)
        self.assertEqual(self.journal.pending(),[])
    def test_reclaimed_job_reuses_durable_result_without_executing_twice(self):
        transport=Transport([job()],agent.TransportError(409))
        self.assertEqual(agent.run_once(transport,self.journal)['state'],'stale')
        second=Transport([job(leaseToken='33333333-3333-4333-8333-333333333333')])
        self.assertEqual(agent.run_once(second,self.journal)['state'],'confirmed')
        self.assertEqual(self.journal.execution_count(JOB_ID),1)
        self.assertEqual(second.calls[-1][1]['leaseToken'],'33333333-3333-4333-8333-333333333333')
    def test_bad_ack_or_result_response_is_never_confirmed(self):
        for fail_path in ['/ack','/result']:
            class BadTransport(Transport):
                def call(self,path,body):
                    out=super().call(path,body)
                    return {'ok':False} if path==fail_path else out
            with self.assertRaises(agent.ProtocolError):
                agent.run_once(BadTransport([job()]),self.journal)
    def test_transport_rejects_insecure_hosts_credentials_and_short_tokens(self):
        # Construct the dummy userinfo case so source secret scanners do not
        # mistake this deliberately invalid test input for a stored credential.
        userinfo_endpoint = 'https://' + 'a:b' + '@office.example'
        for endpoint in ['http://office.example',userinfo_endpoint,
                         'https://office.example/path','https://office.example?key=x',
                         'https://office.example/#fragment','file:///tmp/x']:
            with self.assertRaises(ValueError):
                agent.HttpTransport(endpoint,'a'*40)
        with self.assertRaises(ValueError):
            agent.HttpTransport('https://office.example','short')
        agent.HttpTransport('http://127.0.0.1:8788','a'*40)
        agent.HttpTransport('https://office.example','a'*40)
    def test_device_token_never_follows_an_http_redirect(self):
        with self.assertRaises(agent.ProtocolError):
            agent.NoRedirect().redirect_request(None,None,302,'redirect',{},'http://other.example')
    def test_ok_alone_wrong_identity_or_wrong_state_is_not_execution_confirmation(self):
        for value in [{'ok':True},{'ok':True,'id':JOB_ID,'state':'queued'},
                      {'ok':True,'id':TOKEN,'state':'completed'}]:
            class WrongReceipt(Transport):
                def call(self,path,body):
                    result=super().call(path,body)
                    return value if path=='/result' else result
            with self.assertRaises(agent.ProtocolError):
                agent.run_once(WrongReceipt([job()]),self.journal)

if __name__ == '__main__':
    unittest.main()
