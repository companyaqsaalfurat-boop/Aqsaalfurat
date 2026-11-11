import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
FACTORY = ROOT / 'bot/laptop/factory'
sys.path.insert(0, str(FACTORY))
sys.path.insert(0, str(ROOT / 'tests'))
from engine import recipe_store as rs  # noqa: E402
from test_lmd_tender import SAMPLE  # noqa: E402

spec = importlib.util.spec_from_file_location('tender_engine', FACTORY / 'tender_engine.py')
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)

CASES = json.loads((ROOT / 'tests/fixtures/recipe_cases.json').read_text(encoding='utf-8'))
GOOD = next(c['recipe'] for c in CASES if c['name'] == 'good')
DOC = 'شركة غاز الشمال\nدعوة لتقديم عطاء: كنس وتنظيف المواقع\nرقم المناقصة: 8/2026\nمدة نفاذ العطاء 120 يوم\n'


def variant(rid, name, entity, term):
    r = json.loads(json.dumps(GOOD))
    r.update(recipe_id=rid, name=name, entity=entity)
    r['recognition'] = {'all_of': [term], 'any_of': [], 'min_any': 0}
    return r


class ClassifyLocal(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.dir = Path(self.temp.name) / 'recipes'
        self.dir.mkdir()
        for rid, name, entity, term in [('gas-north', 'غاز الشمال كنس', 'شركة غاز الشمال', 'شركة غاز الشمال'),
                                        ('marmar', 'المرمر', 'معهد التدريب النفطي', 'معهد التدريب النفطي')]:
            rs.propose(variant(rid, name, entity, term), self.dir)
            rs.approve(rid, 'حارث', self.dir)
        self.source = Path(self.temp.name) / 't.pdf'
        self.source.write_bytes(b'%PDF-1.4\nsynthetic')

    def tearDown(self):
        self.temp.cleanup()

    def run_classify(self, pages):
        with patch.object(engine, '_read_pages', return_value=pages):
            return engine.classify(self.source, directory=self.dir)

    def test_three_known_forms_classified_without_network_or_ai(self):
        with patch.object(engine, '_read_pages', return_value=[SAMPLE]), \
                patch('socket.socket', side_effect=AssertionError('network')):
            lmd = engine.classify(self.source, directory=self.dir)
        gas = self.run_classify([DOC])
        marmar = self.run_classify(['معهد التدريب النفطي\nمناقصة 3/2026 تأهيل'])
        self.assertEqual([lmd['recipe_id'], gas['recipe_id'], marmar['recipe_id']], ['lmd', 'gas-north', 'marmar'])
        for r in (lmd, gas, marmar):
            self.assertEqual(r['classified_by'], 'rules')
            self.assertIsNone(r['next_step'])
            self.assertEqual(r['cost']['estimated_cost_micros'], 0)
            self.assertFalse(r['authorized_to_build'])
            self.assertNotIn('first_page_text', r)

    def test_unknown_returns_only_first_page_text_for_haiku(self):
        first = 'جهة مجهولة تماماً دعوة لتقديم عطاء اعمال صيانة ' * 400
        r = self.run_classify([first, 'الصفحة الثانية ' * 300])
        self.assertEqual(r['next_step'], 'ai_classify')
        self.assertIsNone(r['recipe_id'])
        self.assertEqual(len(r['first_page_text']), engine.FIRST_PAGE_CHARS)
        self.assertNotIn('الصفحة الثانية', r['first_page_text'])

    def test_scanned_first_page_needs_ocr_not_ai(self):
        r = self.run_classify(['', 'نص بالصفحة الثانية فقط ' * 20])
        self.assertEqual(r['next_step'], 'ocr_required_before_ai_classify')
        self.assertIsNone(r['first_page_text'])

    def test_refuses_non_pdf_symlink_and_digest_mismatch(self):
        self.source.write_bytes(b'not pdf')
        with self.assertRaisesRegex(ValueError, 'invalid_pdf'):
            engine.classify(self.source, directory=self.dir)
        self.source.write_bytes(b'%PDF-1.4\nx')
        with self.assertRaisesRegex(ValueError, 'source_digest_mismatch'):
            engine.classify(self.source, expected_sha256='0' * 64, directory=self.dir)
        link = Path(self.temp.name) / 'l.pdf'
        link.symlink_to(self.source)
        with self.assertRaisesRegex(ValueError, 'source_not_regular_file'):
            engine.classify(link, directory=self.dir)

    def test_read_failure_is_an_error(self):
        with patch.object(engine, '_read_pages', side_effect=RuntimeError('x')):
            with self.assertRaisesRegex(ValueError, 'pdf_read_failed'):
                engine.classify(self.source, directory=self.dir)


if __name__ == '__main__':
    unittest.main()
