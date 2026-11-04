"""Regression checks for conservative LMD-17 source/evidence validation."""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
FACTORY=ROOT/'bot/laptop/factory'
sys.path.insert(0,str(FACTORY))
from engine import invitation_audit as audit
import lmd_tender as lmd
spec=importlib.util.spec_from_file_location('audit_tender_engine',FACTORY/'tender_engine.py')
engine=importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class EvidenceAudit(unittest.TestCase):
    def setUp(self):
        self.facts={
            'number':'DI/LMD-17/2026','estimate_stated':4419912500,
            'estimate_from_liquidity':2441500000,'liquidity':1464900000,
            'similar_pct':30,'max_days':60
        }
        self.inv=[
            'دعوة DI/LMD-17/2026',
            '21-1 أ- ضمان العطاء ( غير مطلوب) 21-2',
            'نسبة (5%) من قيمة مبلغ الإحالة. ضمان حسن الأداء',
            'بنسبة ( 5%) من الكلفة التخمينية و سيتم اهمال واستبعاد العطاءات التي لم تقدم التأمينات الأولية',
            'الكلفة التخمينية الإجمالية (4,419,912,500)',
            'سيولة مالية بنسبة 60% (1,464,900,000)',
            'سيتم استبعاد العطاءات التي مدة تجهيزها تتجاوز (60 يوم.'
        ]
        self.offer=['العرض التجاري','خلال (70) يوماً من تاريخ توقيع العقد',
                    'م/ العمل المماثل  مبلغ العقد (830,000,000)']
    def test_conflicting_bid_security_is_supported_by_two_page_refs(self):
        findings=audit.inspect_invitation(self.inv,facts=self.facts,
                                           expected_number='DI/LMD-17/2026')
        security=next(f for f in findings if f['code']=='BID_SECURITY_CONFLICT')
        self.assertEqual([r['page'] for r in security['evidence']],[2,4])
        self.assertTrue(security['requires_human_review'])
    def test_performance_guarantee_not_mistaken_for_bid_security(self):
        pages=[self.inv[1],self.inv[2]]
        codes=[x['code'] for x in audit.inspect_invitation(pages)]
        self.assertNotIn('BID_SECURITY_CONFLICT',codes)
    def test_wrong_invitation_number_referred_with_page(self):
        findings=audit.inspect_invitation(['DI/LMD-17/2026','1-1 اسم ورقم الدعوة المباشرة: DI/DLM-07/2026'],
                                          expected_number='DI/LMD-17/2026')
        self.assertEqual([e['page'] for f in findings if f['code']=='INVITATION_NUMBER_CONFLICT'
                          for e in f['evidence']],[2])
    def test_offer_detects_delivery_violation_and_similar_work_gap(self):
        result=audit.compare_offer(self.inv,self.offer,self.facts)
        codes={x['code'] for x in result['findings']}
        self.assertTrue({'DELIVERY_EXCEEDS_LIMIT','SIMILAR_WORK_EVIDENCE_INSUFFICIENT',
                         'BID_SECURITY_CONFLICT','LIQUIDITY_ESTIMATE_MISMATCH'} <= codes)
        self.assertFalse(result['authorized_to_build'])
        delivery=next(x for x in result['findings'] if x['code']=='DELIVERY_EXCEEDS_LIMIT')
        self.assertEqual([x['page'] for x in delivery['evidence']],[7,2])
    def test_safe_offer_does_not_create_false_delivery_alert(self):
        result=audit.compare_offer(self.inv,['خلال (60) يوماً'],self.facts)
        self.assertNotIn('DELIVERY_EXCEEDS_LIMIT',[f['code'] for f in result['findings']])
    def test_unreadable_document_refuses_confident_claim(self):
        f=audit.inspect_invitation(['','  '])
        self.assertEqual(f[0]['code'],'SOURCE_TEXT_UNAVAILABLE')
        self.assertTrue(f[0]['requires_human_review'])
    def test_study_surfaces_audit_without_granting_build_permission(self):
        from test_lmd_tender import SAMPLE
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/'test.pdf'
            source.write_bytes(b'%PDF-1.4\nnot a real document')
            with patch.object(engine.lmd,'read_text',return_value=SAMPLE), \
                 patch.object(engine.invitation_audit,'pdf_pages',
                     return_value=['DI/LMD-17/2026','ضمان العطاء ( غير مطلوب)',
                                   'بنسبة (5%) من الكلفة التخمينية و سيتم استبعاد العطاءات التي لم تقدم التأمينات الأولية']):
                result=engine.study(source)
        self.assertFalse(result['authorized_to_build'])
        self.assertEqual(result['status'],'human_review_required')
        self.assertIn('BID_SECURITY_CONFLICT',{f['code'] for f in result['audit_findings']})
        self.assertIn('الصفحات:',result['study_text'])

if __name__=='__main__':
    unittest.main()
