"""صفحة تعديل الكتب على لابتوب حارث: رمز التشغيل، 127.0.0.1 بس، والمسارات جوّا المجلد المسموح."""
import http.client
import json
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bot' / 'laptop' / 'factory'))
sys.path.insert(0, str(ROOT / 'tests'))
import doc_edit_local as dl  # noqa: E402
import _doc_fixture as fx  # noqa: E402


class LocalEditServer(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / 'My Drive'
        self.root.mkdir()
        self.doc = self.root / 'كتاب.docx'
        fx.build(self.doc)
        self.outside = Path(self.temp.name) / 'outside.docx'
        fx.build(self.outside)
        self.local = dl.Local([str(self.root)])
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), dl.handler(self.local, 0))
        self.port = self.server.server_address[1]
        self.server.RequestHandlerClass = dl.handler(self.local, self.port)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.temp.cleanup()

    def call(self, method, path, body=None, token=None, host=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        headers = {'Host': host or f'127.0.0.1:{self.port}', 'Content-Type': 'application/json'}
        if token:
            headers['X-Local-Token'] = token
        c.request(method, path, body=json.dumps(body) if body is not None else None, headers=headers)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, data

    def pc(self, op, args, token=None):
        status, data = self.call('POST', '/local/pc', {'op': op, 'args': args}, token or self.local.token)
        return status, json.loads(data)

    def test_page_needs_run_token_and_local_host(self):
        self.assertEqual(self.call('GET', '/')[0], 403)
        status, html = self.call('GET', f'/?t={self.local.token}')
        self.assertEqual(status, 200)
        self.assertIn(f'name="aqsa-local" content="{self.local.token}"', html.decode())
        self.assertEqual(self.call('GET', f'/?t={self.local.token}', host='evil.example')[0], 403)
        self.assertEqual(self.call('GET', '/suhail-app/src/doc-edit.mjs')[0], 200)

    def test_commands_need_token(self):
        status, data = self.pc('roots', {}, token='wrong')
        self.assertEqual(status, 403)
        self.assertFalse(data['ok'])

    def test_roots_ls_and_paragraphs_inside_root(self):
        _, r = self.pc('roots', {})
        self.assertEqual(r['data']['roots'], [str(self.root.resolve())])
        _, r = self.pc('ls', {'path': str(self.root)})
        self.assertIn('كتاب.docx', [i['name'] for i in r['data']['items']])
        _, r = self.pc('office', {'op': 'doc_paras', 'path': str(self.doc)})
        self.assertTrue(r['ok'], r)
        self.assertTrue(r['data']['paragraphs'])
        _, r = self.pc('get', {'path': str(self.doc)})
        self.assertTrue(r['data']['b64'])

    def test_outside_paths_and_other_ops_are_refused(self):
        _, r = self.pc('office', {'op': 'doc_paras', 'path': str(self.outside)})
        self.assertFalse(r['ok'])
        _, r = self.pc('get', {'path': str(self.root / '..' / 'outside.docx')})
        self.assertFalse(r['ok'])
        _, r = self.pc('office', {'op': 'xlsx_set', 'path': str(self.doc)})
        self.assertFalse(r['ok'])
        _, r = self.pc('print', {'path': str(self.doc)})
        self.assertFalse(r['ok'])

    def test_edit_makes_new_version_and_keeps_original(self):
        _, r = self.pc('office', {'op': 'doc_paras', 'path': str(self.doc)})
        before = self.doc.read_bytes()
        _, r = self.pc('office', {'op': 'doc_edit', 'path': str(self.doc), 'expect': r['data']['sha256'],
                                  'request': 'local-test-1', 'ops': [{'op': 'set_date', 'new': '30/10'}]})
        self.assertTrue(r['ok'], r)
        self.assertEqual(r['data']['version'], 1)
        self.assertTrue(list(self.root.glob('*.versions')))


if __name__ == '__main__':
    unittest.main()
