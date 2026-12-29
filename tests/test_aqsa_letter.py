"""كتاب أقصى لحالها على الفورمة الرسمية (aqsa_letter.py): الترتيب، الاتجاه، الغامق، والتذييل."""
import hashlib
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bot' / 'laptop' / 'factory'))
import aqsa_letter as al  # noqa: E402
from docx import Document  # noqa: E402


FOOTER_SHA256 = 'c4c2ae2370633d4686dd74bb50fd2c17d636c7532b7d9822c31e83a71cd08e1b'


class AqsaLetterTest(unittest.TestCase):
    def test_year_follows_baghdad_clock(self):
        from datetime import datetime, timezone
        from unittest import mock
        for utc, year in ((datetime(2026, 12, 31, 20, 59, tzinfo=timezone.utc), '2026'),
                          (datetime(2026, 12, 31, 21, 0, tzinfo=timezone.utc), '2027')):
            with mock.patch.object(al, 'datetime') as clock:
                clock.now.side_effect = lambda tz, utc=utc: utc.astimezone(tz)
                self.assertTrue(al.blank_date().endswith(year))

    def build(self, name):
        cfg = json.loads((ROOT / 'examples' / name).read_text(encoding='utf-8'))
        tmp = Path(tempfile.mkdtemp())
        return al.build(cfg, tmp / cfg['file']), cfg

    def test_order_and_bold(self):
        path, cfg = self.build('aqsa_letter_takhweel.json')
        texts = [p.text for p in Document(str(path)).paragraphs]
        self.assertEqual(texts[0], 'العدد:')
        self.assertTrue(texts[1].startswith('التاريخ:'))
        self.assertEqual(texts[2], cfg['to'])
        self.assertEqual(texts[3], cfg['subject'])
        self.assertEqual(texts[4], 'تحية طيبة...')
        self.assertEqual(texts[-2:], ['المدير المفوض', 'حسين حمود عبد'])
        body = Document(str(path)).paragraphs[5]
        bold = [r.text for r in body.runs if r.bold]
        self.assertEqual(bold, ['(أحمد هاشم حمادة)'])
        self.assertNotIn('**', body.text)

    def test_bidi_first_and_footer(self):
        path, _ = self.build('aqsa_letter_kashf_hisab.json')
        with zipfile.ZipFile(path) as z:
            doc = z.read('word/document.xml').decode('utf-8')
            footers = ''.join(z.read(n).decode('utf-8') for n in z.namelist() if n.startswith('word/footer'))
            media = {hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist() if n.startswith('word/media/')}
        self.assertIn('<w:pPr><w:bidi/>', doc)          # الـ Word يقرا الاتجاه
        # التذييل المعتمد (2026-12-29): الأرقام الثلاثة والإيميلين داخل صورة، فنتأكد إنها هي نفسها
        self.assertIn(FOOTER_SHA256, media)
        self.assertNotIn('حسين حمود', footers)          # التوقيع بالكتاب مو بالتذييل


if __name__ == '__main__':
    unittest.main()
