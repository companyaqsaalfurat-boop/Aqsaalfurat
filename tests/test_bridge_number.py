import io, json, os, sys, unittest
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'bot'))
import bridge


class FakeResp(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *a): return False


class BridgeNumber(unittest.TestCase):
    def run_cmd(self, args):
        seen = {}
        def fake(req, timeout=0):
            seen['url'] = req.full_url
            seen['body'] = json.loads(req.data)
            seen['key'] = req.headers.get('X-pc-key')
            return FakeResp(b'{"ok": true}')
        with mock.patch.dict(os.environ, {'PC_KEY': 'k' * 8, 'OFFICE_URL': 'https://w.example'}), \
                mock.patch('urllib.request.urlopen', fake):
            bridge.number_main(args)
        return seen

    def test_next(self):
        s = self.run_cmd(['next'])
        self.assertEqual(s['url'], 'https://w.example/pc/number')
        self.assertEqual(s['body'], {'action': 'next'})
        self.assertEqual(s['key'], 'k' * 8)

    def test_reserve(self):
        s = self.run_cmd(['reserve', '4', '--subject', 'حزمة', '--tender', 'LMD-18', '--ref', 'r1'])
        self.assertEqual(s['body'], {'action': 'reserve', 'count': 4, 'subject': 'حزمة',
                                     'tender_number': 'LMD-18', 'ref': 'r1'})

    def test_seed_and_log(self):
        self.assertEqual(self.run_cmd(['seed', '243', '--skip', '250,251'])['body'],
                         {'action': 'seed', 'next_number': 243, 'skipped': [250, 251]})
        self.assertEqual(self.run_cmd(['log', '5'])['body'], {'action': 'log', 'limit': 5})

    def test_bad_usage_exits(self):
        with self.assertRaises(SystemExit):
            bridge.number_main([])
        with self.assertRaises(SystemExit):
            bridge.number_main(['seed'])


if __name__ == '__main__':
    unittest.main()
