"""وصفة «الجزء الرابع» للمقاولات (بطاقة G، الخطوة 2).

محوّل: إعدادات JSON بسيطة ← طلب tools.build_part4 بالثوابت من recipes/part4_contracting.json.
ما يحجز رقم صادر (الجزء الرابع استمارة، مو كتاب) وما يقرا الشركات.json؛ الثوابت من الوصفة.

cfg مثال:
  {"tender_number":"3/2026","entity":"معهد التدريب النفطي / كركوك","project":"صيانة واجهة ...",
   "date":"1/10/2026","validity_days":91,"validity_until":"31/12/2026",
   "validity_source":"ورقة البيانات 19.1","liquidity":334207167,"blank_prices":true,
   "items":[{"no":"1","desc":"...","unit":"م²","qty":2667,"price":null}]}
"""
from __future__ import annotations
import json
import sys
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1]
REPO = FACTORY.parents[2]
if str(FACTORY) not in sys.path:
    sys.path.insert(0, str(FACTORY))
RECIPE_PATH = Path(__file__).resolve().parent / 'recipes' / 'part4_contracting.json'


class Part4Refused(ValueError):
    pass


def load_recipe(path=RECIPE_PATH):
    r = json.loads(Path(path).read_text(encoding='utf-8'))
    if r.get('kind') != 'builtin_part4':
        raise Part4Refused('الوصفة مو «الجزء الرابع»')
    return r


def _template(recipe, override=None):
    candidates = [Path(override)] if override else [REPO / recipe['template'],
                                                  FACTORY.parent / 'templates' / Path(recipe['template']).name]
    for c in candidates:
        if c.is_file() and not c.is_symlink():
            return c
    raise Part4Refused('قالب الجزء الرابع مو موجود: ' + str(candidates[0]))


def to_request(cfg, recipe):
    """يرجّع (kv, rows) بنفس شكل طلب xlsx مال tools.py. يرفض الناقص بدل ما يخمّن."""
    if not isinstance(cfg, dict):
        raise Part4Refused('الإعدادات لازم JSON object')
    missing = [k for k in recipe['required'] if cfg.get(k) in (None, '', [])]
    if missing:
        raise Part4Refused('ناقص بالإعدادات: ' + '، '.join(missing))
    unknown = set(cfg) - set(recipe['required']) - set(recipe['optional']) - {'_شرح'}
    if unknown:
        raise Part4Refused('مفاتيح مو معروفة: ' + '، '.join(sorted(unknown)))
    try:
        days = int(cfg['validity_days'])
    except (TypeError, ValueError):
        raise Part4Refused('validity_days لازم رقم أيام') from None
    if days <= 0 or days > 365 or str(days) != str(cfg['validity_days']).strip():
        raise Part4Refused('validity_days غير معقول')
    if 'ورقة البيانات' not in str(cfg['validity_source']):
        raise Part4Refused('نفاذ العطاء ياخذ من ورقة البيانات؛ اكتب مصدره بـ validity_source')
    blank = bool(cfg.get('blank_prices'))
    rows = []
    for i, it in enumerate(cfg['items'], 1):
        if not isinstance(it, dict) or not str(it.get('desc') or '').strip():
            raise Part4Refused(f'الفقرة {i} بلا وصف')
        price = it.get('price')
        if blank and price not in (None, ''):
            raise Part4Refused(f'blank_prices بس الفقرة {i} بيها سعر')
        if not blank and price in (None, ''):
            raise Part4Refused(f'الفقرة {i} بلا سعر (أو حط blank_prices)')
        rows.append(('الفقرات', {'ت': str(it.get('no') or i), 'الوصف': it['desc'], 'الوحدة': it.get('unit', ''),
                                  'الكمية': it.get('qty'), 'سعر المفرد': price, 'الجدول': it.get('group')}))
    kv = {'النوع': 'قسم رابع', 'رقم المناقصة': cfg['tender_number'], 'صاحب العمل': cfg['entity'],
          'اسم المشروع': cfg['project'], 'التاريخ': cfg['date'], 'نفاذ العطاء (يوم)': str(days),
          'رقم كتاب الدعوة': cfg.get('invitation_ref') or cfg['tender_number'],
          'نفاذ لغاية': cfg.get('validity_until') or '', 'السيولة المطلوبة': cfg.get('liquidity') or '',
          'أسعار فارغة': 'نعم' if blank else ''}
    return kv, rows


