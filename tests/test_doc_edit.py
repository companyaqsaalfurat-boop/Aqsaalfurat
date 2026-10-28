"""المرحلة 3: تعديل الكتب فقرة فقرة. النسخ، الترويسة، المبالغ المربوطة، والمعاينة PDF."""
import hashlib
import io
import json
import shutil
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _doc_fixture as fx  # noqa: E402
from docx import Document  # noqa: E402

FACTORY = Path(__file__).resolve().parents[1] / 'bot' / 'laptop' / 'factory'
import doc_edit as de  # noqa: E402
import office  # noqa: E402
from tafqit import money, tafqit  # noqa: E402

TEMPLATE = Path(__file__).resolve().parents[1] / 'bot' / 'laptop' / 'templates' / 'الجزء الرابع - مقاولات.docx'


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def parts(path, skip=('word/document.xml',)):
    with zipfile.ZipFile(path) as z:
        return {n: z.read(n) for n in z.namelist() if n not in skip}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.doc = self.dir / 'letter.docx'
        self.total = fx.build(self.doc)
        self.req = 0

    def tearDown(self):
        self.tmp.cleanup()

    def rid(self):
        self.req += 1
        return 'req-%08d' % self.req

    def cur_sha(self):
        return de.list_versions(self.doc)['sha256']

    def apply(self, ops):
        return de.edit(self.doc, ops, self.cur_sha(), self.rid())

    def texts(self, path=None):
        d = Document(str(path or self._cur_file()))
        out = [p.text for p in d.paragraphs]
        for t in d.tables:
            for r in t.rows:
                out.extend(c.text for c in r.cells)
        return out

    def _cur_file(self):
        data, n, m = de.current(self.doc)
        return de.versions_dir(self.doc) / ('v%d.docx' % n) if m else self.doc


class ParagraphEdits(Base):
    def test_listing_has_stable_ids_and_protected_parts(self):
        r = de.read_paras(self.doc)
        ids = {p['id']: p['text'] for p in r['paragraphs']}
        self.assertEqual(ids['p1'], 'التاريخ: 25/10/2026')
        self.assertEqual(ids['t0.r1.c2.p0'], '1,500')
        self.assertTrue(any(fx.EMAIL in x['text'] for x in r['protected']))
        self.assertTrue(r['boq']['tables'][0]['consistent'])
        self.assertEqual(r['sha256'], sha(self.doc))

    def test_replace_across_split_runs_keeps_formatting(self):
        # الجملة مقسومة على run عادي وrun غامق عند الحرف 22
        res = self.apply([{'op': 'replace_text', 'old': 'عرضنا لتجهيز', 'new': 'عرضنا الفني لتجهيز'}])
        self.assertEqual(res['version'], 1)
        d = Document(res['file'])
        p = d.paragraphs[4]
        self.assertIn('عرضنا الفني لتجهيز', p.text)
        self.assertEqual(len(p.runs), 2)
        self.assertFalse(p.runs[0].bold)
        self.assertTrue(p.runs[1].bold)

    def test_delete_word_collapses_space(self):
        self.apply([{'op': 'delete_text', 'text': 'المذكورة '}])
        self.assertIn('المواد ادناه', self.texts()[4].replace('  ', ' '))
        self.assertNotIn('  ', self.texts()[4])

    def test_ambiguous_and_missing_text_are_refused(self):
        with self.assertRaisesRegex(de.DocEditError, 'TEXT_NOT_UNIQUE'):
            self.apply([{'op': 'replace_text', 'old': 'دينار', 'new': 'د.ع'}])
        with self.assertRaisesRegex(de.DocEditError, 'TEXT_NOT_FOUND'):
            self.apply([{'op': 'replace_text', 'old': 'غير موجود أبداً', 'new': 'x'}])
        self.assertFalse(de.versions_dir(self.doc).exists() and (de.versions_dir(self.doc) / 'v1.docx').exists())

    def test_replace_paragraph_needs_the_text_the_user_saw(self):
        with self.assertRaises(de.DocEditError) as c:
            self.apply([{'op': 'replace_paragraph', 'id': 'p7', 'expect': 'نص قديم', 'text': 'x'}])
        self.assertEqual((c.exception.code, c.exception.status), ('PARAGRAPH_CHANGED', 409))
        self.apply([{'op': 'replace_paragraph', 'id': 'p7', 'expect': 'المدير المفوض / حسين حمود عبد',
                     'text': 'المدير المفوض / حسين حمود عبد الله'}])
        self.assertIn('المدير المفوض / حسين حمود عبد الله', self.texts())

    def test_listing_follows_the_current_version(self):
        a = self.apply([{'op': 'set_date', 'new': '30/10'}])
        r = de.read_paras(self.doc)
        self.assertEqual(r['sha256'], a['sha256'])
        self.assertIn('التاريخ: 30/10/2026', [p['text'] for p in r['paragraphs']])
        de.revert(self.doc, a['sha256'], self.rid())
        self.assertIn('التاريخ: 25/10/2026', [p['text'] for p in de.read_paras(self.doc)['paragraphs']])

    def test_dry_run_shows_before_after_and_writes_nothing(self):
        r = de.edit(self.doc, [{'op': 'set_date', 'new': '30/10'}], dry=True)
        self.assertEqual(r['changes'][0]['before'], 'التاريخ: 25/10/2026')
        self.assertEqual(r['changes'][0]['after'], 'التاريخ: 30/10/2026')
        self.assertFalse(de.versions_dir(self.doc).exists())


