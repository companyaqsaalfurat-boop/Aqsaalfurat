"""Developer-only local immutable draft estimates; not identity or approval.

No API, device jobs, official numbering, finalization, or price-source verification.
The database path is trusted local configuration, never a request field. Existing
unknown databases are inspected read-only before any SQLite write connection.
"""
import argparse
from contextlib import closing, contextmanager
from datetime import date, datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import uuid

try:
    from .costing import CostingError, estimate
except ImportError:  # Direct CLI invocation, with this fixed adjacent module.
    from costing import CostingError, estimate

MAX_BYTES = 2 * 1024 * 1024
APP = 'aqsa-live-local-draft-history'
VERSION = 1
KEY = re.compile(r'[A-Za-z0-9_-]{8,80}\Z')
META_SQL = 'CREATE TABLE history_meta (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), app TEXT NOT NULL, version INTEGER NOT NULL)'
RECORD_SQL = "CREATE TABLE estimates (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status = 'draft'), request_json TEXT NOT NULL, report_json TEXT NOT NULL, request_sha256 TEXT NOT NULL, report_sha256 TEXT NOT NULL)"
UPDATE_SQL = "CREATE TRIGGER estimates_no_update BEFORE UPDATE ON estimates BEGIN SELECT RAISE(ABORT, 'immutable_draft'); END"
DELETE_SQL = "CREATE TRIGGER estimates_no_delete BEFORE DELETE ON estimates BEGIN SELECT RAISE(ABORT, 'immutable_draft'); END"
EXPECTED_SCHEMA = {
    ('table', 'history_meta', 'history_meta', META_SQL),
    ('table', 'estimates', 'estimates', RECORD_SQL),
    ('index', 'sqlite_autoindex_estimates_1', 'estimates', None),
    ('index', 'sqlite_autoindex_estimates_2', 'estimates', None),
    ('trigger', 'estimates_no_update', 'estimates', UPDATE_SQL),
    ('trigger', 'estimates_no_delete', 'estimates', DELETE_SQL),
}

class HistoryError(ValueError):
    """Fixed non-confidential error codes; never include paths or input values."""
    def __init__(self, code):
        self.code = code
        super().__init__(code)

def _canonical(value):
    def validate(node, depth=0):
        if depth > 64:
            raise HistoryError('invalid_input')
        if type(node) is dict:
            for key, item in node.items():
                if type(key) is not str:
                    raise HistoryError('invalid_input')
                validate(item, depth + 1)
        elif type(node) is list:
            for item in node:
                validate(item, depth + 1)
        elif node is not None and type(node) not in (str, int, bool):
            raise HistoryError('invalid_input')
    try:
        validate(value)
        encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)
        if len(encoded.encode('utf-8')) > MAX_BYTES:
            raise HistoryError('input_too_large')
        return encoded
    except (ValueError, TypeError, UnicodeError, RecursionError) as error:
        if isinstance(error, HistoryError):
            raise
        raise HistoryError('invalid_input') from None

def _digest(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()

def _schema(db):
    return set(db.execute('SELECT type, name, tbl_name, sql FROM sqlite_master'))

def _validate_database(db):
    if _schema(db) != EXPECTED_SCHEMA:
        raise HistoryError('unknown_database')
    if db.execute('SELECT singleton, app, version FROM history_meta').fetchall() != [(1, APP, VERSION)]:
        raise HistoryError('unknown_database')

def _path(value):
    try:
        if not isinstance(value, (str, os.PathLike)) or not str(value):
            raise HistoryError('invalid_database_path')
        path = Path(value).absolute()
        # This is a trusted developer directory, not a remotely selectable path.
        for component in (path, *path.parents):
            if component.is_symlink():
                raise HistoryError('invalid_database_path')
        if path.exists() and not stat.S_ISREG(path.stat().st_mode):
            raise HistoryError('invalid_database_path')
        if not path.parent.is_dir():
            raise HistoryError('invalid_database_path')
        return path
    except (OSError, ValueError, TypeError):
        raise HistoryError('invalid_database_path') from None

@contextmanager
def _database(db_path):
    path = _path(db_path)
    try:
        # O_EXCL guarantees a newly created file has mode 0600 even with a broad
        # umask. Existing files (including foreign files) are never chmodded.
        try:
            descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(descriptor)
        except FileExistsError:
            pass
        if path.stat().st_size:
            # Immutable read-only inspection avoids WAL/SHM creation on foreign
            # databases. This module only creates default rollback-journal DBs.
            with closing(sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True, timeout=10)) as check:
                _validate_database(check)
        db = sqlite3.connect(path, timeout=10, isolation_level=None)
        try:
            db.execute('BEGIN IMMEDIATE')
            if not _schema(db):
                db.execute(META_SQL)
                db.execute(RECORD_SQL)
                db.execute(UPDATE_SQL)
                db.execute(DELETE_SQL)
                db.execute('INSERT INTO history_meta VALUES (1, ?, ?)', (APP, VERSION))
            _validate_database(db)
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()
    except HistoryError:
        raise
    except (OSError, sqlite3.Error):
        raise HistoryError('database_unavailable') from None