def build(cfg, out, template=None, recipe=None):
    """يبني الجزء الرابع (docx) بمجلد out ويرجّع ملخص. ما ينرقّم ولا ينطبع."""
    import tools
    recipe = recipe or load_recipe()
    if isinstance(cfg, (str, Path)):
        cfg = json.loads(Path(cfg).read_text(encoding='utf-8'))
    kv, rows = to_request(cfg, recipe)
    tpl = _template(recipe, template)
    kv['ملف النموذج'] = str(tpl)
    try:
        doc, title, summary, warn = tools.build_part4(kv, rows, str(tpl.parent), dict(recipe['company']))
    except tools.ToolError as exc:
        raise Part4Refused(str(exc)) from exc
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    path = out / (tools.safe(title) + ' - أقصى الفرات.docx')
    if path.exists():
        raise Part4Refused('الملف موجود: ' + str(path))
    doc.save(path)
    man = out / 'manifest.json'
    if not man.exists():
        man.write_text(json.dumps({'schema_version': 1, 'recipe_id': recipe['recipe_id'], 'mode': 'draft',
                                   'expect': {'tender_number': cfg['tender_number'], 'date': cfg['date'],
                                              'validity_days': int(cfg['validity_days'])}},
                                  ensure_ascii=False, indent=1), encoding='utf-8')
    return {'status': 'built', 'recipe_id': recipe['recipe_id'], 'docx': str(path), 'title': title,
            'summary': summary, 'warnings': warn, 'validity_days': int(cfg['validity_days']),
            'validity_source': cfg['validity_source']}


def docx_text(path):
    """كل نص الوثيقة (فقرات + جداول) لسطر واحد لكل فقرة؛ للمقارنة والتدقيق."""
    from docx import Document
    d = Document(path)
    out = [p.text for p in d.paragraphs]
    for t in d.tables:
        for r in t.rows:
            seen = set()
            for c in r.cells:
                if id(c._tc) in seen:
                    continue
                seen.add(id(c._tc))
                out.append(c.text)
    return '\n'.join(out)



# R5 pilot is intentionally disconnected from official submission. The independent
# checker must block its outputs until the integration owner adds authenticated approvals.
def _r5_sha256(path):
    import hashlib
    h = hashlib.sha256()
    with Path(path).open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def _r5_source_pages(source):
    source = Path(source)
    if source.is_symlink() or not source.is_file() or source.suffix.lower() not in ('.txt', '.pdf'):
        raise Part4Refused('r5_source_not_supported')
    if source.stat().st_size > 10 * 1024 * 1024:
        raise Part4Refused('r5_source_too_large')
    if source.suffix.lower() == '.txt':
        try:
            return [source.read_text(encoding='utf-8')]
        except UnicodeError as exc:
            raise Part4Refused('r5_source_unreadable') from exc
    try:
        import fitz
        with fitz.open(source) as pdf:
            if pdf.needs_pass or not pdf.page_count or pdf.page_count > 200:
                raise Part4Refused('r5_source_pdf_not_readable')
            pages = [page.get_text('text') for page in pdf]
    except (ImportError, OSError, ValueError) as exc:
        raise Part4Refused('r5_source_pdf_not_readable') from exc
    if not any(p.strip() for p in pages):
        raise Part4Refused('r5_source_requires_manual_ocr')
    return pages


def _r5_field_value_matches(key, expected, received):
    if key == 'items':
        if not isinstance(expected, list) or not isinstance(received, list) or len(expected) != len(received):
            return False
        for given, cited in zip(expected, received):
            if not isinstance(given, dict) or not isinstance(cited, dict):
                return False
            if set(cited) != {'no', 'desc', 'unit', 'qty'}:
                return False
            for name in ('no', 'desc', 'unit', 'qty'):
                if str(given.get(name, '')).strip() != str(cited.get(name, '')).strip():
                    return False
        return True
    return str(expected).strip() == str(received).strip()


