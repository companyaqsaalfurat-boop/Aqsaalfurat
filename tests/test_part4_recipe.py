"""بطاقة G خطوة 2: وصفة «الجزء الرابع» للمقاولات — إعادة بناء المرمر 3/2026 تطابق بالمحتوى."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'bot/laptop/factory'))
from engine import part4, recipe_store

FIX=ROOT/'tests/fixtures'
MARMAR=json.loads((FIX/'part4_marmar_3_2026.json').read_text(encoding='utf-8'))
EXPECTED=json.loads((FIX/'part4_marmar_3_2026_expected.json').read_text(encoding='utf-8'))


class Part4Recipe(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory(); self.out=Path(self.t.name)
    def tearDown(self): self.t.cleanup()

    def test_marmar_rebuild_matches_content(self):
        r=part4.build(MARMAR,self.out)
        text=part4.docx_text(r['docx'])
        missing=[x for x in EXPECTED['must_contain'] if x not in text]
        self.assertEqual(missing,[])
        self.assertIn('info@aqsaalfurat.com',text)
        self.assertNotIn('gmail',text)
        self.assertIn('المدير المفوض',text)
        self.assertNotIn('شمس الهمام',text)
        self.assertEqual(r['validity_days'],91)

    def test_priced_build_has_totals_in_words(self):
        cfg=copy.deepcopy(MARMAR); cfg['blank_prices']=False
        for it in cfg['items']: it['price']=1000
        text=part4.docx_text(part4.build(cfg,self.out)['docx'])
        total=sum(it['qty'] for it in cfg['items'])*1000
        self.assertIn(f'{total:,}',text)
        self.assertIn('فقط',text)

    def test_refuses_instead_of_guessing(self):
        for mutate,msg in [(lambda c:c.pop('validity_days'),'ناقص'),
                           (lambda c:c.update(validity_source='تقدير'),'ورقة البيانات'),
                           (lambda c:c['items'][0].update(price=5),'blank_prices'),
                           (lambda c:c.update(blank_prices=False),'بلا سعر'),
                           (lambda c:c.update(outgoing_start=243),'مو معروفة'),
                           (lambda c:c.update(validity_days='90 يوم'),'validity_days')]:
            cfg=copy.deepcopy(MARMAR); mutate(cfg)
            with self.assertRaisesRegex(part4.Part4Refused,msg):
                part4.build(cfg,self.out)

    def test_builtin_recipe_is_not_loaded_as_learned_recipe(self):
        self.assertNotIn('part4_contracting',recipe_store.load_approved())
        self.assertEqual(part4.load_recipe()['company']['الإيميل'],'info@aqsaalfurat.com')


if __name__=='__main__':
    unittest.main()
