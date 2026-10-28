"""وصفات الجهات: Claude يقترح، حارث يوافق، وبعدها القواعد تشتغل بصفر كلفة.

    recipes/<id>.json            وصفة موافَق عليها (تشتغل)
    recipes/_proposed/<id>.json  مقترح ينتظر موافقة حارث (ما يشتغل)

المخطط لازم يطابق bot/cloudflare/suhail-brain/recipe-schema.mjs؛
tests/fixtures/recipe_cases.json يفحص الاثنين بنفس الحالات.
الأنماط (regex) تجي من نموذج، فنرفض الأنماط الخطرة (تراجع كارثي) ونحدد طول النص.
"""
from __future__ import annotations
import datetime as dt
import json
import os
import re
import unicodedata
from pathlib import Path

RECIPE_ID = re.compile(r'^[a-z0-9][a-z0-9-]{2,39}$')
FIELD_KEY = re.compile(r'^[a-z][a-z0-9_]{1,30}$')
NESTED_QUANTIFIER = re.compile(r'\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]')
CONTROL = re.compile(r'[\x00-\x08\x0b-\x1f]')
TOP_KEYS = {'schema_version', 'recipe_id', 'name', 'entity', 'recognition', 'required_letters', 'fields'}
MAX_TEXT_CHARS = 2_000_000
DEFAULT_DIR = Path(__file__).resolve().parent / 'recipes'


class RecipeError(ValueError):
    pass


def recipes_dir(directory=None) -> Path:
    return Path(directory or os.environ.get('AQSA_RECIPES_DIR') or DEFAULT_DIR)


def _text(v, maximum):
    return isinstance(v, str) and 0 < len(v.strip()) and len(v) <= maximum and not CONTROL.search(v)


def _list(v, max_items, max_len):
    return isinstance(v, list) and len(v) <= max_items and all(_text(x, max_len) for x in v)


def validate_recipe(raw) -> dict:
    def fail(code):
        raise RecipeError('RECIPE_INVALID:' + code)
    if not isinstance(raw, dict) or set(raw) - TOP_KEYS:
        fail('shape')
    if raw.get('schema_version') != 1:
        fail('schema_version')
    rid = raw.get('recipe_id')
    if not isinstance(rid, str) or not RECIPE_ID.match(rid):
        fail('recipe_id')
    if not _text(raw.get('name'), 120) or not _text(raw.get('entity'), 120):
        fail('name')
    rec = raw.get('recognition')
    if not isinstance(rec, dict) or set(rec) - {'all_of', 'any_of', 'min_any'}:
        fail('recognition')
    all_of, any_of = rec.get('all_of', []), rec.get('any_of', [])
    if not _list(all_of, 5, 80) or not _list(any_of, 10, 80):
        fail('recognition_terms')
    if not all_of and not any_of:
        fail('recognition_empty')
    min_any = rec.get('min_any', 1 if any_of else 0)
    if isinstance(min_any, bool) or not isinstance(min_any, int) or min_any < 0 or min_any > len(any_of) or (any_of and min_any < 1):
        fail('min_any')
    letters = raw.get('required_letters', [])
    if not _list(letters, 15, 120):
        fail('required_letters')
    fields_in = raw.get('fields')
    if not isinstance(fields_in, dict) or not 1 <= len(fields_in) <= 20:
        fail('fields')
    fields = {}
    for key, f in fields_in.items():
        if not FIELD_KEY.match(key) or not isinstance(f, dict) or set(f) - {'label', 'patterns', 'required'}:
            fail('field:' + key)
        if not _text(f.get('label'), 80) or not _list(f.get('patterns'), 3, 200) or not f.get('patterns'):
            fail('field_def:' + key)
        if 'required' in f and not isinstance(f['required'], bool):
            fail('field_required:' + key)
        for p in f['patterns']:
            if NESTED_QUANTIFIER.search(p):
                fail('pattern_unsafe:' + key)
            try:
                compiled = re.compile(p)
            except re.error:
                fail('pattern_invalid:' + key)
            if compiled.groups < 1:
                fail('pattern_group:' + key)
        fields[key] = {'label': f['label'].strip(), 'patterns': list(f['patterns']), 'required': f.get('required', True)}
    return {'schema_version': 1, 'recipe_id': rid, 'name': raw['name'].strip(), 'entity': raw['entity'].strip(),
            'recognition': {'all_of': list(all_of), 'any_of': list(any_of), 'min_any': min_any},
            'required_letters': list(letters), 'fields': fields}


def normalize(text: str) -> str:
    """نص للمقارنة: بلا تشكيل ولا تطويل، مسافات موحدة. (الاستخراج يشتغل على النص الأصلي.)"""
    t = unicodedata.normalize('NFKC', text)
    t = ''.join(c for c in t if not unicodedata.category(c).startswith('Mn')).replace('ـ', '')
    return re.sub(r'\s+', ' ', t)


def load_approved(directory=None) -> dict:
    """كل الوصفات الموافَق عليها. ملف تالف أو بلا «approved» ينتخطى (ما ينكسر الباقي)."""
    root = recipes_dir(directory)
    out = {}
    if not root.is_dir():
        return out
    for path in sorted(root.glob('*.json')):
        try:
            data = json.loads(path.read_text(encoding='utf-8'))
            approved = data.pop('approved')
            if not isinstance(approved, dict) or not _text(approved.get('by'), 80):
                continue
            recipe = validate_recipe(data)
        except (OSError, ValueError, KeyError, AttributeError):
            continue
        if recipe['recipe_id'] == path.stem:
            out[recipe['recipe_id']] = {**recipe, 'approved': {'by': approved['by'], 'at': approved.get('at', '')}}
    return out