def _r5_validate_evidence(cfg, evidence, source, pages):
    """Validate local test evidence against actual source bytes, not just asserted JSON."""
    import re
    if not isinstance(evidence, dict) or evidence.get('schema_version') != 'suhail.tender-evidence.v1':
        raise Part4Refused('r5_evidence_schema_invalid')
    src = evidence.get('source')
    if not isinstance(src, dict) or src.get('file_ref') != Path(source).name or src.get('sha256') != _r5_sha256(source):
        raise Part4Refused('r5_evidence_source_hash_mismatch')
    if not isinstance(evidence.get('tender_ref'), str) or not evidence['tender_ref'].lower().startswith('synthetic-'):
        raise Part4Refused('r5_synthetic_only')
    if not Path(source).name.lower().startswith('synthetic_'):
        raise Part4Refused('r5_synthetic_only')
    fields = evidence.get('fields')
    if not isinstance(fields, list) or len(fields) > 80:
        raise Part4Refused('r5_evidence_fields_invalid')
    indexed = {}
    for field in fields:
        if not isinstance(field, dict) or not isinstance(field.get('key'), str) or field['key'] in indexed:
            raise Part4Refused('r5_evidence_duplicate_or_invalid_field')
        indexed[field['key']] = field
    for key in ('tender_number', 'entity', 'project', 'date', 'validity_days', 'validity_source', 'items'):
        f = indexed.get(key)
        if not isinstance(f, dict) or f.get('status') != 'extracted' or not _r5_field_value_matches(key, cfg.get(key), f.get('value')):
            raise Part4Refused('r5_evidence_missing_or_conflicting:' + key)
        citations = f.get('evidence')
        if not isinstance(citations, list) or not citations:
            raise Part4Refused('r5_evidence_quote_missing:' + key)
        matched = False
        for citation in citations:
            if not isinstance(citation, dict) or type(citation.get('page')) is not int:
                continue
            page = citation['page']
            quote = citation.get('quote')
            if (1 <= page <= len(pages) and citation.get('source_ref') == Path(source).name
                    and isinstance(quote, str) and quote.strip() and len(quote) <= 1000
                    and re.sub(r'\s+', ' ', quote.strip()) in re.sub(r'\s+', ' ', pages[page - 1])):
                if key == 'items':
                    tied = all(str(item['desc']).strip() in quote and str(item['qty']).strip() in quote
                               for item in cfg['items'])
                else:
                    tied = str(f['value']).strip() in quote
                if tied:
                    matched = True
        if not matched:
            raise Part4Refused('r5_evidence_quote_not_in_source:' + key)
    # A cited list is not sufficient when an actual BOQ description or quantity
    # cannot be found in the source. Never infer missing rows.
    all_text = '\n'.join(pages)
    for i, item in enumerate(cfg['items'], 1):
        if str(item['desc']).strip() not in all_text or str(item['qty']).strip() not in all_text:
            raise Part4Refused(f'r5_boq_row_unverified:{i}')