class Dates(Base):
    def test_letter_date_wins_over_other_dates(self):
        self.apply([{'op': 'set_date', 'new': '30/10'}])
        t = self.texts()
        self.assertIn('التاريخ: 30/10/2026', t)
        self.assertTrue(any('30/12/2026' in x for x in t), 'تاريخ نفاذ العرض ما ينمس')

    def test_explicit_old_date_and_validation(self):
        self.apply([{'op': 'set_date', 'old': '30/12/2026', 'new': '15/01/2027'}])
        self.assertTrue(any('15/1/2027' in x for x in self.texts()))
        with self.assertRaisesRegex(de.DocEditError, 'INVALID_DATE'):
            self.apply([{'op': 'set_date', 'new': '31/02'}])

    def test_ambiguous_dates_without_letter_line(self):
        self.apply([{'op': 'replace_paragraph', 'id': 'p1', 'expect': 'التاريخ: 25/10/2026',
                     'text': 'بتاريخ 25/10/2026'}])
        with self.assertRaisesRegex(de.DocEditError, 'DATE_AMBIGUOUS'):
            self.apply([{'op': 'set_date', 'new': '30/10'}])

    def test_textual_signature_date(self):
        d = Document(str(self.doc))
        d.add_paragraph('تم التوقيع في اليوم [25] من الشهر [10] من السنة [2026]')
        d.save(str(self.doc))
        self.apply([{'op': 'set_date', 'old': '25/10/2026', 'new': '30/10'}])
        self.assertIn('تم التوقيع في اليوم [30] من الشهر [10] من السنة [2026]', self.texts())


