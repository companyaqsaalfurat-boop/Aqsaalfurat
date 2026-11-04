"""Agent 04 / R5: isolated synthetic-only draft, evidence and rollback checks."""
import copy
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from docx import Document

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bot/laptop/factory'))
from engine import part4, checker


class R5DraftTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='agent4-r5-')
        self.addCleanup(self.tmp.cleanup)
        self.work = Path(self.tmp.name)
        self.out = self.work / 'draft_package'
        self.cfg = {
            'tender_number': 'TEST-R5-1',
            'entity': 'جهة اختبار محلية',
            'project': 'مشروع تجريبي',
            'date': '1/11/2026',
            'validity_days': 30,
            'validity_source': 'ورقة البيانات - بند 19',
            'blank_prices': True,
            'items': [{'no': '1', 'desc': 'مادة افتراضية', 'unit': 'متر', 'qty': 2, 'price': None}],
        }
        self.quotes = {
            'tender_number': 'رقم: TEST-R5-1',
            'entity': 'الجهة: جهة اختبار محلية',
            'project': 'المشروع: مشروع تجريبي',
            'date': 'التاريخ: 1/11/2026',
            'validity_days': 'النفاذ: 30 يوم',
            'validity_source': 'المصدر: ورقة البيانات - بند 19',
            'items': 'جدول الكميات: مادة افتراضية 2 متر',
        }
        self.source = self.work / 'synthetic_source.txt'
        self.source.write_text('\n'.join(self.quotes.values()), encoding='utf-8')
        self.evidence = {
            'schema_version': 'suhail.tender-evidence.v1',
            'tender_ref': 'SYNTHETIC-R5',
            'source': {
                'file_ref': self.source.name,
                'sha256': hashlib.sha256(self.source.read_bytes()).hexdigest(),
            },
            'fields': [
                {'key': key, 'value': (
                    [{k: it[k] for k in ('no', 'desc', 'unit', 'qty')} for it in self.cfg['items']]
                    if key == 'items' else self.cfg[key]),
                 'status': 'extracted',
                 'evidence': [{'page': 1, 'quote': quote, 'source_ref': self.source.name}]}
                for key, quote in self.quotes.items()
            ],
            'warnings': [],
        }
        self.enabled = mock.patch.dict(os.environ, {'SUHAIL_R5_DRAFT_PILOT': '1'})
        self.enabled.start()
        self.addCleanup(self.enabled.stop)

    def produce(self):
        return part4.reviewed_draft(self.cfg, self.evidence, self.source, self.out)

    def test_real_docx_and_independent_submission_block(self):
        result = self.produce()
        self.assertEqual(result['status'], 'draft_requires_human_review')
        self.assertTrue(result['send_blocked'])
        document = Document(result['docx'])
        self.assertTrue(document.tables)
        self.assertIn('مادة افتراضية', part4.docx_text(result['docx']))
        self.assertIn('مسودة اختبار R5', document.sections[0].header.paragraphs[0].text)
        self.assertIn('مسودة اختبار R5', document.paragraphs[0].text)
        audit = checker.check(self.out)
        self.assertFalse(audit['ok'])
        codes = {issue['code'] for issue in audit['errors']}
        self.assertTrue({'r5_approval', 'r5_prices_missing', 'r5_qualification_not_verified'}.issubset(codes))
        self.assertFalse((self.out / 'R5_AUDIT.json').is_dir())
        self.assertEqual(len(list(self.work.glob('.r5-stage-*'))), 0)

    def test_feature_flag_defaults_disabled(self):
        with mock.patch.dict(os.environ, {'SUHAIL_R5_DRAFT_PILOT': '0'}):
            with self.assertRaisesRegex(part4.Part4Refused, 'r5_pilot_disabled'):
                self.produce()
        self.assertFalse(self.out.exists())

    def test_missing_or_conflicting_source_never_generates(self):
        for key in ('validity_days', 'entity', 'items'):
            bad = copy.deepcopy(self.evidence)
            next(f for f in bad['fields'] if f['key'] == key)['status'] = 'missing'
            with self.assertRaisesRegex(part4.Part4Refused, 'r5_evidence_missing_or_conflicting'):
                part4.reviewed_draft(self.cfg, bad, self.source, self.out)
        bad = copy.deepcopy(self.evidence)
        next(f for f in bad['fields'] if f['key'] == 'entity')['value'] = 'جهة ثانية'
        with self.assertRaisesRegex(part4.Part4Refused, 'r5_evidence_missing_or_conflicting'):
            part4.reviewed_draft(self.cfg, bad, self.source, self.out)
        bad = copy.deepcopy(self.evidence)
        next(f for f in bad['fields'] if f['key'] == 'project')['evidence'][0]['quote'] = 'نص غير موجود'
        with self.assertRaisesRegex(part4.Part4Refused, 'r5_evidence_quote_not_in_source'):
            part4.reviewed_draft(self.cfg, bad, self.source, self.out)
        self.source.write_text('تم تعديل المصدر بعد المراجعة', encoding='utf-8')
        with self.assertRaisesRegex(part4.Part4Refused, 'r5_evidence_source_hash_mismatch'):
            self.produce()
        self.assertFalse(self.out.exists())

    def test_pricing_is_never_fabricated_or_silently_authorized(self):
        cfg = copy.deepcopy(self.cfg)
        cfg['blank_prices'] = False
        cfg['items'][0]['price'] = 1000
        with self.assertRaisesRegex(part4.Part4Refused, 'authenticated_pricing_approval'):
            part4.reviewed_draft(cfg, self.evidence, self.source, self.out)
        self.assertFalse(self.out.exists())

    def test_tampering_with_document_and_source_is_detected(self):
        result = self.produce()
        doc = Document(result['docx'])
        doc.add_paragraph('معلومة عدّلت بعد التوليد')
        doc.save(result['docx'])
        self.assertIn('r5_integrity', [e['code'] for e in checker.check(self.out)['errors']])
        (self.out / 'evidence/source.txt').write_text('بيانات مختلفة', encoding='utf-8')
        integrity = [e['code'] for e in checker.check(self.out)['errors']]
        self.assertGreaterEqual(integrity.count('r5_integrity'), 2)

    def test_missing_r5_manifest_cannot_be_passed_as_normal_draft(self):
        self.produce()
        manifest_file = self.out / 'manifest.json'
        manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
        manifest.pop('r5_review')
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding='utf-8')
        codes = {e['code'] for e in checker.check(self.out)['errors']}
        self.assertIn('r5_manifest', codes)
        self.assertIn('r5_approval', codes)

    def test_exception_rolls_back_without_touching_other_archive(self):
        other = self.work / 'old_archive'
        other.mkdir()
        (other / 'unchanged').write_bytes(b'archived data')
        untouched = hashlib.sha256((other / 'unchanged').read_bytes()).hexdigest()
        real_build = part4.build

        def broken_build(*args, **kwargs):
            result = real_build(*args, **kwargs)
            raise OSError('simulated_disk_failure_after_docx')

        with mock.patch.object(part4, 'build', side_effect=broken_build):
            with self.assertRaisesRegex(OSError, 'simulated_disk_failure'):
                self.produce()
        self.assertFalse(self.out.exists())
        self.assertEqual(list(self.work.glob('.r5-stage-*')), [])
        self.assertEqual(hashlib.sha256((other / 'unchanged').read_bytes()).hexdigest(), untouched)

    def test_never_overwrite_existing_destination(self):
        self.out.mkdir()
        (self.out / 'keep.txt').write_text('keep')
        with self.assertRaisesRegex(part4.Part4Refused, 'r5_output_must_not_exist'):
            self.produce()
        self.assertEqual((self.out / 'keep.txt').read_text(), 'keep')


if __name__ == '__main__':
    unittest.main(verbosity=2)
