"""Local developer workflow for a draft estimate and its original BOQ source.

The SQLite draft and filesystem archive cannot share a transaction. A failed
archive is reported as pending with the durable draft ID; retrying the exact
idempotency key and input resumes without creating a second draft.
"""
import json
import os
import stat
import sys

try:
    from . import boq_archive, estimate_history as history
except ImportError:
    import boq_archive
    import estimate_history as history

MAX_BYTES = history.MAX_BYTES


def save_with_source(db_path, archive_dir, boq_payload, *, idempotency_key):
    # History's legacy writer can accept an existing world-readable file. This
    # wrapper carries potentially private BOQ and quotations, so fail before
    # saving anything. Never change an existing file's permissions silently.
    path = history._path(db_path)
    try:
        if path.exists() and os.name == 'posix':
            info = path.stat()
            if (not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) & 0o077 or
                    info.st_uid != os.getuid()):
                raise history.HistoryError('invalid_database_path')
    except OSError:
        raise history.HistoryError('invalid_database_path') from None
    record = history.save_boq_estimate(db_path, boq_payload, idempotency_key=idempotency_key)
    base = dict(schemaVersion=1, estimate_id=record['id'], status='draft',
                request_sha256=record['request_sha256'], report_sha256=record['report_sha256'],
                source_sha256=record['source_sha256'],
                scope='local_draft_and_recorded_source_only')
    try:
        archived = boq_archive.archive_boq(db_path, archive_dir, dict(
            estimate_id=record['id'], filename=boq_payload['filename'], csv=boq_payload['csv']))
    except boq_archive.ArchiveError as error:
        return dict(base, state='draft_saved_archive_pending', archive_error=error.code)
    return dict(base, state='draft_archived', archive_status=archived['status'])


def main():
    try:
        parser = history._Parser(add_help=False)
        parser.add_argument('--db', required=True)
        parser.add_argument('--archive', required=True)
        args = parser.parse_args()
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise history.HistoryError('input_too_large')
        payload = json.loads(raw, object_pairs_hook=history._unique_pairs)
        if (type(payload) is not dict or payload.keys() !=
                {'action', 'boq', 'idempotency_key'} or payload['action'] != 'save_with_source'):
            raise history.HistoryError('invalid_schema')
        result = save_with_source(args.db, args.archive, payload['boq'],
                                  idempotency_key=payload['idempotency_key'])
        pending = result['state'] == 'draft_saved_archive_pending'
        print(json.dumps(dict(ok=not pending, **result), ensure_ascii=False))
        return 2 if pending else 0
    except (history.HistoryError, ValueError, TypeError, UnicodeError, RecursionError) as error:
        code = error.code if isinstance(error, history.HistoryError) else 'invalid_json'
        print(json.dumps(dict(ok=False, error=code)))
        return 1


if __name__ == '__main__':
    sys.exit(main())