class Amounts(Base):
    def test_unit_price_reprices_rows_total_words_and_letter(self):
        # سعر المفرد للبند الثاني 12,500 ← 13,000: الصف 200×13,000 = 2,600,000 والمجموع الكلي
        res = self.apply([{'op': 'reprice', 'table': 0, 'row': 2, 'field': 'unit', 'value': 13000}])
        new_total = self.total + 200 * 500
        t = self.texts()
        self.assertIn('13,000', t)
        self.assertIn('2,600,000', t)
        self.assertIn(money(new_total), t)
        self.assertNotIn(money(self.total), t)
        letter = [x for x in t if x.startswith('مجموع العطاء')][0]
        self.assertIn(tafqit(new_total), letter)
        self.assertNotIn(tafqit(self.total), letter)
        self.assertTrue(res['boq']['tables'][0]['consistent'])
        self.assertEqual(res['boq']['tables'][0]['grand'], new_total)

    def test_quantity_change_recomputes(self):
        self.apply([{'op': 'reprice', 'table': 0, 'row': 1, 'field': 'qty', 'value': 2000}])
        new_total = self.total + 1000 * 1500
        t = self.texts()
        self.assertIn('2,000 عدد', t)
        self.assertIn('3,000,000', t)
        self.assertIn(money(new_total), t)

    def test_number_that_contradicts_the_boq_is_refused(self):
        # تغيير مجموع العطاء لرقم ما يطابق جدول الكميات
        with self.assertRaises(de.DocEditError) as c:
            self.apply([{'op': 'set_amount', 'old': self.total, 'new': 6000000}])
        self.assertEqual(c.exception.code, 'AMOUNT_BOQ_MISMATCH')
        with self.assertRaisesRegex(de.DocEditError, 'AMOUNT_BOQ_MISMATCH'):
            self.apply([{'op': 'replace_paragraph', 'id': 't0.r1.c3.p0', 'expect': '1,500,000', 'text': '1,600,000'}])
        self.assertFalse((de.versions_dir(self.doc) / 'v1.docx').exists())

    def test_total_cell_only_leaves_a_stale_total_refused(self):
        with self.assertRaisesRegex(de.DocEditError, 'AMOUNT_BOQ_MISMATCH|AMOUNT_STALE_TOTAL'):
            self.apply([{'op': 'replace_text', 'old': money(self.total), 'new': '9,999,999', 'id': 't0.r4.c3.p0'}])

    def test_amount_outside_the_boq_updates_number_and_words(self):
        d = Document(str(self.doc))
        d.add_paragraph('قيمة التأمينات الأولية 2,500,000 (فقط %s).' % tafqit(2500000))
        d.save(str(self.doc))
        # 2,500,000 هي أيضاً مبلغ سطر 2 بالجدول؛ التغيير بكل مكان يخالف الجدول ← مرفوض
        with self.assertRaisesRegex(de.DocEditError, 'AMOUNT_BOQ_MISMATCH'):
            self.apply([{'op': 'set_amount', 'old': 2500000, 'new': 3000000}])
        d = Document(str(self.doc))
        d.add_paragraph('كفالة 7,000,000 (فقط %s).' % tafqit(7000000))
        d.save(str(self.doc))
        self.apply([{'op': 'set_amount', 'old': 7000000, 'new': 7500000}])
        line = [x for x in self.texts() if x.startswith('كفالة')][0]
        self.assertIn('7,500,000', line)
        self.assertIn(tafqit(7500000), line)

    def test_words_in_an_unofficial_form_block_the_change(self):
        d = Document(str(self.doc))
        d.add_paragraph('كفالة 7,000,000 فقط سبعة ملايين دينار')
        d.save(str(self.doc))
        with self.assertRaisesRegex(de.DocEditError, 'AMOUNT_WORDS_UNMATCHED'):
            self.apply([{'op': 'set_amount', 'old': 7000000, 'new': 8000000}])

    def test_invalid_amounts(self):
        for bad in (-5, 'abc', True, 10 ** 20):
            with self.assertRaisesRegex(de.DocEditError, 'INVALID_AMOUNT'):
                de.edit(self.doc, [{'op': 'set_amount', 'old': bad, 'new': 1}], dry=True)