def load_proposed(directory=None) -> dict:
    root = recipes_dir(directory) / '_proposed'
    out = {}
    if root.is_dir():
        for path in sorted(root.glob('*.json')):
            try:
                recipe = validate_recipe(json.loads(path.read_text(encoding='utf-8')))
            except (OSError, ValueError):
                continue
            if recipe['recipe_id'] == path.stem:
                out[recipe['recipe_id']] = recipe
    return out


def propose(raw, directory=None) -> Path:
    """يحفظ مقترح ينتظر موافقة حارث. وصفة موافَق عليها بنفس الاسم ما تنبدّل بصمت."""
    recipe = validate_recipe(raw)
    root = recipes_dir(directory)
    if (root / f"{recipe['recipe_id']}.json").exists():
        raise RecipeError('RECIPE_EXISTS: وصفة موافَق عليها بنفس الاسم؛ استعمل اسم ثاني أو احذف القديمة بقرار حارث.')
    target = root / '_proposed' / f"{recipe['recipe_id']}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(recipe, ensure_ascii=False, indent=1), encoding='utf-8')
    return target


def approve(recipe_id: str, by: str, directory=None) -> Path:
    """موافقة حارث: تنقل المقترح لمجلد الوصفات الفعّالة. بدون «by» ما تمشي."""
    if not isinstance(by, str) or len(by.strip()) < 2:
        raise RecipeError('الموافقة تحتاج اسم الموافق (--by).')
    root = recipes_dir(directory)
    if not isinstance(recipe_id, str) or not RECIPE_ID.match(recipe_id):
        raise RecipeError('RECIPE_INVALID:recipe_id')
    src = root / '_proposed' / f'{recipe_id}.json'
    if not src.is_file():
        raise RecipeError(f'ما لكيت مقترح باسم {recipe_id}.')
    recipe = validate_recipe(json.loads(src.read_text(encoding='utf-8')))
    dest = root / f'{recipe_id}.json'
    if dest.exists():
        raise RecipeError('RECIPE_EXISTS')
    stored = {**recipe, 'approved': {'by': by.strip(), 'at': dt.datetime.now().isoformat(timespec='seconds')}}
    tmp = dest.with_suffix('.tmp')
    tmp.write_text(json.dumps(stored, ensure_ascii=False, indent=1), encoding='utf-8')
    tmp.replace(dest)
    src.unlink()
    return dest


def identify(text: str, recipes: dict | None = None, directory=None):
    """وصفة الجهة من كلمات التعرّف (صفر كلفة). أكثر وصفة تطابقاً تفوز؛ تعادل = ما نعرف (نرجع None)."""
    recipes = load_approved(directory) if recipes is None else recipes
    haystack = normalize(text[:MAX_TEXT_CHARS])
    scored = []
    for recipe in recipes.values():
        rec = recipe['recognition']
        if not all(normalize(t) in haystack for t in rec['all_of']):
            continue
        hits = sum(1 for t in rec['any_of'] if normalize(t) in haystack)
        if rec['any_of'] and hits < rec['min_any']:
            continue
        scored.append((len(rec['all_of']) + hits, recipe['recipe_id'], recipe))
    if not scored:
        return None
    scored.sort(key=lambda x: (-x[0], x[1]))
    if len(scored) > 1 and scored[0][0] == scored[1][0]:
        return None
    return scored[0][2]


def extract_fields(text: str, recipe: dict):
    """قيم الحقول بالأنماط. ما لكى = None. أول نمط ينطي قيمة يفوز."""
    text = text[:MAX_TEXT_CHARS]
    values = {}
    for key, field in recipe['fields'].items():
        value = None
        for pattern in field['patterns']:
            m = re.search(pattern, text)
            if m:
                group = next((g for g in m.groups() if g), None)
                if group and group.strip():
                    value = group.strip()[:200]
                    break
        values[key] = value
    return values


def study_with_recipe(text: str, recipe: dict, source: dict) -> dict:
    """دراسة بالقواعد بنفس شكل tender_engine.study(). ما تحكم بـ «ندخل»؛ هي حقول وكتب مطلوبة."""
    values = extract_fields(text, recipe)
    found = {k: v for k, v in values.items() if v is not None}
    missing_required = [k for k, f in recipe['fields'].items() if f['required'] and values[k] is None]
    lines = [f"دراسة أولية بوصفة «{recipe['name']}» ({recipe['entity']}) — بالقواعد، بدون ذكاء", 'الحقول المستخرجة:']
    lines.extend(f"  {recipe['fields'][k]['label']}: {v}" for k, v in found.items())
    if recipe['required_letters']:
        lines.append('الكتب المطلوبة حسب وصفة الجهة:')
        lines.extend(f'  - {x}' for x in recipe['required_letters'])
    missing = [f"حقل «{recipe['fields'][k]['label']}» ما انلكى بالوثيقة." for k in missing_required]
    if missing:
        lines.append('ناقص:')
        lines.extend(f'  {m}' for m in missing)
    missing.append('الأهلية والفلوس والغرامات والحكم ما تنحسب بالقواعد لهذي الجهة؛ تنراجع من أصل الوثيقة قبل قرار المدير.')
    lines.append('راجع أصل الوثيقة قبل قرار المدير؛ الدراسة لا تجيز بناء الحزمة.')
    return {'schema_version': 1, 'source': source, 'manager_decision_required': True, 'authorized_to_build': False,
            'status': 'human_review_required', 'recipe_id': recipe['recipe_id'], 'tender': found,
            'contradictions': [], 'eligibility_notes': [], 'study_text': '\n'.join(lines),
            'required_letters': list(recipe['required_letters']), 'fields_missing': missing_required,
            'missing_information': missing, 'cost': {'tier': 'rules', 'estimated_cost_micros': 0}}