def reviewed_draft(cfg, evidence, source, out, template=None):
    """Opt-in, local-only R5: validated evidence -> real DOCX -> independent block audit.

    Always drafts. Never reserves outgoing numbers, sends, prints or archives.
    On any failure the destination remains untouched and temporary output is removed.
    """
    import os
    import shutil
    import tempfile
    from docx import Document
    from engine import checker

    if os.environ.get('SUHAIL_R5_DRAFT_PILOT') != '1':
        raise Part4Refused('r5_pilot_disabled')
    if isinstance(cfg, (str, Path)):
        cfg = json.loads(Path(cfg).read_text(encoding='utf-8'))
    if isinstance(evidence, (str, Path)):
        evidence = json.loads(Path(evidence).read_text(encoding='utf-8'))
    recipe = load_recipe()
    # Validate inputs and evidence before creating any files.
    to_request(cfg, recipe)
    if not cfg.get('blank_prices'):
        raise Part4Refused('r5_priced_build_requires_authenticated_pricing_approval')
    source = Path(source)
    pages = _r5_source_pages(source)
    _r5_validate_evidence(cfg, evidence, source, pages)
    out = Path(out)
    if out.exists() or out.is_symlink():
        raise Part4Refused('r5_output_must_not_exist')
    if not out.parent.is_dir():
        raise Part4Refused('r5_output_parent_not_found')
    if out.parent.is_symlink():
        raise Part4Refused('r5_output_parent_symlink')
    stage = Path(tempfile.mkdtemp(prefix='.r5-stage-', dir=out.parent))
    committed = False
    try:
        result = build(cfg, stage, template=template, recipe=recipe)
        docx_path = Path(result['docx'])
        doc = Document(docx_path)
        notice = 'مسودة اختبار R5 — غير معتمدة — ممنوع الإرسال أو الطباعة'
        h = doc.sections[0].header.paragraphs[0]
        h.text = notice
        banner = doc.paragraphs[0].insert_paragraph_before(notice)
        from docx.shared import Pt, RGBColor
        for run in banner.runs:
            run.bold = True
            run.font.size = Pt(16)
            run.font.color.rgb = RGBColor(160, 20, 20)
        doc.save(docx_path)
        # Reopen the generated Word to assert it is not just a file with a .docx suffix.
        if not Document(docx_path).tables:
            raise Part4Refused('r5_generated_document_missing_tables')
        source_dir = stage / 'evidence'
        source_dir.mkdir()
        source_copy = source_dir / ('source' + source.suffix.lower())
        shutil.copyfile(source, source_copy)
        if _r5_sha256(source_copy) != _r5_sha256(source):
            raise Part4Refused('r5_source_changed_during_copy')
        evidence_path = source_dir / 'r3_fixture.json'
        evidence_path.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')
        blockers = ['r5_human_review_and_manager_decision_required',
                    'r5_prices_missing',
                    'r5_qualification_not_verified']
        manifest_file = stage / 'manifest.json'
        manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
        manifest['r5_review'] = {
            'version': 1, 'status': 'draft_only', 'transmission_allowed': False,
            'synthetic_fixture': True,  # Caller must not use this path for actual tenders.
            'source': {'path': str(source_copy.relative_to(stage)), 'sha256': _r5_sha256(source_copy)},
            'evidence': {'path': str(evidence_path.relative_to(stage)), 'sha256': _r5_sha256(evidence_path)},
            'document': {'path': str(docx_path.relative_to(stage)), 'sha256': _r5_sha256(docx_path)},
            'blockers': blockers,
        }
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
        review = checker.check(stage)
        if review['ok'] or not any(issue['code'] == 'r5_approval' for issue in review['errors']):
            raise Part4Refused('r5_checker_failed_to_block_submission')
        (stage / 'R5_AUDIT.json').write_text(json.dumps(review, ensure_ascii=False, indent=2), encoding='utf-8')
        # Atomic rename into an absent destination, never touches another package/archive.
        stage.rename(out)
        committed = True
        return {
            'status': 'draft_requires_human_review', 'send_blocked': True,
            'docx': str(out / docx_path.name), 'audit': str(out / 'R5_AUDIT.json'),
            'manifest': str(out / 'manifest.json'),
            'blockers': blockers, 'check_errors': len(review['errors']),
        }
    finally:
        if not committed:
            shutil.rmtree(stage, ignore_errors=True)


def _r5_cli():
    import argparse
    parser = argparse.ArgumentParser(description='R5 local-only synthetic DOCX draft and independent audit')
    parser.add_argument('--config', required=True)
    parser.add_argument('--evidence', required=True)
    parser.add_argument('--source', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--template')
    args = parser.parse_args()
    try:
        result = reviewed_draft(args.config, args.evidence, args.source, args.out, args.template)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (OSError, ValueError) as exc:
        print(json.dumps({'status': 'refused', 'send_blocked': True, 'reason': str(exc)}, ensure_ascii=False))
        return 3


if __name__ == '__main__':
    raise SystemExit(_r5_cli())
