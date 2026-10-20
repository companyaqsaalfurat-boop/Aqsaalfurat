"""Bounded read-only lookup of prices recorded in draft estimate snapshots.

This is not a current market feed, approved catalogue, authentication, or a rule
for reusing a price. Database paths are trusted local developer configuration.
No database creation, migration, writes, arithmetic, network, or price inference.
"""
from contextlib import closing, contextmanager
from copy import deepcopy
import json
import sqlite3
import sys

try:
    from . import estimate_history as history
except ImportError:
    import estimate_history as history

MAX_BYTES = 2 * 1024 * 1024
SCOPE = 'recorded_draft_prices_not_current_or_approved'
ERROR_CODES = frozenset(('invalid_query', 'not_found', 'unknown_database', 'migration_required',
    'invalid_database_path', 'unsupported_storage_mode', 'database_unavailable',
    'corrupt_record', 'input_too_large', 'invalid_json', 'duplicate_field', 'invalid_arguments'))

class PriceHistoryError(ValueError):
    def __init__(self, code):
        self.code = code if code in ERROR_CODES else 'database_unavailable'
        super().__init__(self.code)


def _query(value):
    if (type(value) is not dict or not {'material_id','unit'} <= value.keys() or
            value.keys() - {'material_id','unit','currency','limit','scan_limit'}):
        raise PriceHistoryError('invalid_query')
    try:
        for key, maximum in (('material_id',80),('unit',40)):
            history.costing._text(value[key], key, maximum)
        # Reject invalid Unicode even for direct library calls.
        history._canonical(value)
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise PriceHistoryError('invalid_query') from None
    if 'currency' in value and value['currency'] not in ('IQD','USD'):
        raise PriceHistoryError('invalid_query')
    limit, scan_limit = value.get('limit',10), value.get('scan_limit',20)
    if type(limit) is not int or not 1 <= limit <= 20 or type(scan_limit) is not int or not 1 <= scan_limit <= 50:
        raise PriceHistoryError('invalid_query')
    query = {key:value[key] for key in ('material_id','unit','currency') if key in value}
    return query, limit, scan_limit


def _check_header(path):
    # immutable SQLite inspection deliberately ignores WAL. Inspect the actual
    # file header before any normal connection so WAL cannot create SHM files.
    with path.open('rb') as stream:
        header = stream.read(100)
    if len(header) < 100 or header[:16] != b'SQLite format 3\x00':
        raise PriceHistoryError('unknown_database')
    if header[18] == 2 or header[19] == 2:
        raise PriceHistoryError('unsupported_storage_mode')


@contextmanager
def _readonly_database(db_path):
    try:
        path = history._path(db_path)
        if not path.exists() or not path.stat().st_size:
            raise PriceHistoryError('not_found')
        _check_header(path)
        uri = path.as_uri()
        # Inspect unknown files without journal recovery or sidecar creation.
        with closing(sqlite3.connect(uri+'?mode=ro&immutable=1',uri=True,timeout=10)) as check:
            history._validate_database(check)
            if check.execute('PRAGMA journal_mode').fetchone()[0] != 'delete':
                raise PriceHistoryError('unsupported_storage_mode')
        # The actual scan uses SQLite locking and one consistent read snapshot,
        # not immutable mode, so a concurrent writer cannot change its contents.
        with closing(sqlite3.connect(uri+'?mode=ro',uri=True,timeout=10,isolation_level=None)) as db:
            try:
                db.execute('BEGIN')
                history._validate_database(db)
                if db.execute('PRAGMA journal_mode').fetchone()[0] != 'delete':
                    raise PriceHistoryError('unsupported_storage_mode')
                yield db
            finally:
                db.rollback()
    except PriceHistoryError:
        raise
    except history.HistoryError as error:
        raise PriceHistoryError(error.code) from None
    except (OSError, sqlite3.Error):
        raise PriceHistoryError('database_unavailable') from None


def lookup_prices(db_path, query):
    """Return bounded historical evidence, never an automatically usable price."""
    filters, limit, scan_limit = _query(query)
    versions = {}
    matching = scanned = 0
    more_estimates = more_prices = False
    # Rank by observation, then most recent saved reference, then version hash.
    # The scan visits newest saved drafts first. A discarded candidate can never
    # gain rank later, so keeping only the current top N bounds application RAM.
    def rank(entry):
        return (entry['price']['observed_on'],entry['occurrences'][0]['saved_at'],entry['version_key'])
    with _readonly_database(db_path) as db:
        cursor = db.execute(f'SELECT {history.READ_COLUMNS} FROM estimates ORDER BY created_at DESC,id DESC LIMIT ?', (scan_limit+1,))
        for row in cursor:
            if scanned >= scan_limit:
                more_estimates = True
                break
            try:
                record = history._with_source(db,history._record(row))
            except history.HistoryError as error:
                raise PriceHistoryError(error.code) from None
            scanned += 1
            used = {line['price_id'] for line in record['report']['lines'] if line['amount'] is not None}
            source_hash = record['source']['sha256'] if record['source'] is not None else None
            for price in record['request']['prices']:
                if any(price[key] != value for key,value in filters.items()):
                    continue
                matching += 1
                key = history._digest(history._canonical(price))
                occurrence = dict(estimate_id=record['id'],saved_at=record['created_at'],
                    as_of=record['request']['as_of'],used_in_calculation=price['id'] in used,
                    boq_source_sha256=source_hash)
                if key in versions:
                    entry=versions[key];entry['occurrence_count'] += 1
                    if len(entry['occurrences']) < 5:entry['occurrences'].append(occurrence)
                    entry['occurrences_truncated'] = entry['occurrence_count'] > 5
                    continue
                entry=dict(version_key=key,price=deepcopy(price),occurrence_count=1,
                           occurrences=[occurrence],occurrences_truncated=False)
                if len(versions) < limit:
                    versions[key]=entry
                else:
                    more_prices=True
                    oldest=min(versions,key=lambda candidate:rank(versions[candidate]))
                    if rank(entry) > rank(versions[oldest]):
                        del versions[oldest]
                        versions[key]=entry
    return dict(schemaVersion=1,scope=SCOPE,query=filters,scanned_estimates=scanned,
                scan_limit=scan_limit,more_estimates=more_estimates,matching_occurrences=matching,
                more_prices=more_prices,prices=sorted(versions.values(),key=rank,reverse=True))


def _unique_pairs(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise PriceHistoryError('duplicate_field')
        result[key]=value
    return result


def main():
    try:
        parser=history._Parser(add_help=False)
        parser.add_argument('--db',required=True)
        args=parser.parse_args()
        raw=sys.stdin.buffer.read(MAX_BYTES+1)
        if len(raw)>MAX_BYTES:raise PriceHistoryError('input_too_large')
        query=json.loads(raw,object_pairs_hook=_unique_pairs)
        result=lookup_prices(args.db,query)
        print(json.dumps(dict(ok=True,history=result),ensure_ascii=False,allow_nan=False))
        return 0
    except (PriceHistoryError,history.HistoryError,ValueError,TypeError,UnicodeError,RecursionError) as error:
        code=error.code if isinstance(error,(PriceHistoryError,history.HistoryError)) else 'invalid_json'
        if code not in ERROR_CODES:code='invalid_query'
        print(json.dumps(dict(ok=False,error=code)))
        return 1

if __name__=='__main__':sys.exit(main())
