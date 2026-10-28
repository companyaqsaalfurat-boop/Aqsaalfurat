"""كود دعوات كهرباء الوسط: القراءة، كشف التناقض، توزيع الأسعار، والتفقيط. نص صناعي بنفس شكل الوثائق القياسية."""
import sys
import unittest
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1] / 'bot' / 'laptop' / 'factory'
sys.path.insert(0, str(FACTORY))
import lmd_tender as lmd  # noqa: E402
from tafqit import tafqit  # noqa: E402

SAMPLE = """وثائق العطاء  لتجهيز السلع
صادرة في :   20 / 10 /2026
العطاءات التنافسية العامة   :  (DI/LMD- 17/2026 )
المشروع :  تجهيز معدات ربط  مختلفة + المنت فيوز + كف محولة 400 K.V.A.
جهة التعاقد والمشتري: ] الشركة العامة لتوزيع كهرباء الوسط [
- على مقدم العطاء تقديم سيولة مالية او كفاءة مالية بنسبة  60%  من الكلفة التخمينية وتكون
النسبة المطلوبة (1,464,900,000  )مليار
- تقديم عمل مماثل واحد منجز وخلال مدة  لاتتجاوز عن   10  سنوات قبل الموعد
النهائي لتقديم العطاء وبمبلغ يعادل  30 % من الكلفة التخمينية للمشروع.
سابعا: سيتم استبعاد العطاءات التي مدة تجهيزها تتجاوز (60 يوم.
مدة نفاذ العطاء120]  من تاريخ الغلق
أ- التأمينات الأولية المطلوبة من مقدمي العطاءات البالغة 3%  :
(         ) دينار عراقي(غير مطلوبة).
الموعد النهائي لغلق الدعوة المباشرة هو25/ 10  /2026 الموافق يوم الاحد]
الوقت10:00  ص[لساعةالعاشرة  صباحا]
تخويل الجهة المصنعة لمقدم العطاء المجهز(مطلوبة).
الحد الأعلى لمبلغ الغرامات التأخيرية25% ]  من مبلغ العقد النهائي
-يتم دفع نسبة 97,5% من قيمة كل وجبة مجهزة وحسب توفر السيولة
1- قائمة السلع وجدول التسليم
1 معدات ربط المنيوم- المنيوم 166,000 عدد المخازن المركزية
2 المنت فيوز40 امبير 40,000 سيت المخازن المركزية
3 ثمبل نهايةنحاسي 150   ملم2 156,500 عدد المخازن المركزية
4 معدات ربطMK 24,600 عدد المخازن المركزية
5 كف محولة400 K.V.A.  2,700 عدد المخازن المركزية
2- قائمة الخدمات المتصلة بالعقد وجدول الاكمال
1 الكلفة التخمينية
الإجمالية
(4,419,912,500) فقط اربعة مليارات
اوربي او تركي او اسيوي من منشأ رصين منشأ المواد 2
"""


