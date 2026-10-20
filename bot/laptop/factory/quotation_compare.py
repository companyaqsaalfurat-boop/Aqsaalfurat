"""Compare supplied quotation arithmetic; no supplier research or recommendation.

Prices, dates, and terms are supplied metadata, not authenticated approval or
proof a supplier is genuine. No costs are inferred or added for unknown terms.
"""
from copy import deepcopy
import json
import sys

try:
    from . import costing
except ImportError:  # Fixed adjacent module for direct CLI invocation.
    import costing

MAX_BYTES = 2 * 1024 * 1024
SCOPE = 'provided_lines_only_not_procurement_recommendation'
ERROR_CODES = frozenset(('invalid_schema', 'invalid_quote', 'invalid_terms', 'invalid_date',
                         'duplicate_quote_id', 'invalid_costing_input', 'input_too_large',
                         'invalid_json', 'duplicate_field'))

class QuotationError(ValueError):
    def __init__(self, code):
        self.code = code if code in ERROR_CODES else 'invalid_schema'
        super().__init__(self.code)


def _object(value, required, optional=(), code='invalid_schema'):
    if (type(value) is not dict or not set(required) <= value.keys() or
            value.keys() - set(required) - set(optional)):
        raise QuotationError(code)


def _text(value, maximum, code='invalid_quote'):
    try:
        return costing._text(value, 'metadata', maximum)
    except costing.CostingError:
        raise QuotationError(code) from None


def _date(value):
    try:
        return costing._date(value, 'date')
    except costing.CostingError:
        raise QuotationError('invalid_date') from None


def compare_quotations(payload):
    """Return actual costing reports for the same explicitly linked BOQ lines."""
    try:
        raw = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode('utf-8')
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise QuotationError('invalid_schema') from None
    if len(raw) > MAX_BYTES:
        raise QuotationError('input_too_large')
    _object(payload, ('schemaVersion', 'as_of', 'lines', 'quotes'), ('max_price_age_days',))
    if type(payload['schemaVersion']) is not int or payload['schemaVersion'] != 1:
        raise QuotationError('invalid_schema')
    as_of = _date(payload['as_of'])
    max_age = payload.get('max_price_age_days', 90)
    if type(max_age) is not int or not 1 <= max_age <= 90:
        raise QuotationError('invalid_schema')
    if type(payload['lines']) is not list or not 1 <= len(payload['lines']) <= 500:
        raise QuotationError('invalid_schema')
    if type(payload['quotes']) is not list or not 1 <= len(payload['quotes']) <= 10:
        raise QuotationError('invalid_schema')
    result, identifiers = [], set()
    for quote in payload['quotes']:
        _object(quote, ('id', 'supplier', 'reference', 'kind', 'valid_until', 'terms', 'prices'), ('fx_rate',), 'invalid_quote')
        identifier = _text(quote['id'], 80)
        if identifier != identifier.strip():
            raise QuotationError('invalid_quote')
        if identifier in identifiers:
            raise QuotationError('duplicate_quote_id')
        identifiers.add(identifier)
        supplier, reference = _text(quote['supplier'], 200), _text(quote['reference'], 200)
        if quote['kind'] != 'supplier_quote':
            raise QuotationError('invalid_quote')
        _object(quote['terms'], ('delivery', 'tax'), code='invalid_terms')
        if any(value not in ('included', 'excluded', 'unknown') for value in quote['terms'].values()):
            raise QuotationError('invalid_terms')
        valid_until = _date(quote['valid_until']) if quote['valid_until'] is not None else None
        request = dict(schemaVersion=1, currency='IQD', as_of=payload['as_of'],
                       lines=deepcopy(payload['lines']), prices=deepcopy(quote['prices']),
                       options=dict(allow_historical=False, max_price_age_days=max_age))
        if 'fx_rate' in quote:
            request['fx_rate'] = deepcopy(quote['fx_rate'])
        try:
            report = costing.estimate(request)
        except costing.CostingError:
            raise QuotationError('invalid_costing_input') from None
        # Every price has been validated by costing, including unused catalogue
        # entries. A quote cannot precede its own price observation.
        if valid_until is not None and any(_date(price['observed_on']) > valid_until for price in quote['prices']):
            raise QuotationError('invalid_date')
        validity = 'unknown' if valid_until is None else 'expired' if valid_until < as_of else 'current'
        result.append(dict(id=identifier, supplier=supplier, reference=reference,
                           valid_until=quote['valid_until'], terms=deepcopy(quote['terms']),
                           validity=validity, report=report,
                           comparison_total=report['estimate_total'] if report['complete'] and validity == 'current' else None))
    return dict(schemaVersion=1, currency='IQD', as_of=payload['as_of'], scope=SCOPE, quotes=result)


def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise QuotationError('duplicate_field')
        result[key] = value
    return result


def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise QuotationError('input_too_large')
        payload = json.loads(raw, object_pairs_hook=_unique_pairs)
        print(json.dumps(compare_quotations(payload), ensure_ascii=False, allow_nan=False))
        return 0
    except (QuotationError, ValueError, TypeError, UnicodeError, RecursionError) as error:
        code = error.code if isinstance(error, QuotationError) else 'invalid_json'
        print(json.dumps(dict(ok=False, error=code)))
        return 1

if __name__ == '__main__':
    sys.exit(main())
