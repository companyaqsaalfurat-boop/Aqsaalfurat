"""Pure, provenance-aware development cost calculator. No documents or side effects.

API: estimate(request) -> JSON-compatible report. CLI: JSON stdin -> JSON stdout.
Numbers are decimal strings. All charges are explicit; missing inputs never
produce a complete estimate. Verification metadata is not identity or approval.
"""
from dataclasses import dataclass
from datetime import date
from decimal import Context, Decimal, DivisionByZero, InvalidOperation, Overflow, ROUND_HALF_UP, localcontext
import json
import re
import sys

MAX_BYTES = 2 * 1024 * 1024
NUMBER = re.compile(r'(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,8})?\Z')
ZERO = Decimal(0)

class CostingError(ValueError):
    def __init__(self, field, code='invalid_input'):
        self.field, self.code = field, code
        super().__init__(code + ': ' + field)

def _object(value, required, optional, field):
    if not isinstance(value, dict) or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        raise CostingError(field, 'invalid_schema')
    return value

def _text(value, field, maximum=200):
    if not isinstance(value, str) or not value.strip() or len(value) > maximum or any(ord(c) < 32 for c in value):
        raise CostingError(field)
    return value

def _number(value, field, positive=False):
    if not isinstance(value, str) or not NUMBER.fullmatch(value):
        raise CostingError(field, 'invalid_decimal')
    result = Decimal(value)
    if positive and result <= 0:
        raise CostingError(field, 'must_be_positive')
    return result

def _date(value, field):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', value):
        raise CostingError(field, 'invalid_date')
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise CostingError(field, 'invalid_date') from None

def _array(value, field, maximum=1000, nonempty=False):
    if not isinstance(value, list) or len(value) > maximum or nonempty and not value:
        raise CostingError(field, 'invalid_list')
    return value

@dataclass(frozen=True)
class _Evidence:
    source: str
    observed_on: date
    location: str
    verification: str
    verified_by: str

    def historical(self, as_of, max_age):
        return self.verification == 'historical' or (as_of - self.observed_on).days > max_age

    def public(self):
        return dict(source=self.source, observed_on=self.observed_on.isoformat(), location=self.location,
                    verification=self.verification, verified_by=self.verified_by)

def _evidence(value, as_of, field):
    observed = _date(value['observed_on'], field + '.observed_on')
    if observed > as_of:
        raise CostingError(field + '.observed_on', 'future_observation')
    verification = value['verification']
    if verification not in ('verified', 'historical', 'unverified'):
        raise CostingError(field + '.verification')
    if verification in ('verified', 'historical') and value['verified_by'] != 'harith':
        raise CostingError(field + '.verified_by', 'owner_price_required')
    return _Evidence(_text(value['source'], field + '.source', 300), observed,
                     _text(value['location'], field + '.location'), verification,
                     _text(value['verified_by'], field + '.verified_by', 80))

EVIDENCE_FIELDS = ('source', 'observed_on', 'location', 'verification', 'verified_by')