def _shape(value, required, optional=()):
    if type(value) is not dict or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        raise ValueError

def _text(value, maximum=1000):
    if type(value) is not str or not value or len(value) > maximum or any(ord(c) < 32 for c in value):
        raise ValueError

def _date(value):
    _text(value, 10)
    if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', value):
        raise ValueError
    date.fromisoformat(value)

def _decimal(value, signed=False):
    if type(value) is not str or len(value) > 100 or not re.fullmatch(r'-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?' if signed else r'(?:0|[1-9][0-9]*)(?:\.[0-9]+)?', value):
        raise ValueError

def _evidence(value, extra):
    _shape(value, ('source', 'observed_on', 'location', 'verification', 'verified_by', *extra))
    for key in ('source', 'location', 'verified_by'):
        _text(value[key])
    _date(value['observed_on'])
    if value['verification'] not in ('verified', 'historical', 'unverified'):
        raise ValueError

def _validate_report(report):
    # Validate the saved v1 format without rerunning arithmetic or applying a new
    # engine/date policy to an historical snapshot. Hashes detect corruption,
    # not authenticity: a developer with write access can replace a whole DB.
    _shape(report, ('schemaVersion', 'currency', 'as_of', 'complete', 'scope', 'known_subtotal',
                    'categories', 'lines', 'missing', 'warnings', 'estimate_total', 'target_price',
                    'contract_profit', 'charges', 'policy'))
    if type(report['schemaVersion']) is not int or report['schemaVersion'] != 1 or report['currency'] != 'IQD' or type(report['complete']) is not bool or report['scope'] != 'provided_lines_and_explicit_charges_only':
        raise ValueError
    _date(report['as_of'])
    _decimal(report['known_subtotal'])
    _shape(report['categories'], ('materials', 'labor', 'transport'))
    for amount in report['categories'].values():
        _decimal(amount)
    for key in ('lines', 'missing', 'warnings'):
        if type(report[key]) is not list or len(report[key]) > (1002 if key == 'warnings' else 1000):
            raise ValueError
    if not report['lines'] or report['complete'] != (not report['missing']):
        raise ValueError
    for line in report['lines']:
        _shape(line, ('id', 'material_id', 'category', 'unit', 'quantity', 'price_id', 'amount'),
               ('historical', 'price', 'calculation', 'fx_rate'))
        for key in ('id', 'material_id', 'unit', 'price_id'):
            _text(line[key])
        _decimal(line['quantity'])
        if line['category'] not in ('materials', 'labor', 'transport'):
            raise ValueError
        if line['amount'] is None:
            if set(line) != {'id', 'material_id', 'category', 'unit', 'quantity', 'price_id', 'amount'}:
                raise ValueError
        else:
            _decimal(line['amount'])
            if type(line.get('historical')) is not bool:
                raise ValueError
            _text(line['calculation'])
            _evidence(line['price'], ('unit', 'currency', 'amount'))
            _text(line['price']['unit'])
            if line['price']['currency'] not in ('IQD', 'USD'):
                raise ValueError
            _decimal(line['price']['amount'])
            if 'fx_rate' in line:
                _evidence(line['fx_rate'], ('rate', 'from_currency', 'to_currency'))
                if line['fx_rate']['from_currency'] != 'USD' or line['fx_rate']['to_currency'] != 'IQD':
                    raise ValueError
                _decimal(line['fx_rate']['rate'])
    for missing in report['missing']:
        _shape(missing, ('line_id', 'price_id', 'reason'))
        for value in missing.values():
            _text(value)
    for warning in report['warnings']:
        _text(warning)
    policy = report['policy']
    _shape(policy, ('profit_mode', 'overhead_pct', 'risk_pct', 'profit_pct', 'tax_pct', 'contract_value',
                    'tax_basis', 'rounding', 'max_price_age_days', 'allow_historical'))
    if policy['profit_mode'] not in ('markup', 'margin') or type(policy['allow_historical']) is not bool or type(policy['max_price_age_days']) is not int or not 1 <= policy['max_price_age_days'] <= 90:
        raise ValueError
    for key in ('overhead_pct', 'risk_pct', 'profit_pct', 'tax_pct'):
        _decimal(policy[key])
    if policy['contract_value'] is not None:
        _decimal(policy['contract_value'])
    if policy['tax_basis'] not in ('provided_contract_value', 'no_tax_requested'):
        raise ValueError
    _text(policy['rounding'])
    if report['complete']:
        for key in ('estimate_total', 'target_price'):
            _decimal(report[key])
        if report['contract_profit'] is not None:
            _decimal(report['contract_profit'], signed=True)
        _shape(report['charges'], ('overhead', 'risk', 'tax'))
        for amount in report['charges'].values():
            _decimal(amount)
    elif any(report[key] is not None for key in ('estimate_total', 'target_price', 'contract_profit', 'charges')):
        raise ValueError

