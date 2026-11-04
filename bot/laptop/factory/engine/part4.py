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
