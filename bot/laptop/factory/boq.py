"""Bounded CSV BOQ import; no writes, network, formulas, or price inference.

CSV headers use one exact language family. Missing price references become
reserved ``missing:<line id>`` values (SHA256 for long IDs), never a guessed
catalogue match.
Verification fields are source metadata, not authenticated approval.
"""
from copy import deepcopy
import csv
import hashlib
import io
import json
import sys

try:
    from . import costing
except ImportError:  # Direct CLI execution.
    import costing

MAX_BYTES = 2 * 1024 * 1024
ERROR_CODES = frozenset((
    'invalid_schema', 'invalid_filename', 'invalid_encoding', 'input_too_large',
    'invalid_headers', 'invalid_csv', 'invalid_row', 'empty_boq', 'too_many_rows',
    'cell_too_large', 'duplicate_id', 'invalid_quantity', 'invalid_category',
    'reserved_price_id', 'invalid_costing_input', 'invalid_json', 'duplicate_field',
))
_REQUIRED = ('id', 'material_id', 'unit', 'quantity')
_EN = {name: name for name in (*_REQUIRED, 'category', 'price_id', 'description')}
_AR = dict(zip(('ت', 'معرف المادة', 'الوحدة', 'الكمية', 'الصنف', 'معرف السعر', 'الوصف'),
               (*_REQUIRED, 'category', 'price_id', 'description')))
_DIGITS = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫', '01234567890123456789.')


class BoqError(ValueError):
    def __init__(self, code, row=None):
        if code not in ERROR_CODES:
            code = 'invalid_schema'
        self.code, self.row = code, row
        super().__init__(code)


def _text(value, maximum, row):
    try:
        return costing._text(value, 'cell', maximum)
    except costing.CostingError:
        raise BoqError('invalid_row', row) from None


def import_boq(payload):
    """Return strict calculator request, raw source provenance, and real report."""
    required = {'schemaVersion', 'as_of', 'filename', 'csv'}
    if (not isinstance(payload, dict) or not required <= payload.keys() or
            payload.keys() - required - {'prices', 'fx_rate', 'options'} or
            type(payload['schemaVersion']) is not int or payload['schemaVersion'] != 1):
        raise BoqError('invalid_schema')
    filename = payload['filename']
    if (not isinstance(filename, str) or not 1 <= len(filename) <= 120 or
            not filename.lower().endswith('.csv') or filename != filename.strip() or
            any(char in filename for char in '/\\') or
            any(ord(char) < 32 or ord(char) == 127 for char in filename)):
        raise BoqError('invalid_filename')
    if not isinstance(payload['csv'], str):
        raise BoqError('invalid_schema')
    try:
        raw = payload['csv'].encode('utf-8')
        encoded = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode('utf-8')
    except UnicodeError:
        raise BoqError('invalid_encoding') from None
    except (ValueError, TypeError, RecursionError):
        raise BoqError('invalid_schema') from None
    if len(raw) > MAX_BYTES or len(encoded) > MAX_BYTES:
        raise BoqError('input_too_large')
    prices = payload.get('prices', [])
    if not isinstance(prices, list):
        raise BoqError('invalid_schema')
    for price in prices:
        if isinstance(price, dict) and isinstance(price.get('id'), str) and price['id'].startswith('missing:'):
            raise BoqError('reserved_price_id')
    try:
        costing._date(payload['as_of'], 'as_of')
    except costing.CostingError:
        raise BoqError('invalid_costing_input') from None
    # Strip an initial UTF-8 BOM only for parsing; retain it in the source hash.
    source = payload['csv'].removeprefix('\ufeff')
    reader = csv.reader(io.StringIO(source, newline=''), delimiter=',', strict=True)
    lines, provenance, ids = [], [], set()
    try:
        headers = next(reader, [])
        family = _EN if all(header in _EN for header in headers) else _AR
        if (not headers or len(headers) > 12 or len(set(headers)) != len(headers) or
                any(header not in family for header in headers)):
            raise BoqError('invalid_headers')
        fields = [family[header] for header in headers]
        if not set(_REQUIRED) <= set(fields):
            raise BoqError('invalid_headers')
        while True:
            physical_line = reader.line_num + 1
            values = next(reader, None)
            if values is None:
                break
            if any(len(value) > 4096 for value in values):
                raise BoqError('cell_too_large', physical_line)
            if len(values) > 12:
                raise BoqError('invalid_row', physical_line)
            if not any(value.strip() for value in values):
                continue
            if len(values) != len(fields):
                raise BoqError('invalid_row', physical_line)
            if len(lines) >= 500:
                raise BoqError('too_many_rows', physical_line)
            row = {key: value.strip() for key, value in zip(fields, values)}
            identifier = _text(row['id'], 80, physical_line)
            if identifier in ids:
                raise BoqError('duplicate_id', physical_line)
            material = _text(row['material_id'], 80, physical_line)
            unit = _text(row['unit'], 40, physical_line)
            quantity = row['quantity'].translate(_DIGITS)
            try:
                costing._number(quantity, 'quantity', positive=True)
            except costing.CostingError:
                raise BoqError('invalid_quantity', physical_line) from None
            category = row.get('category', 'materials')
            if category not in ('materials', 'labor', 'transport'):
                raise BoqError('invalid_category', physical_line)
            price_id = row.get('price_id', '')
            if price_id.startswith('missing:'):
                raise BoqError('reserved_price_id', physical_line)
            if price_id:
                price_id = _text(price_id, 80, physical_line)
            else:
                missing_id = identifier if len(identifier) <= 72 else hashlib.sha256(identifier.encode('utf-8')).hexdigest()
                price_id = 'missing:' + missing_id
            lines.append(dict(id=identifier, material_id=material, unit=unit, quantity=quantity,
                              category=category, price_id=price_id))
            provenance.append(dict(id=identifier, line=physical_line))
            ids.add(identifier)
    except csv.Error:
        raise BoqError('invalid_csv') from None
    if not lines:
        raise BoqError('empty_boq')
    request = dict(schemaVersion=1, currency='IQD', as_of=payload['as_of'], lines=lines, prices=deepcopy(prices))
    for name in ('fx_rate', 'options'):
        if name in payload:
            request[name] = deepcopy(payload[name])
    try:
        report = costing.estimate(request)
    except costing.CostingError:
        raise BoqError('invalid_costing_input') from None
    return dict(schemaVersion=1, request=request, provenance=dict(filename=filename,
                sha256=hashlib.sha256(raw).hexdigest(), format='csv', rows=provenance), report=report)


def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise BoqError('duplicate_field')
        result[key] = value
    return result


def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise BoqError('input_too_large')
        payload = json.loads(raw, object_pairs_hook=_unique_pairs)
        print(json.dumps(import_boq(payload), ensure_ascii=False, allow_nan=False))
        return 0
    except (BoqError, ValueError, UnicodeError, RecursionError) as error:
        code = error.code if isinstance(error, BoqError) else 'invalid_json'
        result = dict(ok=False, error=code)
        if isinstance(error, BoqError) and type(error.row) is int and error.row > 0:
            result['row'] = error.row
        print(json.dumps(result))
        return 1


if __name__ == '__main__':
    sys.exit(main())
