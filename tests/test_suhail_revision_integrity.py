from pathlib import Path
import sys
import tempfile
import unittest
from docx import Document
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'bot/laptop'))
from r21_review_agent import protected_facts
class RevisionFacts(unittest.TestCase):
 def test_nested_table_cannot_hide_new_quantities(self):
  with tempfile.TemporaryDirectory() as folder:
   a=Path(folder)/'a.docx';b=Path(folder)/'b.docx';doc=Document();table=doc.add_table(rows=1,cols=1);table.cell(0,0).text='Quantity 5';doc.save(a)
   nested=table.cell(0,0).add_table(rows=1,cols=1);nested.cell(0,0).text='Quantity 500000';doc.save(b)
   self.assertNotEqual(protected_facts(a),protected_facts(b))
 def test_header_numeric_changes_require_source_review(self):
  with tempfile.TemporaryDirectory() as folder:
   a=Path(folder)/'a.docx';b=Path(folder)/'b.docx';doc=Document();doc.sections[0].header.paragraphs[0].text='Reference 10';doc.save(a)
   doc.sections[0].header.paragraphs[0].text='Reference 20';doc.save(b)
   self.assertNotEqual(protected_facts(a),protected_facts(b))
 def test_simple_formatting_keeps_protected_facts(self):
  with tempfile.TemporaryDirectory() as folder:
   a=Path(folder)/'a.docx';b=Path(folder)/'b.docx';doc=Document();p=doc.add_paragraph('Quantity 5');doc.save(a);p.runs[0].bold=True;doc.save(b)
   self.assertEqual(protected_facts(a),protected_facts(b))
