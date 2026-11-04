"""مسودة المصنع: ما ترقّم، ما تحرك الرقم الصادر ولا السجلات، وما تنحط بـ«طلبات» حتى ما تنبني لحالها."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1] / 'bot' / 'laptop' / 'factory'
sys.path.insert(0, str(FACTORY))
import factory  # noqa: E402
import seed  # noqa: E402
import docx_tools  # noqa: E402


class DraftRequest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        seed.create(self.root)
        self.before = Path(self.root, 'الشركات.json').read_bytes()

    def tearDown(self):
        self.tmp.cleanup()

    def run_cmd(self, spec):
        p = os.path.join(self.root, 'spec.json')
        Path(p).write_text(json.dumps(spec, ensure_ascii=False), encoding='utf-8')
        args = type('A', (), {'spec': p, 'data': self.root})
        try:
            return factory.cmd_draft_request(args)
        except factory.JobError as e:
            return {'ok': False, 'errors': [str(e)]}

    def test_draft_request_is_an_unnumbered_reviewable_xlsx(self):
        r = self.run_cmd({'company': 'أقصى الفرات', 'entity': 'كهرباء كركوك', 'number': '4/2099', 'title': 'تجهيز كيبل',
                          'closing': '2099-03-01 12:00', 'ref': 'dec-1'})
        self.assertTrue(r['ok'])
        self.assertEqual((r['numbered'], r['printed'], r['folder']), (False, False, 'مسودات'))
        self.assertIn('items', r['missing'])
        path = Path(self.root, 'مسودات', r['file'])
        self.assertTrue(path.exists())
        job = factory.read_job(str(path))
        self.assertEqual((job['company'], job['number'], job['title']), ('أقصى الفرات', '4/2099', 'تجهيز كيبل'))
        self.assertEqual(job['items'], [])
        self.assertEqual(Path(self.root, 'الشركات.json').read_bytes(), self.before, 'outgoing number untouched')
        self.assertFalse(Path(self.root, 'حالة.json').exists())
        self.assertEqual([f for f in os.listdir(os.path.join(self.root, 'طلبات')) if f.endswith('.xlsx')], [],
                         'nothing in the auto-build folder')
        again = self.run_cmd({'company': 'أقصى الفرات', 'number': '4/2099', 'title': 'تجهيز كيبل'})
        self.assertNotEqual(again['file'], r['file'], 'never overwrites an existing draft')

    def test_company_must_match_exactly_and_unknown_fields_are_refused(self):
        self.assertFalse(self.run_cmd({'company': 'أقصى', 'title': 'x'})['ok'], 'no fuzzy company match')
        self.assertFalse(self.run_cmd({'company': 'أقصى الفرات', 'title': 'x', 'items': [{'name': 'y'}]})['ok'])
        self.assertFalse(self.run_cmd({'company': 'أقصى الفرات', 'title': ''})['ok'])


class UnnumberedLetters(unittest.TestCase):
    def test_counter_enabled_refuses_numbering_here_but_not_drafts(self):
        import os, types
        from unittest import mock
        with mock.patch.dict(os.environ, {'AQSA_OUTGOING_COUNTER_ENABLED': '1'}):
            res = factory.cmd_build(types.SimpleNamespace(data='', job='x', dry=False, draft=False))
            self.assertFalse(res['ok'])
            self.assertEqual(res['errors'], ['الأرقام صارت من العداد؛ ابني من لابتوب حارث'])
            b = factory.Builder(data=None, job={}, draft=True)
            b.company = {'الرقم_التالي': 5}
            with self.assertRaises(factory.JobError):
                b.next_number()
        with mock.patch.dict(os.environ, {'AQSA_OUTGOING_COUNTER_ENABLED': ''}):
            b = factory.Builder(data=None, job={})
            b.company = {'الرقم_التالي': 5}
            self.assertEqual(b.next_number(), 5)

    def test_draft_and_dry_letters_never_take_a_number(self):
        calls = []
        stub = type('T', (), {'proto': {'to': 0, 'subject': 0, 'body': 0, 'closing': 0}})()
        stub.new_document = lambda: (type('D', (), {'save': lambda self, f: None})(), None)
        saved = {k: getattr(docx_tools, k) for k in ('make_para', 'insert_before', 'set_number', 'make_table', 'doc_text')}
        try:
            docx_tools.make_para = lambda *a, **k: None
            docx_tools.insert_before = lambda *a, **k: None
            docx_tools.make_table = lambda *a, **k: None
            docx_tools.doc_text = lambda d: ''
            docx_tools.set_number = lambda d, n: calls.append(n) or True
            for flags in ({'draft': True}, {'dry': True}):
                b = factory.Builder(data=None, job={}, **flags)
                b.tpl, b.to_name = stub, 'جهة'
                b.next_number = lambda: self.fail('a draft must not reserve a number')
                self.assertIsNone(b.letter('x.docx', 'موضوع', [], closing=False))
                self.assertEqual(b.numbers, [])
            self.assertEqual(calls, [factory.DRAFT_MARK, factory.DRAFT_MARK])
        finally:
            for k, v in saved.items():
                setattr(docx_tools, k, v)


if __name__ == '__main__':
    unittest.main()
