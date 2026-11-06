"""يولّد bot/aqsa-core/reference/aqsa-reference.mjs من مصادر الشركة الموجودة بالمستودع.

المصادر (ما ينكتب بيها شي، قراءة بس):
  bot/laptop/factory/seed.py      بيانات الشركات (الاسم القانوني، المدير، الإيميل، نموذج الكتاب)
  أسعار/أسعار مرجعية.md           أسعار حارث وسعر الصرف والضريبة ومجهز هيدروكسيد الألمنيوم

ما يدخل بيه أي سعر أو مورد أو شهادة مو مكتوبة بالمصدر. اللي ناقص يبقى ناقص (قوائم فارغة)
حتى CORE يبيّنه «ناقص» بدل ما يخمّن. الرقم الصادر ما ينسحب: الترقيم يبقى بالمصنع على اللابتوب.
"""
import hashlib
import importlib.util
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / 'bot' / 'laptop' / 'factory' / 'seed.py'
PRICES = ROOT / 'أسعار' / 'أسعار مرجعية.md'
OUT = ROOT / 'bot' / 'aqsa-core' / 'reference' / 'aqsa-reference.mjs'
# المعرّف الثابت لكل شركة بالمصنع. شركة جديدة: ضيفها هنا وبـ seed/الشركات.json
COMPANY_IDS = {'أقصى الفرات': 'aqsa-alfurat'}
OBSERVED = '2026-10-17T00:00:00Z'   # تاريخ أسعار حارث المكتوب بالملف
UNITS = {'م': 'm', 'متر': 'm', 'عدد': 'pcs', 'سيت': 'pcs', 'م²': 'm2', 'روط': 'pcs'}


def load_seed():
    spec = importlib.util.spec_from_file_location('aqsa_seed', SEED)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.COMPANIES


def digits(text):
    return re.sub(r'[^\d]', '', text)


def prov(source, status='verified'):
    return {'source': source, 'observed_at': OBSERVED, 'validation_status': status}


def parse_prices(md):
    """جداول «سعر المفرد» بأسعار حارث، وجدول هيدروكسيد الألمنيوم."""
    source = 'repo:أسعار/أسعار مرجعية.md'
    section, sub, header = '', '', None
    prices, suppliers, facts = [], [], {}
    kv = {}
    for raw in md.splitlines():
        line = raw.strip()
        if line.startswith('## '):
            section, sub, header = line[3:].strip(), '', None
            continue
        if line.startswith('### '):
            sub, header = line[4:].strip(), None
            continue
        m = re.search(r'الدولار\s*=\s*([\d,]+)\s*دينار', line)
        if m:
            facts['usd_iqd'] = digits(m.group(1))
        m = re.search(r'الضريبة:\s*\*\*([\d.]+)%', line)
        if m:
            facts['tax_percent'] = m.group(1)
        if not line.startswith('|'):
            header = None
            continue
        cells = [c.strip().strip('*').strip() for c in line.strip('|').split('|')]
        if set(''.join(cells)) <= set('-: '):
            continue
        if header is None:
            header = cells
            continue
        if any('سعر المفرد' in h for h in header) and len(cells) == 3:
            name, unit, price = cells
            n = len(prices) + 1
            prices.append({
                'id': 'harith-price-%02d' % n, 'item_id': 'harith-item-%02d' % n, 'spec': name,
                'unit': UNITS.get(unit, 'pcs'), 'unit_label': unit, 'currency': 'IQD', 'unit_price': digits(price),
                'price_type': 'estimate', 'location': 'كركوك' if 'كركوك' in section else 'غير محدد',
                'observation_date': OBSERVED[:10], 'context': (section + ' / ' + sub).strip(' /'),
                'provenance': prov(source)})
        elif header[:2] == ['البند', 'القيمة'] and 'هيدروكسيد' in section:
            kv[cells[0]] = cells[1]
    if kv:
        usd = lambda v: re.search(r'([\d.]+)\s*دولار', v).group(1)
        base = len(prices)
        for label, key in (('سعر مادة هيدروكسيد الألمنيوم', 'سعر المادة'), ('نقل وكمرك هيدروكسيد الألمنيوم', 'النقل والكمرك')):
            base += 1
            prices.append({
                'id': 'harith-price-%02d' % base, 'item_id': 'harith-item-hydroxide' + ('' if key == 'سعر المادة' else '-freight'),
                'spec': label, 'unit': 'tonne', 'unit_label': 'طن', 'currency': 'USD', 'unit_price': usd(kv[key]),
                'price_type': 'supplier_quote' if key == 'سعر المادة' else 'estimate', 'location': kv.get('المجهز', ''),
                'observation_date': OBSERVED[:10], 'context': section, 'provenance': prov(source)})
        name = kv.get('المجهز', '')
        if name:
            suppliers.append({
                'id': 'supplier-eti-aluminyum', 'name': name.split('–')[0].strip(), 'location': name,
                'country': 'Turkey', 'website': None, 'contacts': None, 'last_contact_checked_at': None,
                'certifications': [], 'products': [{'item_id': 'harith-item-hydroxide', 'spec': 'سعر مادة هيدروكسيد الألمنيوم', 'unit': 'tonne'}],
                'provenance': prov(source)})
    return prices, suppliers, facts


