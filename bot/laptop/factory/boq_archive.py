"""Developer-only immutable local BOQ source archive for draft evidence.

Never sends or prints an official document. The archive directory is explicit,
pre-created, private, and trusted; no remote route or credential is provided.
The fingerprint proves byte equality to the importer input, not authenticity.
"""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import uuid

try:
    from . import boq_evidence, estimate_history as history, price_history
except ImportError:
    import boq_evidence
    import estimate_history as history
    import price_history

MAX_BYTES = history.MAX_BYTES
ERROR_CODES = frozenset(('invalid_query', 'source_mismatch', 'archive_missing',
    'archive_conflict', 'invalid_archive_directory', 'archive_unavailable',
    'not_found', 'source_unavailable', 'unknown_database', 'migration_required',
    'invalid_database_path', 'unsupported_storage_mode', 'database_unavailable',
    'corrupt_record', 'input_too_large', 'invalid_json', 'duplicate_field',
    'invalid_arguments'))
NOFOLLOW = getattr(os, 'O_NOFOLLOW', 0)


class ArchiveError(ValueError):
    def __init__(self, code):
        self.code = code if code in ERROR_CODES else 'archive_unavailable'
        super().__init__(self.code)


def _source(db_path, estimate_id):
    try:
        if type(estimate_id) is not str or str(uuid.UUID(estimate_id)) != estimate_id:
            raise ArchiveError('invalid_query')
        with price_history._readonly_database(db_path) as db:
            row = db.execute(f'SELECT {history.READ_COLUMNS} FROM estimates WHERE id = ?', (estimate_id,)).fetchone()
            if row is None:
                raise ArchiveError('not_found')
            source = history._with_source(db, history._record(row))['source']
            if source is None:
                raise ArchiveError('source_unavailable')
            return source
    except (price_history.PriceHistoryError, history.HistoryError) as error:
        raise ArchiveError(error.code) from None
    except (ValueError, TypeError) as error:
        if isinstance(error, ArchiveError):
            raise
        raise ArchiveError('invalid_query') from None


@contextmanager
def _private_directory(value):
    try:
        if not isinstance(value, (str, os.PathLike)) or not str(value) or not NOFOLLOW:
            raise ArchiveError('invalid_archive_directory')
        if '..' in Path(value).parts:
            raise ArchiveError('invalid_archive_directory')
        path = Path(value).absolute()
        if any(component.is_symlink() for component in (path, *path.parents)):
            raise ArchiveError('invalid_archive_directory')
        flags = os.O_RDONLY | os.O_DIRECTORY | NOFOLLOW
        fd = os.open(path, flags)
        try:
            info = os.fstat(fd)
            if (not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) & 0o077 or
                    (hasattr(os, 'getuid') and info.st_uid != os.getuid())):
                raise ArchiveError('invalid_archive_directory')
            yield fd
        finally:
            os.close(fd)
    except ArchiveError:
        raise
    except (OSError, ValueError, TypeError):
        raise ArchiveError('invalid_archive_directory') from None


def _check_existing(root_fd, filename, expected_hash):
    try:
        flags = os.O_RDONLY | NOFOLLOW | getattr(os, 'O_NONBLOCK', 0)
        fd = os.open(filename, flags, dir_fd=root_fd)
        try:
            info = os.fstat(fd)
            # A simultaneous publisher can still have its private pending name
            # linked to the target. Both links point at this same immutable blob.
            if (not stat.S_ISREG(info.st_mode) or not 1 <= info.st_nlink <= 2 or
                    stat.S_IMODE(info.st_mode) & 0o077 or info.st_size > MAX_BYTES):
                raise ArchiveError('archive_conflict')
            chunks = []
            left = info.st_size
            while left:
                chunk = os.read(fd, min(left, 65536))
                if not chunk:
                    break
                chunks.append(chunk)
                left -= len(chunk)
            raw = b''.join(chunks)
            if len(raw) != info.st_size or hashlib.sha256(raw).hexdigest() != expected_hash:
                raise ArchiveError('archive_conflict')
            return raw
        finally:
            os.close(fd)
    except FileNotFoundError:
        raise ArchiveError('archive_missing') from None
    except ArchiveError:
        raise
    except OSError:
        raise ArchiveError('archive_conflict') from None