def _calculate(request):
    _object(request, ('schemaVersion', 'currency', 'as_of', 'lines', 'prices'), ('fx_rate', 'options'), 'request')
    if type(request['schemaVersion']) is not int or request['schemaVersion'] != 1 or request['currency'] != 'IQD':
        raise CostingError('request', 'unsupported_contract')
    as_of = _date(request['as_of'], 'as_of')
    options = _object(request.get('options', {}), (),
                      ('overhead_pct', 'risk_pct', 'profit_pct', 'profit_mode', 'tax_pct', 'contract_value',
                       'allow_historical', 'max_price_age_days'), 'options')
    allow_historical = options.get('allow_historical', False)
    max_age = options.get('max_price_age_days', 90)
    if type(allow_historical) is not bool or type(max_age) is not int or not 1 <= max_age <= 90:
        raise CostingError('options', 'invalid_history_policy')
    percentages = {}
    for field in ('overhead_pct', 'risk_pct', 'profit_pct', 'tax_pct'):
        value = _number(options.get(field, '0'), 'options.' + field)
        if value > 100:
            raise CostingError('options.' + field, 'percentage_out_of_range')
        percentages[field] = value
    mode = options.get('profit_mode', 'markup')
    if mode not in ('markup', 'margin') or mode == 'margin' and percentages['profit_pct'] >= 100:
        raise CostingError('options.profit_mode', 'invalid_profit_policy')
    contract = _number(options['contract_value'], 'options.contract_value', True) if 'contract_value' in options else None
    if percentages['tax_pct'] and contract is None:
        raise CostingError('options.contract_value', 'tax_basis_required')

    prices = {}
    for index, value in enumerate(_array(request['prices'], 'prices')):
        field = f'prices[{index}]'
        _object(value, ('id', 'material_id', 'unit', 'currency', 'amount') + EVIDENCE_FIELDS, (), field)
        identifier = _text(value['id'], field + '.id', 80)
        if identifier in prices:
            raise CostingError(field + '.id', 'duplicate_id')
        if value['currency'] not in ('IQD', 'USD'):
            raise CostingError(field + '.currency', 'unsupported_currency')
        prices[identifier] = dict(material=_text(value['material_id'], field + '.material_id', 80),
                                  unit=_text(value['unit'], field + '.unit', 40), currency=value['currency'],
                                  amount=_number(value['amount'], field + '.amount', True),
                                  evidence=_evidence(value, as_of, field))
    fx = None
    if 'fx_rate' in request:
        value = _object(request['fx_rate'], ('from_currency', 'to_currency', 'rate') + EVIDENCE_FIELDS, (), 'fx_rate')
        if value['from_currency'] != 'USD' or value['to_currency'] != 'IQD':
            raise CostingError('fx_rate', 'unsupported_currency_pair')
        fx = dict(rate=_number(value['rate'], 'fx_rate.rate', True), evidence=_evidence(value, as_of, 'fx_rate'))

    rounded = lambda value: value.quantize(Decimal(1), rounding=ROUND_HALF_UP)
    money = lambda value: format(rounded(value), 'f')
    categories = dict(materials=ZERO, labor=ZERO, transport=ZERO)
    lines, missing, warnings, ids = [], [], set(), set()
    for index, value in enumerate(_array(request['lines'], 'lines', nonempty=True)):
        field = f'lines[{index}]'
        _object(value, ('id', 'material_id', 'category', 'unit', 'quantity', 'price_id'), (), field)
        identifier = _text(value['id'], field + '.id', 80)
        if identifier in ids:
            raise CostingError(field + '.id', 'duplicate_id')
        ids.add(identifier)
        material = _text(value['material_id'], field + '.material_id', 80)
        unit = _text(value['unit'], field + '.unit', 40)
        price_id = _text(value['price_id'], field + '.price_id', 80)
        quantity = _number(value['quantity'], field + '.quantity', True)
        category = _text(value['category'], field + '.category', 30)
        if category not in categories:
            raise CostingError(field + '.category')
        price = prices.get(price_id)
        reason, historical = None, False
        if price is None:
            reason = 'missing_price'
        elif price['material'] != material:
            reason = 'material_mismatch'
        elif price['unit'] != unit:
            reason = 'unit_mismatch'
        elif price['evidence'].verification == 'unverified':
            reason = 'unverified_price'
        else:
            historical = price['evidence'].historical(as_of, max_age)
            if historical and not allow_historical:
                reason = 'historical_price'
            elif price['currency'] == 'USD':
                if fx is None:
                    reason = 'missing_fx_rate'
                elif fx['evidence'].verification == 'unverified':
                    reason = 'unverified_fx_rate'
                elif fx['evidence'].historical(as_of, max_age) and not allow_historical:
                    reason = 'historical_fx_rate'
        line = dict(id=identifier, material_id=material, category=category, unit=unit,
                    quantity=value['quantity'], price_id=price_id, amount=None)
        if reason:
            missing.append(dict(line_id=identifier, price_id=price_id, reason=reason))
        else:
            rate = fx['rate'] if price['currency'] == 'USD' else Decimal(1)
            amount = rounded(quantity * price['amount'] * rate)
            categories[category] += amount
            line.update(amount=money(amount), historical=historical, price=dict(
                **price['evidence'].public(), unit=price['unit'], currency=price['currency'], amount=format(price['amount'], 'f')),
                calculation=f'{quantity} × {price["amount"]} × {rate} = {money(amount)} IQD')
            if historical:
                warnings.add('historical_price:' + price_id)
            if price['currency'] == 'USD':
                line['fx_rate'] = dict(**fx['evidence'].public(), rate=format(rate, 'f'), from_currency='USD', to_currency='IQD')
                if fx['evidence'].historical(as_of, max_age):
                    line['historical'] = True
                    warnings.add('historical_fx_rate')
        lines.append(line)
    direct = sum(categories.values(), ZERO)
    complete = not missing
    report = dict(schemaVersion=1, currency='IQD', as_of=as_of.isoformat(), complete=complete,
                  scope='provided_lines_and_explicit_charges_only', known_subtotal=money(direct),
                  categories={key: money(value) for key, value in categories.items()}, lines=lines,
                  missing=missing, warnings=sorted(warnings), estimate_total=None, target_price=None,
                  contract_profit=None, charges=None,
                  policy=dict(profit_mode=mode, **{key: format(value, 'f') for key, value in percentages.items()},
                              contract_value=options.get('contract_value'),
                              tax_basis='provided_contract_value' if percentages['tax_pct'] else 'no_tax_requested',
                              rounding='IQD integer per line and charge; ROUND_HALF_UP', max_price_age_days=max_age,
                              allow_historical=allow_historical))
    if complete:
        overhead = rounded(direct * percentages['overhead_pct'] / 100)
        risk = rounded((direct + overhead) * percentages['risk_pct'] / 100)
        tax = rounded(contract * percentages['tax_pct'] / 100) if contract is not None else ZERO
        total = direct + overhead + risk + tax
        ratio = percentages['profit_pct'] / 100
        target = total / (1 - ratio) if mode == 'margin' else total * (1 + ratio)
        report.update(estimate_total=money(total), target_price=money(target),
                      contract_profit=money(contract - total) if contract is not None else None,
                      charges=dict(overhead=money(overhead), risk=money(risk), tax=money(tax)))
    return report

def estimate(request: dict) -> dict:
    # Keep precision local: no changes to callers' Decimal context or input objects.
    with localcontext(Context(prec=80, rounding=ROUND_HALF_UP, Emin=-999999, Emax=999999,
                              capitals=1, clamp=0, flags=[], traps=[DivisionByZero, InvalidOperation, Overflow])):
        return _calculate(request)

def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CostingError('request', 'duplicate_field')
        result[key] = value
    return result

def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise CostingError('request', 'input_too_large')
        request = json.loads(raw, object_pairs_hook=_unique_pairs)
        print(json.dumps(estimate(request), ensure_ascii=False, allow_nan=False))
        return 0
    except (CostingError, ValueError, UnicodeError, RecursionError) as error:
        code = error.code if isinstance(error, CostingError) else 'invalid_json'
        field = error.field if isinstance(error, CostingError) else 'request'
        print(json.dumps(dict(ok=False, error=code, field=field)))
        return 1

if __name__ == '__main__':
    sys.exit(main())
