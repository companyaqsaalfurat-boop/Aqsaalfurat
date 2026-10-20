"""Compare supplied BOQ text to a saved draft's source fingerprint, read-only.

This checks byte equality to what the importer received. It does not archive a
file, authenticate its author, approve a price, or access the office agent.
"""
import hashlib
import json
import re
import sys
import uuid

try:
    from . import estimate_history as history, price_history
except ImportError:
    import estimate_history as history
    import price_history

MAX_BYTES = history.MAX_BYTES
SCOPE = 'byte_match_to_recorded_draft_source_only'
ERROR_CODES = frozenset(('invalid_query', 'not_found', 'source_unavailable', 'unknown_database',
    'migration_required', 'invalid_database_path', 'unsupported_storage_mode',
    'database_unavailable', 'corrupt_record', 'input_too_large', 'invalid_json',
    'duplicate_field', 'invalid_arguments'))


class EvidenceError(ValueError):
    def __init__(self, code):
        self.code = code if code in ERROR_CODES else 'database_unavailable'
        super().__init__(self.code)


def _query(value):
    if type(value) is not dict or value.keys() != {'estimate_id', 'filename', 'csv'}:
        raise EvidenceError('invalid_query')
    try:
        identifier, filename, csv = (value[key] for key in ('estimate_id', 'filename', 'csv'))
        if (type(identifier) is not str or str(uuid.UUID(identifier)) != identifier or
                type(filename) is not str or not 1 <= len(filename) <= 120 or
                filename != filename.strip() or not filename.lower().endswith('.csv') or
                any(c in filename for c in '/\\') or
                any(ord(c) < 32 or ord(c) == 127 for c in filename) or
                type(csv) is not str):
            raise ValueError
        encoded = csv.encode('utf-8')
        if len(encoded) > MAX_BYTES or len(history._canonical(value).encode('utf-8')) > MAX_BYTES:
            raise EvidenceError('input_too_large')
        return identifier, filename, encoded
    except EvidenceError:
        raise
    except (ValueError, TypeError, UnicodeError, RecursionError, KeyError):
        raise EvidenceError('invalid_query') from None


def verify_boq(db_path, query):
    """A match only proves the supplied UTF-8 bytes and filename were recorded."""
    identifier, filename, encoded = _query(query)
    try:
        with price_history._readonly_database(db_path) as db:
            row = db.execute(f'SELECT {history.READ_COLUMNS} FROM estimates WHERE id = ?', (identifier,)).fetchone()
            if row is None:
                raise EvidenceError('not_found')
            record = history._with_source(db, history._record(row))
            source = record['source']
            if source is None:
                raise EvidenceError('source_unavailable')
            matched = source['filename'] == filename and source['sha256'] == hashlib.sha256(encoded).hexdigest()
            return dict(schemaVersion=1, scope=SCOPE, matches=matched)
    except (price_history.PriceHistoryError, history.HistoryError) as error:
        raise EvidenceError(error.code) from None


def main():
    try:
        parser = history._Parser(add_help=False)
        parser.add_argument('--db', required=True)
        args = parser.parse_args()
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise EvidenceError('input_too_large')
        payload = json.loads(raw, object_pairs_hook=history._unique_pairs)
        result = verify_boq(args.db, payload)
        print(json.dumps(dict(ok=True, evidence=result), ensure_ascii=False))
        return 0
    except (EvidenceError, history.HistoryError, ValueError, TypeError, UnicodeError, RecursionError) as error:
        code = error.code if isinstance(error, (EvidenceError, history.HistoryError)) else 'invalid_json'
        print(json.dumps(dict(ok=False, error=code if code in ERROR_CODES else 'invalid_query')))
        return 1


if __name__ == '__main__':
    sys.exit(main())
