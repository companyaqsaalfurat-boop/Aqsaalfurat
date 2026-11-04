import hashlib
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
FACTORY=ROOT/'bot/laptop/factory'
sys.path.insert(0,str(FACTORY))
sys.path.insert(0,str(ROOT/'tests'))
from test_lmd_tender import SAMPLE
spec=importlib.util.spec_from_file_location('tender_engine',FACTORY/'tender_engine.py')
engine=importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)

class TenderEngineStudy(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory()
  self.source=Path(self.temp.name)/'tender.pdf'
  self.source.write_bytes(b'%PDF-1.4\nsynthetic-test-bytes')
 def tearDown(self): self.temp.cleanup()
 def test_known_form_returns_review_with_real_source_digest_and_no_authority(self):
  with patch.object(engine.lmd,'read_text',return_value=SAMPLE):
   result=engine.study(self.source)
  self.assertEqual(result['status'],'human_review_required')
  self.assertEqual(result['recipe_id'],'lmd')
  self.assertEqual(result['source']['sha256'],hashlib.sha256(self.source.read_bytes()).hexdigest())
  self.assertEqual(result['tender']['number'],'DI/LMD-17/2026')
  self.assertIn(result['tender']['items'][0]['name'],result['study_text'])
  self.assertIn(result['contradictions'][0],result['study_text'])
  self.assertTrue(result['contradictions'])
  self.assertTrue(result['manager_decision_required'])
  self.assertFalse(result['authorized_to_build'])
 def test_unknown_form_fails_closed_without_suggesting_entry(self):
  with patch.object(engine.lmd,'read_text',return_value='مستند جهة أخرى'):
   result=engine.study(self.source)
  self.assertEqual(result['status'],'unsupported_or_unreadable')
  self.assertIsNone(result['recipe_id'])
  self.assertFalse(result['authorized_to_build'])
 def test_non_pdf_and_changed_file_refused(self):
  self.source.write_bytes(b'not a PDF')
  with self.assertRaisesRegex(ValueError,'invalid_pdf'):
   engine.study(self.source)
 def test_pdf_read_failure_is_not_an_empty_success(self):
  with patch.object(engine.lmd,'read_text',side_effect=RuntimeError('invalid')):
   with self.assertRaisesRegex(ValueError,'pdf_read_failed'):
    engine.study(self.source)

class Packaging(unittest.TestCase):
 def test_engine_is_in_install_and_update_archives(self):
  import importlib.util,zipfile
  spec=importlib.util.spec_from_file_location('laptop_packaging',ROOT/'bot/laptop/package.py')
  package=importlib.util.module_from_spec(spec);spec.loader.exec_module(package)
  with tempfile.TemporaryDirectory() as temp:
   install=package.install_zip(Path(temp)/'install.zip')
   update=package.update_zip(Path(temp)/'update.zip')
   with zipfile.ZipFile(install) as z:
    self.assertIn('AqsaOffice/factory/tender_engine.py',z.namelist())
   with zipfile.ZipFile(update) as z:
    self.assertIn('factory/tender_engine.py',z.namelist())

class CliSmoke(unittest.TestCase):
 def test_blank_pdf_is_reported_as_needing_review(self):
  import json,subprocess
  from pypdf import PdfWriter
  with tempfile.TemporaryDirectory() as temp:
   source=Path(temp)/'blank.pdf'
   writer=PdfWriter();writer.add_blank_page(width=200,height=200)
   with source.open('wb') as f: writer.write(f)
   run=subprocess.run([sys.executable,str(FACTORY/'tender_engine.py'),'study',str(source)],
       capture_output=True,text=True,encoding='utf-8',timeout=15)
   self.assertEqual(run.returncode,0,run.stderr)
   data=json.loads(run.stdout)
   self.assertEqual(data['status'],'unsupported_or_unreadable')
   self.assertFalse(data['authorized_to_build'])

class SourceBinding(unittest.TestCase):
 def test_wrong_expected_digest_prevents_reading(self):
  with tempfile.TemporaryDirectory() as temp:
   source=Path(temp)/'x.pdf';source.write_bytes(b'%PDF-1.4\nexample')
   with patch.object(engine.lmd,'read_text') as read:
    with self.assertRaisesRegex(ValueError,'source_digest_mismatch'):
     engine.study(source,expected_sha256='0'*64)
    read.assert_not_called()

class MissingConditions(unittest.TestCase):
 def test_missing_similarity_term_must_not_be_reported_as_a_real_requirement(self):
  import re
  altered=re.sub(r'- تقديم عمل مماثل واحد منجز[\s\S]*?30 % من الكلفة التخمينية للمشروع\.','',SAMPLE)
  with tempfile.TemporaryDirectory() as temp:
   source=Path(temp)/'invitation.pdf';source.write_bytes(b'%PDF-1.4\nexample')
   with patch.object(engine.lmd,'read_text',return_value=altered):
    result=engine.study(source)
  self.assertIsNone(result['tender']['similar_pct'])
  self.assertIsNone(result['tender']['similar_years'])
  self.assertTrue(any('العمل المماثل' in m for m in result['missing_information']))
  self.assertNotIn('30%',result['study_text'])
  self.assertFalse(result['authorized_to_build'])

 def test_unverified_manufacturer_and_payment_are_not_asserted(self):
  with tempfile.TemporaryDirectory() as temp:
   source=Path(temp)/'invitation.pdf';source.write_bytes(b'%PDF-1.4\nexample')
   with patch.object(engine.lmd,'read_text',return_value=SAMPLE):
    result=engine.study(source)
  if not engine.re.search(r'تخويل الجهة المصنعة[^\n]{0,30}\(مطلوبة\)', SAMPLE):
   self.assertIsNone(result['tender']['manufacturer_auth'])
  self.assertIsNone(result['tender']['payment'])
  self.assertNotIn('ضريبة 2.7%',result['study_text'])

def _company_data(root,next_number=243,skip=()):
 import json
 (root/'الشركات.json').write_text(json.dumps({'أقصى الفرات':{'الرقم_التالي':next_number,'أرقام_متخطاة':list(skip)}},ensure_ascii=False),encoding='utf-8')
 return root

def _numbered_docx(path):
 import zipfile
 with zipfile.ZipFile(path,'w') as z:
  z.writestr('word/document.xml','<w:document><w:t>العدد: مسودة</w:t></w:document>')

def _fake_lmd_build(f,cfg,templates,out):
 out=Path(out);out.mkdir(parents=True,exist_ok=True)
 assert cfg['draft'] is True and 'outgoing_start' not in cfg
 for name in engine.lmd.NUMBERED:
  _numbered_docx(out/f'{name}.docx')
 return {'total':100,'words':'مائة دينار','unit_prices':[1]}

class Numbers(unittest.TestCase):
 def test_reserve_skips_listed_numbers_advances_counter_and_logs(self):
  import json
  from openpyxl import load_workbook
  with tempfile.TemporaryDirectory() as temp:
   root=_company_data(Path(temp),243,[244])
   self.assertEqual(engine.reserve_numbers(root,3,'حزمة X','جهة','DI/X'),[243,245,246])
   self.assertEqual(json.loads((root/'الشركات.json').read_text(encoding='utf-8'))['أقصى الفرات']['الرقم_التالي'],247)
   rows=list(load_workbook(root/'سجل الصادر.xlsx').worksheets[0].values)
   self.assertEqual([r[1] for r in rows[1:]],[243,245,246])
   self.assertFalse((root/'الشركات.json.lock').exists())
 def test_fresh_lock_blocks_and_stale_lock_is_cleared(self):
  with tempfile.TemporaryDirectory() as temp:
   root=_company_data(Path(temp))
   lock=root/'الشركات.json.lock';lock.write_text('1')
   with patch.object(engine.time,'sleep'):
    with self.assertRaises(engine.Refused):
     engine.reserve_numbers(root,1,'x')
   import os
   os.utime(lock,(0,0))
   self.assertEqual(engine.reserve_numbers(root,1,'x'),[243])
 def test_missing_company_file_refused(self):
  with tempfile.TemporaryDirectory() as temp:
   with self.assertRaises(engine.Refused):
    engine.reserve_numbers(Path(temp),1,'x')

class FakeCounter:
 def __init__(self,status=200,numbers=None,error=None,raises=None):
  self.status,self.numbers,self.error,self.raises,self.calls=status,numbers,error,raises,[]
 def send(self,path,body,ctype='application/json',timeout=60):
  import json
  self.calls.append((path,json.loads(body)))
  if self.raises: raise self.raises
  if self.status!=200: return self.status,json.dumps({'error':self.error}).encode()
  return 200,json.dumps({'numbers':self.numbers}).encode()

class CounterNumbers(unittest.TestCase):
 def setUp(self):
  import os
  self.temp=tempfile.TemporaryDirectory()
  self.root=_company_data(Path(self.temp.name),243)
  self.before=(self.root/'الشركات.json').read_bytes()
  p=patch.dict(os.environ,{'AQSA_OUTGOING_COUNTER_ENABLED':'1'});p.start();self.addCleanup(p.stop)
  self.addCleanup(self.temp.cleanup)
 def test_reserves_from_worker_not_from_file_and_still_logs_xlsx(self):
  from openpyxl import load_workbook
  c=FakeCounter(numbers=[300,301])
  self.assertEqual(engine.reserve_numbers(self.root,2,'حزمة X','جهة','DI/X',client=c,ref='r1'),[300,301])
  self.assertEqual(c.calls[0][0],'/api/aqsa/v1/agent/outgoing/reserve')
  self.assertEqual(c.calls[0][1],{'count':2,'subject':'حزمة X','entity':'جهة','tender_number':'DI/X','ref':'r1'})
  self.assertEqual((self.root/'الشركات.json').read_bytes(),self.before)
  rows=list(load_workbook(self.root/'سجل الصادر.xlsx').worksheets[0].values)
  self.assertEqual([r[1] for r in rows[1:]],[300,301])
 def test_worker_down_refuses_and_never_falls_back_to_file(self):
  import urllib.error
  for c in (FakeCounter(raises=urllib.error.URLError('down')),FakeCounter(status=503,error='COUNTER_BUSY'),
            FakeCounter(status=409,error='counter_not_seeded'),FakeCounter(numbers=[1])):
   with self.assertRaises(engine.Refused):
    engine.reserve_numbers(self.root,2,'x',client=c)
  self.assertEqual((self.root/'الشركات.json').read_bytes(),self.before)
  self.assertFalse((self.root/'سجل الصادر.xlsx').exists())
 def test_official_build_refuses_when_worker_down_but_draft_works_offline(self):
  import urllib.error
  root=Path(self.temp.name)
  source=root/'docs.pdf';source.write_bytes(b'%PDF-1.4\nx')
  tpl=root/'tpl';tpl.mkdir()
  for name in engine.RECIPES['lmd']['templates']:(tpl/name).write_bytes(b'')
  def run(out,**kw):
   with patch.object(engine.lmd,'read_text',return_value=SAMPLE),patch.object(engine.lmd,'build',side_effect=_fake_lmd_build):
    return engine.build(source,{'date':'28/10/2026'},tpl,out,data=self.root,**kw)
  self.assertEqual(run(root/'d')['mode'],'draft')
  with patch.object(engine,'_counter_client',return_value=FakeCounter(raises=urllib.error.URLError('down'))):
   with self.assertRaises(engine.Refused):
    run(root/'o',official=True,decision='R1 ندخل')
  self.assertEqual((self.root/'الشركات.json').read_bytes(),self.before)

class BuildGate(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();root=Path(self.temp.name)
  self.source=root/'docs.pdf';self.source.write_bytes(b'%PDF-1.4\nx')
  self.tpl=root/'tpl';self.tpl.mkdir()
  for name in engine.RECIPES['lmd']['templates']:
   (self.tpl/name).write_bytes(b'')
  (root/'data').mkdir();self.data=_company_data(root/'data')
  self.cfg={'date':'28/10/2026'}
 def tearDown(self): self.temp.cleanup()
 def run_build(self,out,**kw):
  with patch.object(engine.lmd,'read_text',return_value=SAMPLE),patch.object(engine.lmd,'build',side_effect=_fake_lmd_build):
   return engine.build(self.source,self.cfg,self.tpl,out,data=self.data,**kw)
 def test_official_needs_manager_decision_and_reserves_nothing_without_it(self):
  import json
  with self.assertRaises(engine.Refused):
   self.run_build(Path(self.temp.name)/'o',official=True)
  self.assertEqual(json.loads((self.data/'الشركات.json').read_text(encoding='utf-8'))['أقصى الفرات']['الرقم_التالي'],243)
 def test_fixed_outgoing_start_and_missing_templates_and_dirty_output_refused(self):
  self.cfg['outgoing_start']=300
  with self.assertRaises(engine.Refused):self.run_build(Path(self.temp.name)/'a')
  del self.cfg['outgoing_start']
  (self.tpl/'6_عرض_تجاري.docx').unlink()
  with self.assertRaises(engine.Refused):self.run_build(Path(self.temp.name)/'b')
  (self.tpl/'6_عرض_تجاري.docx').write_bytes(b'')
  dirty=Path(self.temp.name)/'c';dirty.mkdir();(dirty/'old.docx').write_bytes(b'')
  with self.assertRaises(engine.Refused):self.run_build(dirty)
 def test_draft_keeps_draft_marker_and_reserves_no_numbers(self):
  import json,zipfile
  out=Path(self.temp.name)/'d'
  result=self.run_build(out)
  self.assertEqual(result['mode'],'draft');self.assertEqual(result['outgoing'],{})
  self.assertIn('العدد: مسودة',zipfile.ZipFile(out/'1_عرض_فني.docx').read('word/document.xml').decode())
  self.assertEqual(json.loads((self.data/'الشركات.json').read_text(encoding='utf-8'))['أقصى الفرات']['الرقم_التالي'],243)
  self.assertIsNone(json.loads((out/'manifest.json').read_text(encoding='utf-8'))['manager_decision'])
 def test_official_numbers_books_in_package_order(self):
  import json,zipfile
  out=Path(self.temp.name)/'o'
  result=self.run_build(out,official=True,decision='R261028-001 ندخل')
  self.assertEqual(result['outgoing']['1_عرض_فني'],243)
  self.assertEqual(result['outgoing']['2_جدول_مطابقة_المواصفات'],243)
  self.assertEqual(result['outgoing']['8_العمل_المماثل'],248)
  xml=zipfile.ZipFile(out/'3_تعهد.docx').read('word/document.xml').decode()
  self.assertIn('العدد: 244',xml);self.assertNotIn('مسودة',xml)
  manifest=json.loads((out/'manifest.json').read_text(encoding='utf-8'))
  self.assertEqual(manifest['mode'],'official');self.assertEqual(manifest['manager_decision'],'R261028-001 ندخل')
  self.assertEqual(json.loads((self.data/'الشركات.json').read_text(encoding='utf-8'))['أقصى الفرات']['الرقم_التالي'],249)
 def test_official_manifest_feeds_checker_numbers(self):
  """بطاقة G: manifest البناء الرسمي يكفي المدقق حتى يفحص الأرقام (محجوزة ومتسلسلة)."""
  import json
  from engine import checker
  out=Path(self.temp.name)/'o'
  self.run_build(out,official=True,decision='R261028-001 ندخل')
  manifest=json.loads((out/'manifest.json').read_text(encoding='utf-8'))
  self.assertEqual(manifest['reservation']['numbers'],[243,244,245,246,247,248])
  self.assertEqual(manifest['expect']['tender_number'],'DI/LMD-17/2026')
  self.assertEqual(manifest['expect']['date'],'28/10/2026')
  number_errors=lambda r:[e for e in r['errors'] if e['code'].startswith('number')]
  self.assertEqual(number_errors(checker.check(out,data=self.data)),[])
  _numbered_docx(out/'5_معلومات_الشركة.docx')   # رجع «مسودة» بالرسمي
  codes={e['code'] for e in number_errors(checker.check(out,data=self.data))}
  self.assertIn('number_draft',codes)
