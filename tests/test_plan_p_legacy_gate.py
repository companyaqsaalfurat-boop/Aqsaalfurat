"""Agent 1 / P0: legacy unit allocations remain clearly unverified (synthetic tests)."""
import json
import sys
import unittest
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1] / 'bot' / 'laptop' / 'factory'
sys.path.insert(0, str(FACTORY))
import lmd_tender as lmd  # noqa: E402


class LegacyPriceGate(unittest.TestCase):
    def setUp(self):
        self.items = [
            {'name': 'اختبار سلك أ', 'qty': 100},
            {'name': 'اختبار سلك ب', 'qty': 250},
        ]
        self.prices = {'اختبار سلك أ': 12, 'اختبار سلك ب': 16}

    def test_legacy_target_changes_prices_and_is_not_market_evidence(self):
        # This establishes WHY Plan P must never read an LMD distributed price.
        a = lmd.distribute(self.items, 12000, self.prices)
        b = lmd.distribute(self.items, 22000, self.prices)
        self.assertNotEqual(list(a), list(b))
        for allocation in (a, b):
            self.assertIsInstance(allocation, list)  # backward compatibility
            self.assertEqual(allocation.pricing_status, 'legacy_not_verified')
            self.assertFalse(allocation.market_price_eligible)
            self.assertEqual(allocation.price_method, 'proportional_bid_total_allocation')
        self.assertEqual(sum(i['qty'] * p for i, p in zip(self.items, a)), 12000)
        self.assertEqual(sum(i['qty'] * p for i, p in zip(self.items, b)), 22000)

    def test_missing_reference_never_falls_back_to_fake_market_price(self):
        with self.assertRaises(ValueError):
            lmd.distribute([{'name': 'مجهول', 'qty': 20}], 4000, self.prices)

    def test_old_transformer_value_is_legacy_data_not_verified_quote(self):
        old = json.loads(lmd.REF_PRICES.read_text(encoding='utf-8'))
        self.assertEqual(old['كف محولة'], 142850)
        # Note: this file is historic input for target allocation only.
        self.assertEqual(lmd.LEGACY_PRICING_STATUS, 'legacy_not_verified')

    def test_legacy_list_serialization_is_backward_compatible(self):
        values=lmd.distribute(self.items,12000,self.prices)
        self.assertEqual(json.loads(json.dumps(values)),list(values))



class LegacyDocumentMarking(unittest.TestCase):
    def test_pricing_documents_and_return_value_are_visibly_marked(self):
        """Generate disposable, entirely synthetic DOCX templates; never send or print."""
        import tempfile
        from unittest.mock import patch
        import docx

        with tempfile.TemporaryDirectory(prefix='suhail-p0-test-') as directory:
            root=Path(directory)
            templates=root/'templates'
            out=root/'out'
            templates.mkdir()
            for name in ['1_عرض_فني','2_جدول_مطابقة_المواصفات','3_تعهد',
                         '4_تعهد_هوية_الشركة','5_معلومات_الشركة',
                         '6_عرض_تجاري','7_القسم_الرابع']:
                d=docx.Document()
                if name=='1_عرض_فني':
                    d.add_paragraph('نحن شركة/ نموذج اصطناعي')
                    d.add_paragraph('1- بند تجريبي')
                    for _ in range(3): d.add_paragraph('مواد تجريبية')
                elif name=='2_جدول_مطابقة_المواصفات':
                    d.add_paragraph('ملحق العرض الفني')
                    d.add_table(rows=2,cols=3)
                elif name=='6_عرض_تجاري':
                    d.add_paragraph('نحن شركة/')
                    d.add_paragraph('مجموع العطاء')
                    d.add_table(rows=3,cols=4)
                elif name=='7_القسم_الرابع':
                    d.add_paragraph('ب- نحن نعرض')
                    d.add_paragraph('ج- السعر الإجمالي')
                    tab=d.add_table(rows=3,cols=7)
                    tab.rows[0].cells[0].text='رقم البند'
                else:
                    d.add_paragraph('نموذج تجريبي')
                d.save(templates/(name+'.docx'))
            facts={
                'company': {'legal_name':'شركة اصطناعية للاختبار',
                            'email':'test@example.invalid','rep_phones':'000000'},
                'similar_works':[],
            }
            tender={
                'estimate_stated':12000,'estimate_from_liquidity':12000,
                'liquidity':6000,'liquidity_pct':50,'similar_pct':0,
                'bid_security_pct':0,'bid_security_required':False,
                'number':'TEST-ONLY-1','title':'اختبار لاستخدام داخلي',
                'issued':'05/11/2026','max_days':60,'origins_allowed':'وهمية',
                'items':[{'name':'سلك اختبار أ','qty':100,'unit':'عدد'},
                         {'name':'سلك اختبار ب','qty':250,'unit':'عدد'}],
            }
            cfg={'date':'05/11/2026','draft':True,'legacy_fixture_only':True,
                 'unit_prices':{'سلك اختبار أ':12,'سلك اختبار ب':16}}
            with patch.object(lmd,'load_facts',return_value=facts):
                response=lmd.build(tender,cfg,templates,out)
            self.assertEqual(response['pricing_status'],'legacy_not_verified')
            self.assertFalse(response['market_price_eligible'])
            self.assertEqual(len(response['unit_price_observations']),2)
            self.assertTrue(all(x['pricing_status']=='legacy_not_verified'
                                for x in response['unit_price_observations']))
            for name in ['6_عرض_تجاري','7_القسم_الرابع']:
                loaded=docx.Document(out/(name+'.docx'))
                content=' '.join(p.text for p in loaded.paragraphs)
                self.assertIn('legacy_not_verified',content)



if __name__ == '__main__':
    unittest.main()