class Extract(unittest.TestCase):
    def setUp(self):
        self.f = lmd.extract(SAMPLE)

    def test_header_fields(self):
        f = self.f
        self.assertEqual(f['number'], 'DI/LMD-17/2026')
        self.assertEqual(f['issued'], '20/10/2026')
        self.assertEqual((f['closing'], f['closing_time']), ('25/10/2026', '10:00'))
        self.assertEqual(f['title'], 'تجهيز معدات ربط مختلفة + المنت فيوز + كف محولة 400 K.V.A.')
        self.assertEqual((f['liquidity'], f['liquidity_pct']), (1464900000, 60))
        self.assertEqual((f['similar_pct'], f['similar_years'], f['max_days']), (30, 10, 60))
        self.assertEqual(f['estimate_stated'], 4419912500)
        self.assertEqual(f['estimate_from_liquidity'], 2441500000)
        self.assertFalse(f['bid_security_required'])
        self.assertTrue(f['manufacturer_auth'])
        self.assertEqual(f['penalty_cap_pct'], 25)
        self.assertEqual(f['origins_allowed'], 'أوربي أو تركي أو آسيوي من منشأ رصين')

    def test_items_are_cleaned(self):
        names = [i['name'] for i in self.f['items']]
        self.assertEqual(names, ['معدات ربط ألمنيوم - ألمنيوم', 'المنت فيوز 40 أمبير',
                                 'ثمبل نهاية نحاسي 150 ملم²', 'معدات ربط MK', 'كف محولة 400 K.V.A.'])
        self.assertEqual([i['qty'] for i in self.f['items']], [166000, 40000, 156500, 24600, 2700])

    def test_cost_contradiction_is_reported_not_guessed(self):
        contradictions, _ = lmd.checks(self.f)
        self.assertEqual(len(contradictions), 1)
        self.assertIn('4,419,912,500', contradictions[0])
        with self.assertRaises(ValueError):    # البناء يوكف إذا ما انحدد التخميني
            lmd.build(self.f, {'date': '25/10/2026'}, '/nonexistent', '/tmp/lmd-test-out')

    def test_not_lmd_document(self):
        with self.assertRaises(lmd.NotLmd):
            lmd.extract('دعوة لمديرية بلدية كركوك بدون وثائق قياسية')


class Prices(unittest.TestCase):
    def test_total_is_exact_and_ratios_kept(self):
        items = [{'name': 'سلك ألمنيوم 120/20 ملم²', 'qty': 150000}, {'name': 'سلك ألمنيوم 95 ملم²', 'qty': 250000},
                 {'name': 'سلك نحاس 50 ملم²', 'qty': 50000}]
        prices = {'سلك ألمنيوم 120/20': 5782, 'سلك ألمنيوم 95': 3402, 'سلك نحاس': 19047}
        unit = lmd.distribute(items, 2670200000, prices)
        self.assertEqual(sum(i['qty'] * u for i, u in zip(items, unit)), 2670200000)
        self.assertTrue(all(abs(u - p) / p < 0.01 for u, p in zip(unit, prices.values())))

    def test_missing_reference_price_stops(self):
        with self.assertRaises(ValueError):
            lmd.distribute([{'name': 'محولة 250', 'qty': 10}], 1000, {})


class Tafqit(unittest.TestCase):
    def test_idafa_forms(self):
        self.assertEqual(tafqit(200000), 'مائتا ألف دينار عراقي لا غير')
        self.assertEqual(tafqit(2636820000),
                         'ملياران وستمائة وستة وثلاثون مليوناً وثمانمائة وعشرون ألف دينار عراقي لا غير')
        self.assertEqual(tafqit(2670157500),
                         'ملياران وستمائة وسبعون مليوناً ومائة وسبعة وخمسون ألفاً وخمسمائة دينار عراقي لا غير')


class EligibilityEvidence(unittest.TestCase):
    def test_high_value_incomplete_work_never_confirms_eligibility(self):
        from unittest.mock import patch
        f = lmd.extract(SAMPLE)
        f['estimate_stated'] = f['estimate_from_liquidity'] = 1000000
        with patch.object(lmd, 'load_facts', return_value={'similar_works': [
            {'title': 'مشروع تجريبي', 'value': 900000, 'note': 'قيد التنفيذ'}]}):
            report = lmd.study(f)
        self.assertNotIn('← يغطي', report)
        self.assertNotIn('ندخل بشرط', report)
        self.assertIn('يحتاج تحقق', report)

    def test_missing_similar_work_requires_verification(self):
        from unittest.mock import patch
        f = lmd.extract(SAMPLE)
        f['estimate_stated'] = f['estimate_from_liquidity'] = 1000000
        with patch.object(lmd, 'load_facts', return_value={'similar_works': []}):
            report = lmd.study(f)
        self.assertIn('يحتاج تحقق', report)
        self.assertNotIn('ندخل بشرط', report)


if __name__ == '__main__':
    unittest.main()