def _record(row):
    try:
        if str(uuid.UUID(row[0])) != row[0] or row[2] != 'draft':
            raise ValueError
        if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z', row[1]):
            raise ValueError
        datetime.fromisoformat(row[1].replace('Z', '+00:00'))
        request = json.loads(row[3], object_pairs_hook=_unique_pairs)
        report = json.loads(row[4], object_pairs_hook=_unique_pairs)
        for value, encoded, digest in ((request, row[3], row[5]), (report, row[4], row[6])):
            if _canonical(value) != encoded or _digest(encoded) != digest:
                raise ValueError
        _shape(request, ('schemaVersion', 'currency', 'as_of', 'lines', 'prices'), ('fx_rate', 'options'))
        if type(request['lines']) is not list or type(request['prices']) is not list:
            raise ValueError
        _validate_report(report)
        if request['as_of'] != report['as_of'] or request['currency'] != report['currency'] or type(request['schemaVersion']) is not int or request['schemaVersion'] != 1:
            raise ValueError
        return dict(id=row[0], created_at=row[1], status=row[2], request=request,
                    report=report, request_sha256=row[5], report_sha256=row[6])
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, RecursionError):
        raise HistoryError('corrupt_record') from None

COLUMNS = 'id, created_at, status, request_json, report_json, request_sha256, report_sha256'

def save_estimate(db_path, request, *, idempotency_key):
    """Recompute and persist one immutable draft; no caller report is accepted."""
    if not isinstance(idempotency_key, str) or not KEY.fullmatch(idempotency_key):
        raise HistoryError('invalid_idempotency_key')
    canonical_request = _canonical(request)
    snapshot = json.loads(canonical_request)
    try:
        canonical_report = _canonical(estimate(snapshot))
    except (CostingError, TypeError, ValueError, KeyError, ArithmeticError):
        raise HistoryError('invalid_costing_request') from None
    request_hash, report_hash = _digest(canonical_request), _digest(canonical_report)
    with _database(db_path) as db:
        existing = db.execute(f'SELECT {COLUMNS} FROM estimates WHERE idempotency_key = ?', (idempotency_key,)).fetchone()
        if existing:
            stored = _record(existing)
            if existing[5] != request_hash or existing[3] != canonical_request:
                raise HistoryError('idempotency_conflict')
            return stored
        row = (str(uuid.uuid4()), datetime.now(timezone.utc).isoformat(timespec='microseconds').replace('+00:00', 'Z'),
               'draft', canonical_request, canonical_report, request_hash, report_hash)
        db.execute(f'INSERT INTO estimates ({COLUMNS}, idempotency_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', (*row, idempotency_key))
        return _record(row)

def list_estimates(db_path, limit=20):
    """Bounded summaries only; explicit get is required to recover input data."""
    if type(limit) is not int or not 1 <= limit <= 100:
        raise HistoryError('invalid_limit')
    with _database(db_path) as db:
        rows = db.execute(f'SELECT {COLUMNS} FROM estimates ORDER BY created_at DESC, id DESC LIMIT ?', (limit,)).fetchall()
        results = []
        for row in rows:
            report = _record(row)['report']
            results.append(dict(id=row[0], created_at=row[1], status=row[2], currency=report['currency'],
                                as_of=report['as_of'], complete=report['complete'], estimate_total=report['estimate_total'],
                                scope=report['scope'], request_sha256=row[5], report_sha256=row[6]))
        return results

def get_estimate(db_path, estimate_id):
    try:
        if not isinstance(estimate_id, str) or str(uuid.UUID(estimate_id)) != estimate_id:
            raise ValueError
    except ValueError:
        raise HistoryError('invalid_estimate_id') from None
    with _database(db_path) as db:
        row = db.execute(f'SELECT {COLUMNS} FROM estimates WHERE id = ?', (estimate_id,)).fetchone()
        if row is None:
            raise HistoryError('not_found')
        return _record(row)

def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise HistoryError('duplicate_field')
        result[key] = value
    return result

class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise HistoryError('invalid_arguments')

def main():
    try:
        parser = _Parser(add_help=False)
        parser.add_argument('--db', required=True)
        args = parser.parse_args()
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise HistoryError('input_too_large')
        payload = json.loads(raw, object_pairs_hook=_unique_pairs)
        if type(payload) is not dict:
            raise HistoryError('invalid_schema')
        action = payload.get('action')
        if action == 'save' and payload.keys() == {'action', 'request', 'idempotency_key'}:
            result = dict(estimate=save_estimate(args.db, payload['request'], idempotency_key=payload['idempotency_key']))
        elif action == 'list' and set(payload) in ({'action'}, {'action', 'limit'}):
            result = dict(estimates=list_estimates(args.db, payload.get('limit', 20)))
        elif action == 'get' and payload.keys() == {'action', 'estimate_id'}:
            result = dict(estimate=get_estimate(args.db, payload['estimate_id']))
        else:
            raise HistoryError('invalid_schema')
        print(json.dumps(dict(ok=True, **result), ensure_ascii=False, allow_nan=False))
        return 0
    except (HistoryError, ValueError, TypeError, UnicodeError, RecursionError) as error:
        code = error.code if isinstance(error, HistoryError) else 'invalid_json'
        print(json.dumps(dict(ok=False, error=code)))
        return 1

if __name__ == '__main__':
    sys.exit(main())
