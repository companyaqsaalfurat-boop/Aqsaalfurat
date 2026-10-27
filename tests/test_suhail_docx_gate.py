import importlib.util
from pathlib import Path
import tempfile
import unittest
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

spec=importlib.util.spec_from_file_location('docx_gate',Path(__file__).resolve().parents[1]/'scripts/suhail_docx_validate.py')
gate=importlib.util.module_from_spec(spec);spec.loader.exec_module(gate)
class DocumentSafety(unittest.TestCase):
 def test_revision_rejects_external_word_fields_without_relationships(self):
  with tempfile.TemporaryDirectory() as folder:
   path=Path(folder)/'revision.docx';doc=Document();p=doc.add_paragraph('review')
   field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),'INCLUDETEXT "http://127.0.0.1/private"');p._p.append(field);doc.save(path)
   with self.assertRaises(ValueError):gate.validate(path)
 def test_plain_editable_word_is_accepted(self):
  with tempfile.TemporaryDirectory() as folder:
   path=Path(folder)/'plain.docx';doc=Document();doc.add_paragraph('review');doc.save(path)
   self.assertEqual(gate.validate(path),(1,0))