def build():
    companies = []
    for key, c in load_seed().items():
        cid = COMPANY_IDS.get(key)
        if not cid:
            raise SystemExit('شركة بدون معرّف ثابت بـ COMPANY_IDS: ' + key)
        companies.append({
            'id': cid, 'factory_key': key, 'legal_name': c['الاسم_القانوني'], 'manager': c.get('المدير', ''),
            'email': c.get('الإيميل', ''), 'letter_template': c.get('نموذج_الكتاب', ''),
            # المستمسكات والتأهيلات تنقرى من مستمسكات.xlsx على اللابتوب؛ هنا ناقصة عن قصد
            'documents': [], 'qualifications': [], 'authorized_representatives': [],
            'provenance': prov('repo:bot/laptop/factory/seed.py')})
    md = PRICES.read_text(encoding='utf-8')
    prices, suppliers, facts = parse_prices(md)
    templates = [{
        'id': 'factory-tender-request-' + c['id'], 'company_id': c['id'], 'document_type': 'tender_package',
        'storage_ref': 'factory:' + c['letter_template'],
        'required_fields': ['company_legal_name', 'tender_id', 'tender_title'],
        'optional_fields': ['entity', 'number', 'closing'],
        'provenance': prov('repo:bot/laptop/factory/factory.py')} for c in companies]
    sources = {}
    for p in (SEED, PRICES):
        # Hash LF bytes so Windows (autocrlf) and Linux CI build the same output.
        data = p.read_bytes().replace(b'\r\n', b'\n')
        sources[p.relative_to(ROOT).as_posix()] = hashlib.sha256(data).hexdigest()
    ref = {'schema_version': 1, 'sources': sources, 'companies': companies, 'prices': prices,
           'suppliers': suppliers, 'quotes': [], 'templates': templates,
           'facts': {**facts, 'source': 'repo:أسعار/أسعار مرجعية.md'}}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(ref, ensure_ascii=False, indent=1, sort_keys=True)
    OUT.write_text('// GENERATED by scripts/build_core_reference.py — do not edit by hand.\n'
                   '// Real repository sources only; empty lists mean the data is not in the repository.\n'
                   'export const AQSA_REFERENCE = Object.freeze(' + body + ');\n', encoding='utf-8')
    return ref


if __name__ == '__main__':
    r = build()
    print('reference:', len(r['companies']), 'companies,', len(r['prices']), 'prices,', len(r['suppliers']), 'suppliers', file=sys.stderr)
