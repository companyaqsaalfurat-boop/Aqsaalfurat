"""بطاقة G: المدقق — حزمة سليمة تعبر، وكل غلط بالقائمة يوكف ويگول وين."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
FACTORY=ROOT/'bot/laptop/factory'
sys.path.insert(0,str(FACTORY))
from docx import Document
from engine import checker
from tafqit import tafqit

ENTITY='الشركة العامة لتوزيع كهرباء الوسط'
TNO='DI/LMD-17/2026'
DATE='24/10/2026'
TOTAL=12345000


def letter(path,number,body,date=DATE,tno=TNO,entity=ENTITY,email=checker.OFFICIAL_EMAIL):
    d=Document()
    sec=d.sections[0]
    sec.header.paragraphs[0].text=f'العدد: {number}'
    sec.header.add_paragraph(f'التاريخ: {date}')
    sec.footer.paragraphs[0].text=f'البريد الالكتروني: {email}'
    d.add_paragraph(f'إلى/ {entity}')
    d.add_paragraph(f'م/ الدعوة المباشرة {tno}')
    for b in body:
        d.add_paragraph(b)
    d.save(path)


def good_package(folder: Path):
    letter(folder/'1_عرض_فني.docx',243,['نجهز المواد خلال (60) يوماً من تاريخ توقيع العقد.'])
    letter(folder/'2_جدول_مطابقة_المواصفات.docx',243,['جدول المطابقة'])
    letter(folder/'3_تعهد.docx',244,['يكون عطاؤنا نافذاً لمدة (120) يوم من تاريخ الغلق.'])
    letter(folder/'6_عرض_تجاري.docx',245,[f'مجموع العطاء ({TOTAL:,}) دينار عراقي فقط {tafqit(TOTAL)}.'])
    letter(folder/'8_العمل_المماثل.docx',246,['العمل المماثل: عقد هيدروكسيد الألمنيوم.'])
    (folder/'كشف السيولة.pdf').write_bytes(b'%PDF-1.4 fake')
    manifest={'schema_version':1,'mode':'official',
              'outgoing':{'1_عرض_فني':243,'2_جدول_مطابقة_المواصفات':243,'3_تعهد':244,'6_عرض_تجاري':245,'8_العمل_المماثل':246},
              'reservation':{'source':'counter','numbers':[243,244,245,246]},
              'expect':{'tender_number':TNO,'entity':ENTITY,'date':DATE,'validity_days':120,
                        'max_delivery_days':60,'part3_required':['similar_work','liquidity']}}
    (folder/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False),encoding='utf-8')


class Checker(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory(); self.d=Path(self.t.name)
        good_package(self.d)
        patcher=patch.dict(os.environ,{'AQSA_OWN_ACCOUNTS':'IQ12ABCD000111222333'})
        patcher.start(); self.addCleanup(patcher.stop)
    def tearDown(self): self.t.cleanup()

    def run_check(self,**kw):
        with patch.object(checker,'pdf_text',return_value='كشف السيولة'):
            return checker.check(self.d,**kw)

    def assertStops(self,code,where=None):
        r=self.run_check()
        self.assertFalse(r['ok'],r)
        hits=[e for e in r['errors'] if e['code']==code]
        self.assertTrue(hits,f'ماكو {code} بـ {r["errors"]}')
        if where:
            self.assertTrue(any(where in e['file'] for e in hits),hits)
        self.assertIn('وكّف',checker.summary_ar(r))

    def test_clean_package_passes(self):
        r=self.run_check()
        self.assertTrue(r['ok'],r['errors'])
        self.assertIn('سليمة',checker.summary_ar(r))


    def test_official_manifest_cannot_be_downgraded_by_expect_override(self):
        result=self.run_check(expect={'mode':'draft', 'outgoing':{}})
        self.assertEqual(result['mode'],'official')
        m=json.loads((self.d/'manifest.json').read_text())
        m.pop('reservation')
        (self.d/'manifest.json').write_text(json.dumps(m,ensure_ascii=False))
        self.assertStops('number_unreserved')

    def test_official_without_reservation_fails_closed(self):
        m=json.loads((self.d/'manifest.json').read_text(encoding='utf-8'))
        m.pop('reservation')
        (self.d/'manifest.json').write_text(json.dumps(m,ensure_ascii=False),encoding='utf-8')
        self.assertStops('number_unreserved')

    def test_official_without_number_fails_closed(self):
        for p in self.d.glob('*.docx'):
            p.unlink()
        letter(self.d/'without_number.docx','', ['كتاب رسمي بدون عدد'])
        self.assertStops('number_draft')
        self.assertStops('number_missing','without_number')

    def test_unreadable_pdf_stops_official(self):
        with patch.object(checker,'pdf_text',return_value=None):
            result=checker.check(self.d)
        self.assertFalse(result['ok'])
        self.assertIn('pdf_unread',{e['code'] for e in result['errors']})

    def test_numbers_not_sequential(self):
        letter(self.d/'6_عرض_تجاري.docx',247,[f'مجموع العطاء ({TOTAL:,}) دينار عراقي فقط {tafqit(TOTAL)}.'])
        self.assertStops('number_sequence')

    def test_number_not_reserved(self):
        m=json.loads((self.d/'manifest.json').read_text(encoding='utf-8'))
        m['reservation']['numbers']=[243,244,245]; m['outgoing']['8_العمل_المماثل']=999
        (self.d/'manifest.json').write_text(json.dumps(m,ensure_ascii=False),encoding='utf-8')
        self.assertStops('number_unreserved','8_العمل_المماثل')

    def test_draft_number_in_official(self):
        letter(self.d/'3_تعهد.docx','مسودة',['يكون عطاؤنا نافذاً لمدة (120) يوم.'])
        self.assertStops('number_draft','3_تعهد')

    def test_duplicate_number_not_allowed(self):
        letter(self.d/'8_العمل_المماثل.docx',245,['العمل المماثل'])
        self.assertStops('number_duplicate')

    def test_tafqit_mismatch(self):
        letter(self.d/'6_عرض_تجاري.docx',245,[f'مجموع العطاء ({TOTAL:,}) دينار عراقي فقط {tafqit(TOTAL+1000)}.'])
        self.assertStops('tafqit','6_عرض_تجاري')

    def test_wrong_email(self):
        letter(self.d/'3_تعهد.docx',244,['يكون عطاؤنا نافذاً لمدة (120) يوم.'],email='companyaqsaalfurat@gmail.com')
        self.assertStops('email','3_تعهد')

    def test_validity_differs_from_data_sheet(self):
        letter(self.d/'3_تعهد.docx',244,['يكون عطاؤنا نافذاً لمدة (90) يوم من تاريخ الغلق.'])
        self.assertStops('validity','3_تعهد')

    def test_delivery_over_invitation_limit(self):
        letter(self.d/'1_عرض_فني.docx',243,['نجهز المواد خلال (70) يوماً من تاريخ توقيع العقد.'])
        self.assertStops('delivery','1_عرض_فني')

    def test_forbidden_name(self):
        letter(self.d/'8_العمل_المماثل.docx',246,['العمل المماثل بالائتلاف ويه شركة شمس الهمام.'])
        self.assertStops('forbidden','8_العمل_المماثل')

    def test_foreign_bank_account(self):
        letter(self.d/'6_عرض_تجاري.docx',245,[f'مجموع العطاء ({TOTAL:,}) دينار عراقي فقط {tafqit(TOTAL)}.',
                                              'رقم الحساب: IQ98 WXYZ 555666777888'])
        self.assertStops('bank','6_عرض_تجاري')

    def test_own_bank_account_allowed(self):
        letter(self.d/'6_عرض_تجاري.docx',245,[f'مجموع العطاء ({TOTAL:,}) دينار عراقي فقط {tafqit(TOTAL)}.',
                                              'رقم الحساب: IQ12 ABCD 000111222333'])
        self.assertTrue(self.run_check()['ok'])

    def test_missing_part3_document(self):
        (self.d/'كشف السيولة.pdf').unlink()
        self.assertStops('part3')

    def test_inconsistent_date_entity_tender(self):
        letter(self.d/'3_تعهد.docx',244,['يكون عطاؤنا نافذاً لمدة (120) يوم.'],date='25/10/2026')
        self.assertStops('consistency','3_تعهد')
        good_package(self.d)
        letter(self.d/'3_تعهد.docx',244,['يكون عطاؤنا نافذاً لمدة (120) يوم.'],tno='DI/LMD-16/2026')
        self.assertStops('consistency','3_تعهد')
        good_package(self.d)
        letter(self.d/'3_تعهد.docx',244,['يكون عطاؤنا نافذاً لمدة (120) يوم.'],entity='جهة ثانية')
        self.assertStops('consistency','3_تعهد')

    def test_reservation_checked_against_outgoing_log(self):
        from openpyxl import Workbook
        data=self.d/'data'; data.mkdir()
        wb=Workbook(); ws=wb.active; ws.append(['التاريخ','الرقم']); [ws.append(['x',n]) for n in (243,244,245)]
        wb.save(data/'سجل الصادر.xlsx')
        with patch.object(checker,'pdf_text',return_value=''):
            r=checker.check(self.d,data=data)
        self.assertFalse(r['ok'])
        self.assertTrue(any(e['code']=='number_unreserved' and 'سجل الصادر' in e['detail'] for e in r['errors']))

    def test_cli_exit_code_stops_sending(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location('tender_engine',FACTORY/'tender_engine.py')
        engine=importlib.util.module_from_spec(spec); spec.loader.exec_module(engine)
        letter(self.d/'3_تعهد.docx',244,['شمس الهمام'])
        with patch.object(checker,'pdf_text',return_value=''), patch('sys.stdout'):
            self.assertEqual(engine.main(['check',str(self.d)]),3)
        good_package(self.d)
        with patch.object(checker,'pdf_text',return_value='كشف'), patch('sys.stdout'):
            self.assertEqual(engine.main(['check',str(self.d)]),0)


class Wiring(unittest.TestCase):
    """الخطوة 4: factory_agent يدقق بعد كل بناء، وbridge يوكف الإرسال للمدير."""
    def setUp(self):
        self.t=tempfile.TemporaryDirectory(); self.d=Path(self.t.name)/'pkg'; self.d.mkdir()
        good_package(self.d)
    def tearDown(self): self.t.cleanup()

    def test_factory_agent_checks_after_official_build(self):
        import factory_agent as fa
        f=fa.Factory([self.t.name],data_dir='')
        with patch.object(checker,'pdf_text',return_value='كشف'), \
             patch('tender_engine.build',return_value={'total':1,'mode':'official'}):
            r=f.run('tender_official',{'source':str(self.d/'1_عرض_فني.docx'),'config':{},'templates':self.t.name,
                                       'out':str(self.d),'decision':'R1 ندخل'})
        self.assertFalse(r['send_blocked'],r['check'])
        letter(self.d/'3_تعهد.docx',244,['شمس الهمام'])
        with patch.object(checker,'pdf_text',return_value='كشف'):
            r=f.run('tender_check',{'path':str(self.d)})
        self.assertTrue(r['send_blocked'])
        self.assertIn('forbidden',{e['code'] for e in r['check']['errors']})

    def test_bridge_deliver_refuses_bad_package(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location('bridge',ROOT/'bot/bridge.py')
        bridge=importlib.util.module_from_spec(spec); spec.loader.exec_module(bridge)
        letter(self.d/'3_تعهد.docx',244,['شمس الهمام'])
        sent=[]
        with patch.object(bridge,'call',side_effect=lambda p:sent.append(p) or {'ok':True}), \
             patch.object(checker,'pdf_text',return_value='كشف'):
            with self.assertRaises(SystemExit) as cm:
                bridge.main(['deliver','R1','--manager','--package',str(self.d)])
        self.assertIn('وكف',str(cm.exception.code))
        self.assertEqual(sent,[],'ما ينرسل شي للمدير')


if __name__=='__main__':
    unittest.main()


class ShapeOffsetText(unittest.TestCase):
    def test_pos_offset_digits_not_glued_to_email(self):
        """أرقام مواقع الأشكال (wp:posOffset) مو نص؛ لازم ما تلتصق بالإيميل."""
        import zipfile
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / 'k.docx'
            letter(p, 243, ['نص'])
            with zipfile.ZipFile(p) as z:
                items = {n: z.read(n) for n in z.namelist()}
            name = next(n for n in items if n.startswith('word/footer'))
            x = items[name].decode('utf-8')
            i = x.index('البريد الالكتروني: ')
            j = x.rindex('<w:t', 0, i)
            x = x[:j] + '<wp:posOffset>1370965885</wp:posOffset>' + x[j:i] + x[i + len('البريد الالكتروني: '):]
            items[name] = x.encode('utf-8')
            with zipfile.ZipFile(p, 'w') as z:
                for n, b in items.items():
                    z.writestr(n, b)
            self.assertEqual(checker._emails(checker.docx_text(p)), {checker.OFFICIAL_EMAIL})