def archive_boq(db_path, archive_dir, query):
    """Atomically create <draft UUID>.csv after exact saved fingerprint match."""
    try:
        estimate_id, filename, raw = boq_evidence._query(query)
    except boq_evidence.EvidenceError as error:
        raise ArchiveError(error.code) from None
    source = _source(db_path, estimate_id)
    expected = source['sha256']
    if source['filename'] != filename or hashlib.sha256(raw).hexdigest() != expected:
        raise ArchiveError('source_mismatch')
    target = estimate_id + '.csv'
    with _private_directory(archive_dir) as root_fd:
        try:
            _check_existing(root_fd, target, expected)
            status = 'already_archived'
        except ArchiveError as error:
            if error.code != 'archive_missing':
                raise
            temporary = '.pending-' + uuid.uuid4().hex
            try:
                fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | NOFOLLOW, 0o600, dir_fd=root_fd)
                try:
                    with os.fdopen(fd, 'wb', closefd=False) as stream:
                        stream.write(raw)
                        stream.flush()
                    os.fsync(fd)
                finally:
                    os.close(fd)
                try:
                    os.link(temporary, target, src_dir_fd=root_fd, dst_dir_fd=root_fd, follow_symlinks=False)
                    os.fsync(root_fd)
                    status = 'archived'
                except FileExistsError:
                    _check_existing(root_fd, target, expected)
                    status = 'already_archived'
            except ArchiveError:
                raise
            except OSError:
                raise ArchiveError('archive_unavailable') from None
            finally:
                try:
                    os.unlink(temporary, dir_fd=root_fd)
                    os.fsync(root_fd)
                except FileNotFoundError:
                    pass
                except OSError:
                    raise ArchiveError('archive_unavailable') from None
        # A read catches a replacement/corrupt target before success is reported.
        _check_existing(root_fd, target, expected)
    return dict(schemaVersion=1, scope='recorded_draft_source_bytes_only',
                estimate_id=estimate_id, sha256=expected, status=status)


def verify_archive(db_path, archive_dir, estimate_id):
    source = _source(db_path, estimate_id)
    with _private_directory(archive_dir) as root_fd:
        _check_existing(root_fd, estimate_id + '.csv', source['sha256'])
    return dict(schemaVersion=1, scope='recorded_draft_source_bytes_only',
                estimate_id=estimate_id, sha256=source['sha256'], status='verified')


def main():
    try:
        parser = history._Parser(add_help=False)
        parser.add_argument('--db', required=True)
        parser.add_argument('--archive', required=True)
        args = parser.parse_args()
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ArchiveError('input_too_large')
        payload = json.loads(raw, object_pairs_hook=history._unique_pairs)
        if type(payload) is not dict:
            raise ArchiveError('invalid_query')
        if payload.get('action') == 'save' and payload.keys() == {'action', 'estimate_id', 'filename', 'csv'}:
            result = archive_boq(args.db, args.archive, {key: payload[key] for key in ('estimate_id', 'filename', 'csv')})
        elif payload.get('action') == 'verify' and payload.keys() == {'action', 'estimate_id'}:
            result = verify_archive(args.db, args.archive, payload['estimate_id'])
        else:
            raise ArchiveError('invalid_query')
        print(json.dumps(dict(ok=True, archive=result), ensure_ascii=False))
        return 0
    except (ArchiveError, history.HistoryError, ValueError, TypeError, UnicodeError, RecursionError) as error:
        code = error.code if isinstance(error, (ArchiveError, history.HistoryError)) else 'invalid_json'
        print(json.dumps(dict(ok=False, error=code if code in ERROR_CODES else 'invalid_query')))
        return 1


if __name__ == '__main__':
    sys.exit(main())
