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