class Versions(Base):
    def test_original_is_never_overwritten_and_versions_chain(self):
        original = self.doc.read_bytes()
        a = self.apply([{'op': 'set_date', 'new': '30/10'}])
        b = self.apply([{'op': 'replace_text', 'old': 'عرضنا', 'new': 'عرضنا الكريم'}])
        self.assertEqual(self.doc.read_bytes(), original)
        self.assertEqual((a['version'], b['version']), (1, 2))
        self.assertEqual(b['previous_sha'], a['sha256'])
        vs = de.list_versions(self.doc)
        self.assertEqual([v['n'] for v in vs['versions']], [0, 1, 2])
        self.assertEqual(vs['sha256'], b['sha256'])
        self.assertEqual(sha(de.versions_dir(self.doc) / 'v0.docx'), hashlib.sha256(original).hexdigest())

    def test_stale_expected_hash_is_a_409(self):
        old = self.cur_sha()
        self.apply([{'op': 'set_date', 'new': '30/10'}])
        with self.assertRaises(de.DocEditError) as c:
            de.edit(self.doc, [{'op': 'replace_text', 'old': 'عرضنا', 'new': 'x'}], old, self.rid())
        self.assertEqual((c.exception.code, c.exception.status), ('VERSION_CONFLICT', 409))
        with self.assertRaisesRegex(de.DocEditError, 'EXPECTED_SHA_REQUIRED'):
            de.edit(self.doc, [{'op': 'set_date', 'new': '1/11'}], None, self.rid())
        with self.assertRaisesRegex(de.DocEditError, 'REQUEST_ID_REQUIRED'):
            de.edit(self.doc, [{'op': 'set_date', 'new': '1/11'}], self.cur_sha(), '')

    def test_replayed_request_returns_same_version_and_changed_payload_conflicts(self):
        sha0 = self.cur_sha()
        ops = [{'op': 'set_date', 'new': '30/10'}]
        a = de.edit(self.doc, ops, sha0, 'same-request-1')
        again = de.edit(self.doc, ops, sha0, 'same-request-1')
        self.assertTrue(again['repeated'])
        self.assertEqual(again['sha256'], a['sha256'])
        self.assertEqual(len(de.list_versions(self.doc)['versions']), 2)
        with self.assertRaisesRegex(de.DocEditError, 'IDEMPOTENCY_CONFLICT'):
            de.edit(self.doc, [{'op': 'set_date', 'new': '1/11'}], sha0, 'same-request-1')

    def test_unchanged_edit_is_refused(self):
        with self.assertRaisesRegex(de.DocEditError, 'UNCHANGED'):
            self.apply([{'op': 'replace_text', 'old': 'عرضنا', 'new': 'عرضنا'}])

    def test_revert_creates_a_new_version_with_the_old_bytes(self):
        v0 = self.cur_sha()
        self.apply([{'op': 'set_date', 'new': '30/10'}])
        r = de.revert(self.doc, self.cur_sha(), self.rid())
        self.assertEqual(r['version'], 2)
        self.assertEqual(r['sha256'], v0)
        self.assertIn('التاريخ: 25/10/2026', self.texts())
        # الرجوع مرة ثانية = تراجع عن التراجع، وماكو شي ينمسح
        r2 = de.revert(self.doc, self.cur_sha(), self.rid())
        self.assertEqual(r2['version'], 3)
        self.assertIn('التاريخ: 30/10/2026', self.texts())
        self.assertEqual(len(list(de.versions_dir(self.doc).glob('v*.docx'))), 4)
        with self.assertRaises(de.DocEditError) as c:
            de.revert(self.doc, v0, self.rid())     # بصمة قديمة
        self.assertEqual(c.exception.status, 409)

    def test_revert_without_history(self):
        with self.assertRaisesRegex(de.DocEditError, 'NO_PREVIOUS_VERSION'):
            de.revert(self.doc, self.cur_sha(), self.rid())

    def test_corrupt_inputs(self):
        bad = self.dir / 'bad.docx'
        bad.write_bytes(b'not a zip')
        with self.assertRaisesRegex(de.DocEditError, 'NOT_DOCX'):
            de.read_paras(bad)
        macro = self.dir / 'macro.docx'
        with zipfile.ZipFile(macro, 'w') as z:
            z.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')
            z.writestr('word/vbaProject.bin', b'x')
        with self.assertRaisesRegex(de.DocEditError, 'MACRO_DOCUMENT_REFUSED'):
            de.read_paras(macro)


class HeaderAndFooterSurvive(Base):
    def test_every_other_part_is_byte_identical(self):
        before = parts(self.doc)
        res = self.apply([{'op': 'set_date', 'new': '30/10'},
                          {'op': 'reprice', 'table': 0, 'row': 3, 'field': 'unit', 'value': 32000},
                          {'op': 'delete_text', 'text': 'المذكورة '}])
        after = parts(res['file'])
        self.assertEqual(set(before), set(after))
        for name in before:
            self.assertEqual(before[name], after[name], name)
        self.assertTrue(any(n.startswith('word/footer') for n in after))
        self.assertTrue(any(n.startswith('word/media/') for n in after), 'صورة الترويسة')
        footer = next(v for k, v in after.items() if k.startswith('word/footer')).decode()
        self.assertIn(fx.EMAIL, footer)
        self.assertIn('cx="1560000"', footer)

    @unittest.skipUnless(shutil.which('soffice') or shutil.which('libreoffice'), 'LibreOffice غير موجود بهالبيئة')
    def test_pdf_header_and_email_box_look_the_same(self):
        from pypdf import PdfReader
        first = de.render_pdf(self.doc)
        self.assertGreaterEqual(first['pages'], 1)
        self.apply([{'op': 'set_date', 'new': '30/10'},
                    {'op': 'reprice', 'table': 0, 'row': 2, 'field': 'unit', 'value': 13000}])
        second = de.render_pdf(self.doc)
        self.assertEqual(second['version'], 1)
        self.assertEqual(second['pages'], first['pages'])
        a, b = PdfReader(first['pdf']).pages[0], PdfReader(second['pdf']).pages[0]
        # عرض المربع يعتمد على خطوط الجهاز (LibreOffice على CI يقص آخر حرفين)؛ المهم إن التعديل ما يغيّره
        email_line = lambda page: next(l for l in page.extract_text().splitlines() if '@' in l)
        self.assertEqual(email_line(a), email_line(b), 'مربع الإيميل بالتذييل')
        self.assertIn(fx.EMAIL.split('@')[0] + '@aqsaalfurat', email_line(b))
        for page in (a, b):
            text = page.extract_text()
            self.assertIn('07716428069', text)
            self.assertEqual(len(list(page.images)), 1, 'صورة الترويسة')
        self.assertEqual([i.data for i in a.images], [i.data for i in b.images], 'نفس صورة الترويسة')
        self.assertIn('30/10/2026', b.extract_text())
        self.assertNotIn('25/10/2026', b.extract_text())
        # المعاينة تنعاد من الكاش لنفس النسخة
        self.assertEqual(de.render_pdf(self.doc)['engine'], 'cache')

    @unittest.skipUnless(TEMPLATE.is_file(), 'نموذج الشركة غير موجود')
    def test_real_company_template(self):
        """كتاب حقيقي (الجزء الرابع، 351 فقرة وتذييل): تعديل كلمة وتاريخ، والتذييل والأنماط يبقون بايت ببايت."""
        real = self.dir / 'part4.docx'
        shutil.copy(TEMPLATE, real)
        listing = de.read_paras(real)
        self.assertGreater(len(listing['paragraphs']), 100)
        before = parts(real)
        res = de.edit(real, [{'op': 'replace_text', 'old': 'استمارات العطاء', 'new': 'استمارات العطاء (نسخة معدّلة)'}],
                      listing['sha256'], 'real-doc-1')
        after = parts(res['file'])
        self.assertEqual(before, after)
        d = Document(res['file'])           # python-docx يفتحه
        self.assertTrue(any('نسخة معدّلة' in p.text for p in d.paragraphs))
        self.assertEqual(sha(real), listing['sha256'])


