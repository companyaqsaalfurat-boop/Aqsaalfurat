#!/usr/bin/env python3
"""تعديل كتب Word بدون Word: فقرة فقرة، بنسخ ما تنكتب فوق الأصل، والترويسة والتذييل ما ينمسّون.

الفكرة (المرحلة 3 من خطة التحسين):
  • الملف ينقرأ فقرات بمعرّفات ثابتة (p12 لفقرة المتن، t0.r2.c3.p0 لفقرة داخل جدول).
  • التعديل = قائمة أوامر صغيرة (استبدال فقرة، استبدال/حذف كلمة، تاريخ، مبلغ، سعر مفرد).
  • نكتب word/document.xml بس؛ باقي أجزاء الملف (الترويسة، التذييل، الصور، الأنماط) تنسخ بايت ببايت.
  • كل تعديل نسخة جديدة بمجلد «<اسم الملف>.versions»: بصمة، رقم طلب (تكرار نفس الطلب ما يسوي نسخة ثانية)،
    وإذا النسخة الحالية تغيّرت من يوم ما قرأها المستخدم يرجع تعارض (409) بدل ما نكتب فوقها.
  • المبالغ مربوطة: تغيير رقم يغيّر تفقيطه (tafqit.py)، وسعر المفرد يعيد مجموع السطر والمجموع الكلي،
    وأي تعديل يخلّي جدول الكميات يخالف نفسه (أو يبقي مبلغ قديم) ينرفض.

الاستخدام من agent.ps1 عبر office.py (أوامر doc_*)، أو مباشرة:
    python doc_edit.py paras  كتاب.docx
    python doc_edit.py edit   كتاب.docx --ops ops.json --expect <sha> --request <uuid> [--dry]
    python doc_edit.py revert كتاب.docx --expect <sha> --request <uuid> [--to 2]
    python doc_edit.py versions كتاب.docx
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import os
import re
import sys
import time
import zipfile
from pathlib import Path

from lxml import etree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tafqit import money, tafqit  # noqa: E402

W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
W = '{%s}' % W_NS
XML_SPACE = '{http://www.w3.org/XML/1998/namespace}space'
DOC_PART = 'word/document.xml'
MAX_DOCX_BYTES = 40 * 1024 * 1024
MAX_VERSIONS = 50
MAX_OPS = 40
OUT_LIMIT = 55000          # نتيجة الأمر لازم تدخل بحد نتيجة مهمة اللابتوب (60000)

_AR_DIGITS = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'
_AR_MAP = {ord(c): str(i % 10) for i, c in enumerate(_AR_DIGITS)}
_TO_AR = {str(i): '٠١٢٣٤٥٦٧٨٩'[i] for i in range(10)}


class DocEditError(Exception):
    """خطأ بكود ثابت (مثل REVIEW workflow). status 409 للتعارض."""

    def __init__(self, code, detail='', status=422):
        super().__init__(code + (': ' + detail if detail else ''))
        self.code, self.detail, self.status = code, detail, status


def norm(s):
    """يوحّد الأرقام العربية/الفارسية للإنكليزية حرف بحرف (الأطوال ما تتغير)."""
    return s.translate(_AR_MAP)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


# ------------------------------------------------------------------ قراءة الملف

def _read_zip(path):
    path = Path(path)
    if not path.is_file() or path.is_symlink():
        raise DocEditError('SOURCE_NOT_FILE')
    if path.stat().st_size > MAX_DOCX_BYTES:
        raise DocEditError('SOURCE_TOO_LARGE')
    data = path.read_bytes()
    return data


def _load(data):
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
        names = zf.namelist()
        if DOC_PART not in names:
            raise DocEditError('NOT_DOCX')
        if any(n.lower().endswith(('vbaproject.bin',)) for n in names):
            raise DocEditError('MACRO_DOCUMENT_REFUSED')
        parser = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False)
        root = etree.fromstring(zf.read(DOC_PART), parser)
    except zipfile.BadZipFile as exc:
        raise DocEditError('NOT_DOCX') from exc
    except etree.XMLSyntaxError as exc:
        raise DocEditError('DOCUMENT_XML_INVALID') from exc
    return zf, root


def _own_runs(p):
    """runs الفقرة نفسها (مو اللي بمربعات النص أو الرسومات جواها)."""
    for r in p.iter(W + 'r'):
        a, skip = r.getparent(), False
        while a is not None and a is not p:
            if a.tag in (W + 'txbxContent', W + 'drawing', W + 'pict', W + 'object'):
                skip = True
                break
            a = a.getparent()
        if not skip:
            yield r


def _chars(p):
    """(نص الفقرة، قائمة بنفس الطول: (عنصر w:t، موضع) أو None لتاب/سطر جديد)."""
    text, where = [], []
    for r in _own_runs(p):
        for ch in r:
            if ch.tag == W + 't':
                s = ch.text or ''
                text.append(s)
                where.extend((ch, i) for i in range(len(s)))
            elif ch.tag == W + 'tab':
                text.append('\t')
                where.append(None)
            elif ch.tag in (W + 'br', W + 'cr'):
                text.append('\n')
                where.append(None)
            elif ch.tag == W + 'noBreakHyphen':
                text.append('-')
                where.append(None)
    return ''.join(text), where


def ptext(p):
    return _chars(p)[0]


def _has_objects(p):
    return any(True for _ in p.iter(W + 'drawing', W + 'pict', W + 'object', W + 'fldChar', W + 'instrText',
                                    W + 'sectPr'))


def _has_breaks(p):
    return any(True for r in _own_runs(p) for c in r if c.tag in (W + 'tab', W + 'br', W + 'cr'))


def enumerate_paragraphs(root):
    """[(id، النوع، العنصر)] بترتيب الوثيقة. فقرات المتن + فقرات خلايا الجداول (المستوى الأول)."""
    body = root.find(W + 'body')
    out, pi, ti = [], 0, 0
    for child in body:
        if child.tag == W + 'p':
            out.append(('p%d' % pi, 'body', child))
            pi += 1
        elif child.tag == W + 'tbl':
            for ri, tr in enumerate(child.findall(W + 'tr')):
                for ci, tc in enumerate(tr.findall(W + 'tc')):
                    for k, p in enumerate(tc.findall(W + 'p')):
                        out.append(('t%d.r%d.c%d.p%d' % (ti, ri, ci, k), 'cell', p))
            ti += 1
    return out


def _by_id(root):
    return {pid: (kind, p) for pid, kind, p in enumerate_paragraphs(root)}


def _tables(root):
    return [c for c in root.find(W + 'body') if c.tag == W + 'tbl']


def protected_digest(zf):
    """بصمة كل جزء غير document.xml (ترويسة، تذييل، صور، أنماط...). لازم ما تتغير بأي تعديل."""
    h = hashlib.sha256()
    for name in sorted(zf.namelist()):
        if name == DOC_PART or name.endswith('/'):
            continue
        h.update(name.encode('utf-8') + b'\0' + zf.read(name))
    return h.hexdigest()


def _header_footer_text(zf):
    out = []
    for name in sorted(zf.namelist()):
        if re.match(r'word/(header|footer)\d*\.xml$', name):
            try:
                r = etree.fromstring(zf.read(name))
            except etree.XMLSyntaxError:
                continue
            t = ' '.join(x.text for x in r.iter(W + 't') if x.text and x.text.strip())
            if t.strip():
                out.append({'part': name, 'text': t.strip()})
    return out


def read_paras(path, start=0, max_items=400, max_text=600):
    data = current(path)[0]          # النسخة الحالية (مو الأصل) حتى الفقرات والبصمة تطابق آخر تعديل
    zf, root = _load(data)
    items, size = [], 0
    allp = enumerate_paragraphs(root)
    for idx, (pid, kind, p) in enumerate(allp):
        if idx < start:
            continue
        text = ptext(p)
        if not text.strip():
            continue
        item = {'id': pid, 'kind': kind, 'text': text[:max_text]}
        if len(text) > max_text:
            item['cut'] = True
        if _has_objects(p):
            item['locked'] = True          # فيها حقل/رسمة: تعديل جزئي بس (استبدال نص)
        size += len(text[:max_text]) + 40
        if len(items) >= max_items or size > OUT_LIMIT:
            return {'sha256': sha256(data), 'paragraphs': items, 'next': idx, 'truncated': True,
                    'protected': _header_footer_text(zf), 'boq': boq_report(root)}
        items.append(item)
    return {'sha256': sha256(data), 'paragraphs': items, 'next': None, 'truncated': False,
            'protected': _header_footer_text(zf), 'boq': boq_report(root)}


# ------------------------------------------------------------------ استبدال بالنص (يحافظ على تنسيق أول run)

def _set_t(t, s):
    t.text = s
    t.set(XML_SPACE, 'preserve')


def replace_span(p, start, end, new):
    text, where = _chars(p)
    if start < 0 or end > len(text) or start >= end:
        raise DocEditError('BAD_SPAN')
    cells = where[start:end]
    if any(c is None for c in cells):
        raise DocEditError('MATCH_SPANS_BREAK', 'النص المطلوب يعبر تاب أو سطر جديد')
    first_t, first_off = cells[0]
    last_t, last_off = cells[-1]
    if first_t is last_t:
        s = first_t.text
        _set_t(first_t, s[:first_off] + new + s[last_off + 1:])
        return
    # النص مقسوم على أكثر من run: الجديد يروح لأول run (تنسيقه يبقى)، والباقي يتشال
    _set_t(first_t, first_t.text[:first_off] + new)
    seen = {id(first_t)}
    for t, _ in cells:
        if id(t) in seen:
            continue
        seen.add(id(t))
        if t is last_t:
            _set_t(t, t.text[last_off + 1:])
        else:
            _set_t(t, '')


def _finds(text, old):
    out, i = [], 0
    while True:
        j = text.find(old, i)
        if j < 0:
            return out
        out.append((j, j + len(old)))
        i = j + len(old)


class Session:
    """جلسة تعديل على نسخة وحدة: تجمع الأوامر والتغييرات (قبل/بعد)."""

    def __init__(self, root):
        self.root = root
        self.changes = []
        self.warnings = []

    def paragraphs(self, scope=None):
        out = enumerate_paragraphs(self.root)
        if scope is not None:
            out = [x for x in out if x[0] in scope]
        return out

    def record(self, pid, before, after, op):
        if before != after:
            self.changes.append({'id': pid, 'op': op, 'before': before, 'after': after})

    # -- أوامر
    def replace_paragraph(self, op):
        pid, expect, new = op.get('id'), op.get('expect'), op.get('text')
        if not isinstance(pid, str) or not isinstance(new, str) or not isinstance(expect, str):
            raise DocEditError('INVALID_OP', 'replace_paragraph يحتاج id وexpect وtext')
        if len(new) > 4000:
            raise DocEditError('TEXT_TOO_LONG')
        found = _by_id(self.root).get(pid)
        if not found:
            raise DocEditError('PARAGRAPH_NOT_FOUND', pid, 404)
        _, p = found
        before = ptext(p)
        if before != expect:
            raise DocEditError('PARAGRAPH_CHANGED', pid, 409)
        if _has_objects(p):
            raise DocEditError('PARAGRAPH_HAS_OBJECTS', pid + ' فيها حقل أو رسمة؛ استعمل استبدال كلمة')
        if _has_breaks(p):
            raise DocEditError('PARAGRAPH_HAS_BREAKS', pid + ' فيها تاب أو سطر جديد؛ استعمل استبدال كلمة')
        ts = [t for r in _own_runs(p) for t in r if t.tag == W + 't']
        if not ts:
            raise DocEditError('PARAGRAPH_EMPTY', pid)
        _set_t(ts[0], new)
        for t in ts[1:]:
            _set_t(t, '')
        self.record(pid, before, ptext(p), 'replace_paragraph')

    def replace_text(self, op, delete=False):
        old = op.get('old') if not delete else op.get('text')
        new = '' if delete else op.get('new')
        if not isinstance(old, str) or not old.strip() or not isinstance(new, str):
            raise DocEditError('INVALID_OP', 'النص المطلوب ناقص')
        if len(old) > 400 or len(new) > 2000:
            raise DocEditError('TEXT_TOO_LONG')
        scope = {op['id']} if isinstance(op.get('id'), str) else None
        if scope and op['id'] not in _by_id(self.root):
            raise DocEditError('PARAGRAPH_NOT_FOUND', op['id'], 404)
        hits = []
        for pid, kind, p in self.paragraphs(scope):
            text = ptext(p)
            for s, e in _finds(text, old):
                hits.append((pid, p, s, e))
        if not hits:
            raise DocEditError('TEXT_NOT_FOUND', old, 404)
        every = bool(op.get('all'))
        if len(hits) > 1 and not every:
            raise DocEditError('TEXT_NOT_UNIQUE', '%d مواضع: %s' % (len(hits), ', '.join(sorted({h[0] for h in hits}))))
        by_p = {}
        for pid, p, s, e in hits:
            by_p.setdefault(pid, (p, []))[1].append((s, e))
        for pid, (p, spans) in by_p.items():
            before = ptext(p)
            for s, e in sorted(spans, reverse=True):
                text = ptext(p)
                if delete and e < len(text) and text[e] == ' ' and (s == 0 or text[s - 1] == ' '):
                    e += 1                       # ما نخلي فراغين ورا الحذف
                replace_span(p, s, e, new)
            self.record(pid, before, ptext(p), 'delete_text' if delete else 'replace_text')

    def delete_paragraph(self, op):
        pid, expect = op.get('id'), op.get('expect')
        found = _by_id(self.root).get(pid) if isinstance(pid, str) else None
        if not found:
            raise DocEditError('PARAGRAPH_NOT_FOUND', str(pid), 404)
        kind, p = found
        before = ptext(p)
        if before != expect:
            raise DocEditError('PARAGRAPH_CHANGED', pid, 409)
        if _has_objects(p):
            raise DocEditError('PARAGRAPH_PROTECTED', pid)
        if kind == 'cell':
            for r in list(_own_runs(p)):
                for t in r.findall(W + 't'):
                    _set_t(t, '')
        else:
            p.getparent().remove(p)
        self.record(pid, before, '', 'delete_paragraph')

    # -- التواريخ
    def set_date(self, op):
        new = norm(str(op.get('new', ''))).strip()
        m = re.fullmatch(r'(\d{1,2})\s*/\s*(\d{1,2})(?:\s*/\s*(\d{4}))?', new)
        if not m:
            raise DocEditError('INVALID_DATE', 'الصيغة: يوم/شهر أو يوم/شهر/سنة')
        nd, nm, ny = int(m.group(1)), int(m.group(2)), m.group(3)
        old = norm(str(op.get('old', ''))).strip() if op.get('old') else None
        rx = re.compile(r'(?<!\d)(\d{1,2})(\s*/\s*)(\d{1,2})(\s*/\s*)(\d{4})(?!\d)')
        textual = re.compile(r'(اليوم\s*\[?\s*)(\d{1,2})(\s*\]?\s*من\s+الشهر\s*\[?\s*)(\d{1,2})'
                             r'(\s*\]?\s*من\s+السنة\s*\[?\s*)(\d{4})')
        spans = []        # (p, pid, start, end, (d,m,y), kind)
        for pid, kind, p in self.paragraphs():
            text = norm(ptext(p))
            for mm in rx.finditer(text):
                d, mo, y = int(mm.group(1)), int(mm.group(3)), int(mm.group(5))
                if not (1 <= mo <= 12 and 1 <= d <= 31):
                    continue
                spans.append((p, pid, mm.start(), mm.end(), (d, mo, y), 'slash'))
            for mm in textual.finditer(text):
                spans.append((p, pid, mm.start(), mm.end(), (int(mm.group(2)), int(mm.group(4)), int(mm.group(6))),
                              'text'))
        if old:
            om = re.fullmatch(r'(\d{1,2})\s*/\s*(\d{1,2})\s*/\s*(\d{4})', old)
            if not om:
                raise DocEditError('INVALID_DATE', 'old لازم يوم/شهر/سنة')
            want = (int(om.group(1)), int(om.group(2)), int(om.group(3)))
            spans = [s for s in spans if s[4] == want]
        if not spans:
            raise DocEditError('DATE_NOT_FOUND', '', 404)
        found = {s[4]: True for s in spans}
        if len(found) > 1 and not old:
            # «غيّر التاريخ»: تاريخ الكتاب هو اللي بسطر «التاريخ:». باقي التواريخ (نفاذ العطاء..) ما تنمس
            head = [s for s in spans if ptext(s[0]).strip().startswith('التاريخ')]
            if head and len({s[4] for s in head}) == 1:
                spans = head
                found = {s[4]: True for s in spans}
        if len(found) > 1:
            lst = ', '.join('%d/%d/%d' % d for d in sorted(found, key=lambda x: (x[2], x[1], x[0])))
            raise DocEditError('DATE_AMBIGUOUS', 'بالكتاب أكثر من تاريخ (%s): حدّد التاريخ القديم' % lst)
        (od, om_, oy), = found.keys()
        y = int(ny) if ny else oy
        try:
            dt.date(y, nm, nd)
        except ValueError as exc:
            raise DocEditError('INVALID_DATE', 'تاريخ غير موجود بالتقويم') from exc
        if (nd, nm, y) == (od, om_, oy):
            raise DocEditError('UNCHANGED_DATE')
        by_p = {}
        for p, pid, s, e, _, kind in spans:
            by_p.setdefault(pid, (p, []))[1].append((s, e, kind))
        for pid, (p, items) in by_p.items():
            before = ptext(p)
            for s, e, kind in sorted(items, reverse=True):
                orig = ptext(p)[s:e]
                if kind == 'slash':
                    new_txt = '%d/%d/%d' % (nd, nm, y)
                    # نفس شكل الكتابة القديمة: فراغات حوالين الشرطة والأرقام العربية
                    sep = re.search(r'\s*/\s*', norm(orig)).group(0)
                    new_txt = new_txt.replace('/', sep)
                else:
                    new_txt = re.sub(r'\d+', lambda mm, it=iter((nd, nm, y)): str(next(it)), norm(orig))
                if any(ch in _AR_DIGITS for ch in orig):
                    new_txt = ''.join(_TO_AR.get(c, c) for c in new_txt)
                replace_span(p, s, e, new_txt)
            self.record(pid, before, ptext(p), 'set_date')

    # -- المبالغ
    def _amount_tokens(self, text, value):
        out = []
        for m in re.finditer(r'(?<![\d,.])\d[\d,]*(?![\d])', norm(text)):
            tok = m.group(0).rstrip(',')
            if tok and int(tok.replace(',', '')) == value:
                out.append((m.start(), m.start() + len(tok), ',' in tok))
        return out

    def replace_amount(self, old, new, scope=None, require_words=True, record_op='set_amount'):
        """يبدّل المبلغ (الرقم + تفقيطه) بكل الفقرات (أو scope). يرجع عدد المواضع."""
        count_num = count_words = 0
        words_old, words_new = tafqit(old), tafqit(new)
        for pid, kind, p in self.paragraphs(scope):
            before = ptext(p)
            toks = self._amount_tokens(before, old)
            word_hits = _finds(before, words_old)
            if require_words and toks and not word_hits and ('لا غير' in before or 'فقط' in before):
                raise DocEditError('AMOUNT_WORDS_UNMATCHED',
                                   pid + ': المبلغ مكتوب بالحروف بصيغة غير التفقيط الرسمي؛ عدّله بتعديل الفقرة')
            # التفقيط أول (نصه أطول ومافيه أرقام، فما يتداخل ويا الأرقام)
            for s, e in sorted(word_hits, reverse=True):
                replace_span(p, s, e, words_new)
                count_words += 1
            for s, e, commas in sorted(self._amount_tokens(ptext(p), old), reverse=True):
                replace_span(p, s, e, money(new) if commas else str(new))
                count_num += 1
            self.record(pid, before, ptext(p), record_op)
        return count_num, count_words

    def set_amount(self, op):
        old, new = _int(op.get('old'), 'old'), _int(op.get('new'), 'new')
        if old == new:
            raise DocEditError('UNCHANGED_AMOUNT')
        n, w = self.replace_amount(old, new)
        if not n and not w:
            raise DocEditError('AMOUNT_NOT_FOUND', money(old), 404)

    def reprice(self, op):
        """سعر مفرد أو كمية بسطر من جدول كميات: المبلغ والمجموع والتفقيط كلها تنحسب."""
        ti, ri = op.get('table'), op.get('row')
        field = op.get('field')
        if field not in ('unit', 'qty') or not isinstance(ti, int) or not isinstance(ri, int):
            raise DocEditError('INVALID_OP', 'reprice يحتاج table وrow وfield (unit أو qty) وvalue')
        value = _int(op.get('value'), 'value')
        boq = _find_boq(self.root, ti)
        if not boq:
            raise DocEditError('BOQ_NOT_FOUND', 'الجدول %s مو جدول كميات معروف' % ti, 404)
        rows = {r['row']: r for r in boq['rows']}
        row = rows.get(ri)
        if not row:
            raise DocEditError('BOQ_ROW_NOT_FOUND', str(ri), 404)
        old_unit, old_qty, old_total = row['unit'], row['qty'], row['total']
        unit = value if field == 'unit' else old_unit
        qty = value if field == 'qty' else old_qty
        if field == 'unit' and unit == old_unit or field == 'qty' and qty == old_qty:
            raise DocEditError('UNCHANGED_AMOUNT')
        total = qty * unit
        old_grand = boq['grand']
        new_grand = old_grand - old_total + total
        tid = 't%d.r%d.c%%d.p0' % (ti, ri)
        cell = lambda col: {tid % col}  # noqa: E731
        if field == 'unit':
            self.replace_amount(old_unit, unit, cell(boq['cols']['unit']), False, 'reprice')
        else:
            self.replace_amount(old_qty, qty, cell(boq['cols']['qty']), False, 'reprice')
        self.replace_amount(old_total, total, cell(boq['cols']['total']), False, 'reprice')
        if boq['grand_row'] is not None and old_grand != new_grand:
            # المجموع الكلي بصف المجموع وبكل مكان ثاني (كتاب العرض...) إلا سطور الأصناف
            skip = {'t%d.r%d.c%d.p0' % (ti, r['row'], boq['cols']['total']) for r in boq['rows']}
            scope = {pid for pid, _, _ in self.paragraphs() if pid not in skip}
            self.replace_amount(old_grand, new_grand, scope, True, 'reprice')


def _int(v, name):
    if isinstance(v, bool):
        raise DocEditError('INVALID_AMOUNT', name)
    if isinstance(v, str):
        v = norm(v).replace(',', '').strip()
        if not re.fullmatch(r'\d{1,15}', v):
            raise DocEditError('INVALID_AMOUNT', name)
        v = int(v)
    if isinstance(v, float) and v == int(v):
        v = int(v)
    if not isinstance(v, int) or v < 0 or v > 10 ** 15:
        raise DocEditError('INVALID_AMOUNT', name)
    return v


# ------------------------------------------------------------------ جدول الكميات (للربط والفحص)

_QTY = ('الكمية',)
_UNIT = ('سعر المفرد', 'سعر الوحدة', 'سعر الوحده')
_TOTAL = ('السعر الإجمالي', 'السعر الاجمالي', 'المبلغ', 'السعر الكلي', 'الإجمالي')


def _first_num(text):
    m = re.search(r'(?<![\d,.])\d[\d,]*', norm(text))
    if not m:
        return None
    tok = m.group(0).rstrip(',')
    try:
        return int(tok.replace(',', ''))
    except ValueError:
        return None


def _find_boq(root, only=None):
    """جداول الكميات: عنوان بيه كمية وسعر مفرد ومبلغ. يرجع قائمة (أو جدول وحد إذا only)."""
    out = []
    for ti, tbl in enumerate(_tables(root)):
        if only is not None and ti != only:
            continue
        trs = tbl.findall(W + 'tr')
        if len(trs) < 3:
            continue
        head = [ptext_cell(tc) for tc in trs[0].findall(W + 'tc')]
        col = {}
        for ci, h in enumerate(head):
            if 'qty' not in col and any(k in h for k in _QTY):
                col['qty'] = ci
            elif 'unit' not in col and any(k in h for k in _UNIT):
                col['unit'] = ci
            elif 'total' not in col and any(k in h for k in _TOTAL):
                col['total'] = ci
        if set(col) != {'qty', 'unit', 'total'}:
            continue
        rows, grand_row, grand = [], None, None
        for ri, tr in enumerate(trs[1:], start=1):
            cells = tr.findall(W + 'tc')
            if len(cells) <= max(col.values()):
                # صف المجموع غالباً خلاياه مدموجة: نأخذ آخر رقم بالصف
                nums = [n for n in (_first_num(ptext_cell(c)) for c in cells) if n is not None]
                if ri == len(trs) - 1 and nums:
                    grand_row, grand = ri, nums[-1]
                continue
            texts = [ptext_cell(c) for c in cells]
            qty, unit, total = (_first_num(texts[col[k]]) for k in ('qty', 'unit', 'total'))
            label = ' '.join(texts)
            if ri == len(trs) - 1 and ('المجموع' in label or 'الاجمالي' in label or 'الإجمالي' in label
                                       or qty is None or unit is None):
                if total is not None:
                    grand_row, grand = ri, total
                continue
            if qty is None or unit is None or total is None:
                continue
            rows.append({'row': ri, 'qty': qty, 'unit': unit, 'total': total, 'words': 'لا غير' in texts[col['total']]})
        if rows:
            if grand is None:
                grand = sum(r['total'] for r in rows)
            out.append({'table': ti, 'cols': col, 'rows': rows, 'grand_row': grand_row, 'grand': grand})
    if only is not None:
        return out[0] if out else None
    return out


def ptext_cell(tc):
    return ' '.join(ptext(p) for p in tc.findall(W + 'p')).strip()


def boq_issues(root):
    """مشاكل جداول الكميات: مفتاح ثابت لكل مشكلة حتى نقارن قبل/بعد."""
    issues = {}
    for b in _find_boq(root):
        ti, cols = b['table'], b['cols']
        trs = _tables(root)[ti].findall(W + 'tr')
        for r in b['rows']:
            if r['qty'] * r['unit'] != r['total']:
                issues['t%d.r%d.row_total' % (ti, r['row'])] = 'المبلغ %s لا يساوي الكمية × السعر (%s)' % (
                    money(r['total']), money(r['qty'] * r['unit']))
            if r['words']:
                cell = trs[r['row']].findall(W + 'tc')[cols['total']]
                if tafqit(r['total']) not in ptext_cell(cell):
                    issues['t%d.r%d.words' % (ti, r['row'])] = 'تفقيط مبلغ السطر لا يطابق الرقم'
        s = sum(r['total'] for r in b['rows'])
        if b['grand_row'] is not None and s != b['grand']:
            issues['t%d.grand' % ti] = 'المجموع الكلي %s لا يساوي مجموع السطور %s' % (money(b['grand']), money(s))
    return issues


def boq_report(root):
    out = []
    issues = boq_issues(root)
    for b in _find_boq(root):
        out.append({'table': b['table'], 'rows': len(b['rows']), 'grand': b['grand'], 'cols': b['cols'],
                    'items': [{k: r[k] for k in ('row', 'qty', 'unit', 'total')} for r in b['rows']],
                    'consistent': not any(k.startswith('t%d.' % b['table']) for k in issues)})
    return {'tables': out, 'issues': sorted(issues.values())}


def amounts_gate(before_root, after_root):
    """يرفض أي تعديل يخلّي المبالغ تخالف جدول الكميات أو يخلّي مجموع قديم بالكتاب."""
    b_issues, a_issues = boq_issues(before_root), boq_issues(after_root)
    new = {k: v for k, v in a_issues.items() if k not in b_issues}
    if new:
        raise DocEditError('AMOUNT_BOQ_MISMATCH', '؛ '.join(sorted(new.values())), 422)
    b_boq = {b['table']: b for b in _find_boq(before_root)}
    for a in _find_boq(after_root):
        old = b_boq.get(a['table'])
        if not old or old['grand'] == a['grand']:
            continue
        stale = Session(after_root)._amount_tokens('\n'.join(ptext(p) for _, _, p in enumerate_paragraphs(after_root)),
                                                    old['grand'])
        if stale:
            raise DocEditError('AMOUNT_STALE_TOTAL',
                               'المجموع القديم %s بعده موجود بالكتاب' % money(old['grand']), 422)


OPS = ('replace_paragraph', 'replace_text', 'delete_text', 'delete_paragraph', 'set_date', 'set_amount', 'reprice')


def apply_ops(root, ops):
    if not isinstance(ops, list) or not ops or len(ops) > MAX_OPS:
        raise DocEditError('INVALID_OPS', 'من 1 إلى %d أمر' % MAX_OPS)
    s = Session(root)
    for op in ops:
        if not isinstance(op, dict) or op.get('op') not in OPS:
            raise DocEditError('INVALID_OP', str(op.get('op') if isinstance(op, dict) else op))
        name = op['op']
        if name == 'replace_paragraph':
            s.replace_paragraph(op)
        elif name == 'replace_text':
            s.replace_text(op)
        elif name == 'delete_text':
            s.replace_text(op, delete=True)
        elif name == 'delete_paragraph':
            s.delete_paragraph(op)
        elif name == 'set_date':
            s.set_date(op)
        elif name == 'set_amount':
            s.set_amount(op)
        else:
            s.reprice(op)
    return s


def _serialize(zf, root):
    xml = etree.tostring(root, xml_declaration=True, encoding='UTF-8', standalone=True)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as out:
        for info in zf.infolist():
            data = xml if info.filename == DOC_PART else zf.read(info.filename)
            # ZipInfo جديد: writestr يعدّل الكائن، وما نريد نخرب ملف المصدر
            zi = zipfile.ZipInfo(info.filename, info.date_time)
            zi.compress_type, zi.external_attr = info.compress_type, info.external_attr
            out.writestr(zi, data)
    return buf.getvalue()


def edit_bytes(data, ops):
    """يطبّق الأوامر على بايتات docx ويرجع (بايتات جديدة، تغييرات). document.xml بس يتبدّل."""
    zf, root = _load(data)
    _, before_root = _load(data)
    session = apply_ops(root, ops)
    if not session.changes:
        raise DocEditError('UNCHANGED_REVISION')
    amounts_gate(before_root, root)
    new = _serialize(zf, root)
    zf2 = zipfile.ZipFile(io.BytesIO(new))
    if protected_digest(zf2) != protected_digest(zf):
        raise DocEditError('HEADER_FOOTER_CHANGED', 'الترويسة أو التذييل تغيّرت؛ ما نحفظ', 500)
    _load(new)    # لازم يرجع يتفتح
    return new, session.changes


# ------------------------------------------------------------------ النسخ (R21: بصمة، ما نكتب فوق الأصل، 409 بالتعارض)

class _Lock:
    def __init__(self, path):
        self.path = path

    def __enter__(self):
        for _ in range(100):
            try:
                self.fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                return self
            except FileExistsError:
                try:
                    if time.time() - os.path.getmtime(self.path) > 60:
                        os.unlink(self.path)
                except OSError:
                    pass
                time.sleep(0.1)
        raise DocEditError('DOCUMENT_BUSY', '', 409)

    def __exit__(self, *a):
        os.close(self.fd)
        try:
            os.unlink(self.path)
        except OSError:
            pass


def versions_dir(path):
    p = Path(path)
    return p.with_name(p.stem + '.versions')


def _manifest(path):
    d = versions_dir(path)
    f = d / 'manifest.json'
    if f.is_file():
        return json.loads(f.read_text('utf-8'))
    return None


def _write_manifest(path, m):
    d = versions_dir(path)
    tmp = d / 'manifest.json.tmp'
    tmp.write_text(json.dumps(m, ensure_ascii=False, indent=1), 'utf-8')
    os.replace(tmp, d / 'manifest.json')


def current(path):
    """(بايتات النسخة الحالية، رقمها، المانيفست أو None). قبل أول تعديل الحالية = الملف الأصلي."""
    m = _manifest(path)
    if not m:
        return _read_zip(path), 0, None
    last = m['versions'][-1]
    return (versions_dir(path) / last['file']).read_bytes(), last['n'], m


def list_versions(path):
    data, n, m = current(path)
    d = versions_dir(path)
    vs = (m or {'versions': [{'n': 0, 'file': Path(path).name, 'sha256': sha256(data), 'note': 'الأصل',
                                'previous_sha': None, 'at': None}]})['versions']
    cur = d / ('v%d.docx' % n) if m else Path(path)
    return {'current': n, 'sha256': sha256(data), 'file': str(cur), 'dir': str(d),
            'versions': [{k: v[k] for k in ('n', 'sha256', 'previous_sha', 'note', 'at') if k in v} for v in vs]}


def _ops_hash(ops):
    return sha256(json.dumps(ops, sort_keys=True, ensure_ascii=False).encode('utf-8'))


_UUID = re.compile(r'^[A-Za-z0-9-]{8,64}$')
_HASH = re.compile(r'^[a-f0-9]{64}$')


def _commit(path, data, expected, request_id, note, ops_hash, changes, revert_to=None):
    if not _UUID.match(request_id or ''):
        raise DocEditError('REQUEST_ID_REQUIRED', '', 409)
    if not _HASH.match(expected or ''):
        raise DocEditError('EXPECTED_SHA_REQUIRED', '', 409)
    d = versions_dir(path)
    d.mkdir(exist_ok=True)
    with _Lock(str(d / '.lock')):
        cur, n, m = current(path)
        cur_sha = sha256(cur)
        if m:
            again = next((v for v in m['versions'] if v.get('request_id') == request_id), None)
            if again:
                if again.get('ops_sha') != ops_hash or again['previous_sha'] != expected:
                    raise DocEditError('IDEMPOTENCY_CONFLICT', '', 409)
                return dict(_view(path, again), repeated=True, changes=again.get('changes', []))
        if expected != cur_sha:
            raise DocEditError('VERSION_CONFLICT', 'النسخة الحالية تغيّرت (%d)' % n, 409)
        if len(data) == 0 or sha256(data) == cur_sha:
            raise DocEditError('UNCHANGED_REVISION', '', 422)
        if m and len(m['versions']) >= MAX_VERSIONS:
            raise DocEditError('VERSION_LIMIT', '', 429)
        if not m:
            first = d / 'v0.docx'
            if not first.exists():
                with open(first, 'xb') as fh:
                    fh.write(cur)
            m = {'doc': Path(path).name,
                 'versions': [{'n': 0, 'file': 'v0.docx', 'sha256': cur_sha, 'previous_sha': None,
                               'request_id': None, 'note': 'الأصل', 'at': _now()}]}
        num = m['versions'][-1]['n'] + 1
        name = 'v%d.docx' % num
        with open(d / name, 'xb') as fh:          # x = ما نكتب فوق ملف موجود أبداً
            fh.write(data)
        entry = {'n': num, 'file': name, 'sha256': sha256(data), 'previous_sha': cur_sha,
                 'request_id': request_id, 'ops_sha': ops_hash, 'note': note, 'at': _now(),
                 'changes': changes[:60]}
        if revert_to is not None:
            entry['revert_to'] = revert_to
        m['versions'].append(entry)
        _write_manifest(path, m)
    return dict(_view(path, entry), repeated=False, changes=changes)


def _now():
    return dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _view(path, e):
    return {'version': e['n'], 'sha256': e['sha256'], 'previous_sha': e['previous_sha'],
            'file': str(versions_dir(path) / e['file']), 'note': e.get('note', '')}


def _replay(path, request_id, expected, ops_hash):
    """نفس رقم الطلب مرة ثانية: يرجّع نفس النسخة، وإذا الطلب مختلف يرفض (تكرار شبكة مو تعديل جديد)."""
    m = _manifest(path)
    again = next((v for v in (m or {}).get('versions', []) if request_id and v.get('request_id') == request_id), None)
    if not again:
        return None
    if again.get('ops_sha') != ops_hash or again['previous_sha'] != expected:
        raise DocEditError('IDEMPOTENCY_CONFLICT', '', 409)
    return dict(_view(path, again), repeated=True, changes=again.get('changes', []))


def edit(path, ops, expected=None, request_id=None, note='', dry=False):
    """dry=True: يرجّع قبل/بعد بس بدون ما يكتب شي."""
    if not dry:
        again = _replay(path, request_id, expected, _ops_hash(ops))
        if again:
            return again
    data, n, _ = current(path)
    new, changes = edit_bytes(data, ops)
    if dry:
        return {'dry': True, 'current': n, 'sha256': sha256(data), 'changes': changes,
                'boq': boq_report(_load(new)[1])}
    out = _commit(path, new, expected, request_id, note or 'تعديل', _ops_hash(ops), changes)
    out['boq'] = boq_report(_load(new)[1])
    return out


def revert(path, expected=None, request_id=None, to=None):
    """«رجّع النسخة السابقة»: نسخة جديدة بمحتوى نسخة أقدم (ما ينمسح شي، ويمكن تتراجع عن التراجع)."""
    again = _replay(path, request_id, expected, _ops_hash({'revert': to if to is not None else 'prev'}))
    if again:
        return again
    data, n, m = current(path)
    if not m or n < 1:
        raise DocEditError('NO_PREVIOUS_VERSION', '', 409)
    target = n - 1 if to is None else to
    if not isinstance(target, int) or target < 0 or target >= n:
        raise DocEditError('INVALID_VERSION', str(to), 404)
    v = next(x for x in m['versions'] if x['n'] == target)
    old = (versions_dir(path) / v['file']).read_bytes()
    if sha256(old) != v['sha256']:
        raise DocEditError('ARTIFACT_MISMATCH', 'نسخة %d تالفة' % target, 409)
    return _commit(path, old, expected, request_id, 'رجوع لنسخة %d' % target, _ops_hash({'revert': to if to is not None else 'prev'}),
                   [{'op': 'revert', 'to': target}], revert_to=target)


# ------------------------------------------------------------------ معاينة PDF

def render_pdf(path, out=None):
    """PDF للنسخة الحالية (Word على ويندوز، وإلا LibreOffice). ينخزّن جنب النسخة ويُعاد استعماله لنفس البصمة."""
    data, n, m = current(path)
    d = versions_dir(path)
    d.mkdir(exist_ok=True)
    sha = sha256(data)
    pdf = Path(out) if out else d / ('v%d.%s.pdf' % (n, sha[:12]))
    if not pdf.exists():
        src = d / ('v%d.docx' % n) if m else Path(path)
        from pdf_tools import Converter
        conv = Converter()
        try:
            conv.to_pdf(str(src), str(pdf))
            engine = conv.engine
        finally:
            conv.close()
    else:
        engine = 'cache'
    from pypdf import PdfReader
    r = PdfReader(str(pdf))
    return {'pdf': str(pdf), 'pages': len(r.pages), 'sha256': sha, 'version': n, 'engine': engine}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    for name in ('paras', 'versions', 'preview', 'edit', 'revert'):
        sp = sub.add_parser(name)
        sp.add_argument('path')
        if name in ('edit', 'revert'):
            sp.add_argument('--expect')
            sp.add_argument('--request')
        if name == 'edit':
            sp.add_argument('--ops', required=True)
            sp.add_argument('--dry', action='store_true')
        if name == 'revert':
            sp.add_argument('--to', type=int)
    a = ap.parse_args(argv)
    try:
        if a.cmd == 'paras':
            r = read_paras(a.path)
        elif a.cmd == 'versions':
            r = list_versions(a.path)
        elif a.cmd == 'preview':
            r = render_pdf(a.path)
        elif a.cmd == 'edit':
            r = edit(a.path, json.loads(Path(a.ops).read_text('utf-8')), a.expect, a.request, dry=a.dry)
        else:
            r = revert(a.path, a.expect, a.request, a.to)
    except DocEditError as e:
        print(json.dumps({'ok': False, 'error': e.code, 'detail': e.detail, 'status': e.status}, ensure_ascii=False))
        return 2
    print(json.dumps(dict(r, ok=True), ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