class OfficeOps(Base):
    """نفس الأوامر اللي يستدعيها agent.ps1 عبر office.py."""

    def run_op(self, **req):
        return office.OPS[req['op']](req)

    def test_doc_ops_roundtrip_through_office_py(self):
        r = self.run_op(op='doc_paras', path=str(self.doc))
        self.assertEqual(r['paragraphs'][0]['id'], 'p0')
        ed = self.run_op(op='doc_edit', path=str(self.doc), ops=[{'op': 'set_date', 'new': '30/10'}],
                         expect=r['sha256'], request='office-1')
        self.assertEqual(ed['version'], 1)
        self.assertEqual(self.run_op(op='doc_versions', path=str(self.doc))['current'], 1)
        rv = self.run_op(op='doc_revert', path=str(self.doc), expect=ed['sha256'], request='office-2')
        self.assertEqual(rv['sha256'], r['sha256'])

    def test_office_main_reports_stable_error_code(self):
        req = self.dir / 'req.json'
        req.write_text(json.dumps({'op': 'doc_edit', 'path': str(self.doc), 'ops': [{'op': 'set_date', 'new': '30/10'}],
                                   'expect': 'a' * 64, 'request': 'office-3'}), 'utf-8')
        buf = io.StringIO()
        old, sys.stdout = sys.stdout, buf
        try:
            office.main([str(req)])
        finally:
            sys.stdout = old
        out = json.loads(buf.getvalue())
        self.assertFalse(out['ok'])
        self.assertEqual((out['code'], out['status']), ('VERSION_CONFLICT', 409))

    def test_pdf_delete_and_crop(self):
        from pypdf import PdfReader, PdfWriter
        src = self.dir / 'in.pdf'
        w = PdfWriter()
        for _ in range(4):
            w.add_blank_page(width=595, height=842)
        with open(src, 'wb') as fh:
            w.write(fh)
        out = self.dir / 'out.pdf'
        r = self.run_op(op='pdf_delete_pages', path=str(src), out=str(out), pages='2,4')
        self.assertEqual((r['pages'], r['deleted']), (2, [2, 4]))
        with self.assertRaises(ValueError):
            self.run_op(op='pdf_delete_pages', path=str(src), out=str(out), pages='1-4')
        with self.assertRaises(ValueError):
            self.run_op(op='pdf_delete_pages', path=str(src), out=str(out))
        crop = self.dir / 'crop.pdf'
        self.run_op(op='pdf_crop', path=str(src), out=str(crop), left=10, right=20, top=30, bottom=40, pages='1')
        pages = PdfReader(crop).pages
        self.assertEqual(float(pages[0].mediabox.width), 565)
        self.assertEqual(float(pages[0].mediabox.height), 772)
        self.assertEqual(float(pages[1].mediabox.width), 595)
        with self.assertRaises(ValueError):
            self.run_op(op='pdf_crop', path=str(src), out=str(crop), left=300, right=300)


if __name__ == '__main__':
    unittest.main()
