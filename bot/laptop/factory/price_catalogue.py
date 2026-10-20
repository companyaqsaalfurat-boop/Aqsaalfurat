"""Local development curation ledger for manually supplied fictional prices.

Review references are untrusted metadata until a separate authenticated identity
and approval adapter exists. Nothing here exports a price to the cost engine.
No network, Cloudflare route, Windows job, official bid, or company catalogue.
"""
import argparse
from contextlib import closing, contextmanager
from datetime import date, datetime, timezone
import hashlib
import json
import os
import re
import sqlite3
import stat
import sys
import uuid

try:
    from . import costing, estimate_history as history
except ImportError:
    import costing
    import estimate_history as history

APP = 'aqsa-live-local-price-curation'
VERSION = 1
MAX_BYTES = 2 * 1024 * 1024
KEY = re.compile(r'[A-Za-z0-9_-]{8,80}\Z')
SHA = re.compile(r'[0-9a-f]{64}\Z')
USAGE = 'never_automatic_costing_input'
META_SQL = 'CREATE TABLE catalogue_meta (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), app TEXT NOT NULL, version INTEGER NOT NULL)'
PROPOSALS_SQL = 'CREATE TABLE proposals (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, payload_json TEXT NOT NULL, payload_sha256 TEXT NOT NULL, supersedes TEXT REFERENCES proposals(id))'
REVIEWS_SQL = 'CREATE TABLE reviews (id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL UNIQUE REFERENCES proposals(id), idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, payload_json TEXT NOT NULL, payload_sha256 TEXT NOT NULL, proposal_sha256 TEXT NOT NULL)'
TRIGGERS = tuple(f"CREATE TRIGGER {table}_no_{action} BEFORE {action.upper()} ON {table} BEGIN SELECT RAISE(ABORT, 'immutable_{table}'); END" for table in ('proposals','reviews') for action in ('update','delete'))
SCHEMA = [META_SQL, PROPOSALS_SQL, REVIEWS_SQL, *TRIGGERS]
EXPECTED = None


class CatalogueError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def _canonical(value):
    try:
        text = history._canonical(value)
        if len(text.encode('utf-8')) > MAX_BYTES:
            raise CatalogueError('input_too_large')
        return text
    except history.HistoryError as error:
        raise CatalogueError('input_too_large' if error.code == 'input_too_large' else 'invalid_schema') from None


def _hash(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def _uuid(value):
    return type(value) is str and bool(re.fullmatch(r'[0-9a-f-]{36}', value)) and str(uuid.UUID(value)) == value


def _text(value, limit):
    return type(value) is str and bool(value.strip()) and value == value.strip() and len(value) <= limit and all(ord(c) >= 32 and ord(c) != 127 for c in value)


def _price(value):
    fields = {'id','material_id','unit','currency','amount','source','observed_on','location','kind','verification'}
    if type(value) is not dict or value.keys() != fields:
        raise CatalogueError('invalid_proposal')
    try:
        for key, size in (('id',80),('material_id',80),('unit',40),('source',300),('location',200)):
            if not _text(value[key],size):raise ValueError
        if value['currency'] not in ('IQD','USD') or value['kind'] not in ('owner_reference','supplier_quote'):
            raise ValueError
        # This local ledger cannot authenticate Harith or a supplier. A later
        # identity adapter must make any stronger status a separate contract.
        if value['verification'] not in ('unverified','historical'):
            raise ValueError
        costing._number(value['amount'],'amount',positive=True)
        if costing._date(value['observed_on'],'observed_on') > date.today():
            raise ValueError
        _canonical(value)
    except (ValueError,TypeError,KeyError,costing.CostingError):
        raise CatalogueError('invalid_proposal') from None
    except CatalogueError:
        raise CatalogueError('invalid_proposal') from None


def _proposal(value):
    if (type(value) is not dict or not {'schemaVersion','price'} <= value.keys() or
            value.keys() - {'schemaVersion','price','supersedes'} or
            type(value['schemaVersion']) is not int or value['schemaVersion'] != 1):
        raise CatalogueError('invalid_proposal')
    _price(value['price'])
    if 'supersedes' in value:
        try:
            if not _uuid(value['supersedes']):raise ValueError
        except (ValueError,TypeError,AttributeError):
            raise CatalogueError('invalid_proposal') from None
    try:return _canonical(value)
    except CatalogueError as error:
        raise CatalogueError('input_too_large' if error.code == 'input_too_large' else 'invalid_proposal') from None


def _review(value):
    fields = {'proposal_id','proposal_sha256','decision','reviewer_reference','review_reference','note'}
    if type(value) is not dict or value.keys() != fields:
        raise CatalogueError('invalid_review')
    try:
        if not _uuid(value['proposal_id']) or type(value['proposal_sha256']) is not str or not SHA.fullmatch(value['proposal_sha256']):
            raise ValueError
        if value['decision'] not in ('marked_reviewed','needs_correction'):
            raise ValueError
        for key, size in (('reviewer_reference',80),('review_reference',120),('note',500)):
            if not _text(value[key],size):raise ValueError
        return _canonical(value)
    except (ValueError,TypeError,AttributeError):
        raise CatalogueError('invalid_review') from None


def _schema(db):
    return set(db.execute('SELECT type,name,tbl_name,sql FROM sqlite_master'))


def _expected():
    global EXPECTED
    if EXPECTED is None:
        with closing(sqlite3.connect(':memory:')) as db:
            for sql in SCHEMA:db.execute(sql)
            db.execute('INSERT INTO catalogue_meta VALUES (1,?,?)',(APP,VERSION))
            EXPECTED = _schema(db)
    return EXPECTED


def _validate(db):
    if _schema(db) != _expected() or db.execute('SELECT singleton,app,version FROM catalogue_meta').fetchall() != [(1,APP,VERSION)]:
        raise CatalogueError('unknown_database')
    if db.execute('PRAGMA journal_mode').fetchone()[0] != 'delete':
        raise CatalogueError('unsupported_storage_mode')
    if db.execute('PRAGMA foreign_key_check').fetchone() is not None:
        raise CatalogueError('corrupt_record')


def _path(value):
    try:
        path=history._path(value)
        if path.exists():
            info=path.stat()
            # No automatic chmod or ownership takeover of an existing DB.
            if stat.S_IMODE(info.st_mode)&0o077 or hasattr(os,'getuid') and info.st_uid!=os.getuid():
                raise CatalogueError('invalid_database_path')
        return path
    except history.HistoryError:
        raise CatalogueError('invalid_database_path') from None


def _header(path):
    with path.open('rb') as stream:head=stream.read(100)
    if len(head)<100 or head[:16]!=b'SQLite format 3\x00':
        raise CatalogueError('unknown_database')
    if head[18]==2 or head[19]==2:
        raise CatalogueError('unsupported_storage_mode')


def _inspect(path):
    _header(path)
    journal=path.with_name(path.name+'-journal')
    if journal.exists() and journal.stat().st_size:
        raise CatalogueError('unsupported_storage_mode')
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1',uri=True,timeout=10)) as db:
        _validate(db)


@contextmanager
def _database(db_path, create=False, write=False):
    try:
        path=_path(db_path)
        created=False
        if not path.exists():
            if not create:raise CatalogueError('not_found')
            descriptor=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            os.close(descriptor)
            created=True
            # An interrupted first transaction may leave an empty 0600 file.
            # It is never overwritten on the next call; the developer must
            # inspect/remove their own abandoned file explicitly.
        if path.stat().st_size:_inspect(path)
        elif not created:raise CatalogueError('unknown_database')
        if not write:
            with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=10,isolation_level=None)) as db:
                db.execute('BEGIN')
                try:
                    _validate(db)
                    yield db
                finally:db.rollback()
            return
        with closing(sqlite3.connect(path,timeout=10,isolation_level=None)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('BEGIN IMMEDIATE')
            try:
                if not _schema(db):
                    for sql in SCHEMA:db.execute(sql)
                    db.execute('INSERT INTO catalogue_meta VALUES (1,?,?)',(APP,VERSION))
                _validate(db)
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise
    except CatalogueError:
        raise
    except (OSError,sqlite3.Error):
        raise CatalogueError('database_unavailable') from None


def _key(value):
    if type(value) is not str or not KEY.fullmatch(value):
        raise CatalogueError('invalid_idempotency_key')


def _row(row, kind):
    try:
        if not _uuid(row[0]) or not KEY.fullmatch(row[1]):raise ValueError
        datetime.fromisoformat(row[2].replace('Z','+00:00'))
        payload=json.loads(row[3],object_pairs_hook=history._unique_pairs)
        if _canonical(payload)!=row[3] or _hash(row[3])!=row[4]:raise ValueError
        if kind=='proposal':
            _proposal(payload)
            if payload.get('supersedes')!=row[5]:raise ValueError
            return dict(id=row[0],created_at=row[2],state='proposed_unreviewed',usage=USAGE,
                        price=payload['price'],supersedes=row[5],payload_sha256=row[4])
        _review(payload)
        if payload['proposal_id']!=row[5] or payload['proposal_sha256']!=row[6]:raise ValueError
        return dict(id=row[0],proposal_id=row[5],created_at=row[2],state='review_recorded_identity_unverified',
                    usage=USAGE,decision=payload['decision'],reviewer_reference=payload['reviewer_reference'],
                    review_reference=payload['review_reference'],note=payload['note'],payload_sha256=row[4],proposal_sha256=row[6])
    except (ValueError,TypeError,KeyError,IndexError,AttributeError,history.HistoryError,CatalogueError):
        raise CatalogueError('corrupt_record') from None


P_COLS='id,idempotency_key,created_at,payload_json,payload_sha256,supersedes'
R_COLS='id,idempotency_key,created_at,payload_json,payload_sha256,proposal_id,proposal_sha256'


def _now():
    return datetime.now(timezone.utc).isoformat(timespec='microseconds').replace('+00:00','Z')


def propose(db_path, proposal, *, idempotency_key):
    _key(idempotency_key)
    encoded=_proposal(proposal)
    digest=_hash(encoded)
    with _database(db_path,create=True,write=True) as db:
        old=db.execute(f'SELECT {P_COLS} FROM proposals WHERE idempotency_key=?',(idempotency_key,)).fetchone()
        if old:
            result=_row(old,'proposal')
            if old[3]!=encoded:raise CatalogueError('idempotency_conflict')
            return result
        prior=proposal.get('supersedes')
        if prior:
            row=db.execute(f'SELECT {P_COLS} FROM proposals WHERE id=?',(prior,)).fetchone()
            if row is None:raise CatalogueError('invalid_supersedes')
            previous=_row(row,'proposal')['price']
            if any(previous[k]!=proposal['price'][k] for k in ('material_id','unit','currency')):
                raise CatalogueError('invalid_supersedes')
        row=(str(uuid.uuid4()),idempotency_key,_now(),encoded,digest,prior)
        db.execute(f'INSERT INTO proposals ({P_COLS}) VALUES (?,?,?,?,?,?)',row)
        return _row(row,'proposal')


def record_review(db_path, review, *, idempotency_key):
    _key(idempotency_key)
    encoded=_review(review)
    with _database(db_path,write=True) as db:
        old=db.execute(f'SELECT {R_COLS} FROM reviews WHERE idempotency_key=?',(idempotency_key,)).fetchone()
        if old:
            result=_row(old,'review')
            if old[3]!=encoded:raise CatalogueError('idempotency_conflict')
            proposal_row=db.execute(f'SELECT {P_COLS} FROM proposals WHERE id=?',(result['proposal_id'],)).fetchone()
            if proposal_row is None or _row(proposal_row,'proposal')['payload_sha256']!=result['proposal_sha256']:
                raise CatalogueError('corrupt_record')
            return result
        row=db.execute(f'SELECT {P_COLS} FROM proposals WHERE id=?',(review['proposal_id'],)).fetchone()
        if row is None:raise CatalogueError('not_found')
        proposal=_row(row,'proposal')
        if proposal['payload_sha256']!=review['proposal_sha256']:
            raise CatalogueError('stale_proposal')
        if db.execute('SELECT 1 FROM reviews WHERE proposal_id=?',(review['proposal_id'],)).fetchone():
            raise CatalogueError('already_reviewed')
        if db.execute("SELECT 1 FROM reviews WHERE json_extract(payload_json,'$.review_reference')=?",
                      (review['review_reference'],)).fetchone():
            raise CatalogueError('review_reference_conflict')
        item=(str(uuid.uuid4()),idempotency_key,_now(),encoded,_hash(encoded),review['proposal_id'],review['proposal_sha256'])
        db.execute(f'INSERT INTO reviews ({R_COLS}) VALUES (?,?,?,?,?,?,?)',item)
        return _row(item,'review')


def get(db_path, identifier):
    try:
        if not _uuid(identifier):raise ValueError
    except (ValueError,TypeError,AttributeError):
        raise CatalogueError('invalid_id') from None
    with _database(db_path) as db:
        row=db.execute(f'SELECT {P_COLS} FROM proposals WHERE id=?',(identifier,)).fetchone()
        if row is None:raise CatalogueError('not_found')
        proposal=_row(row,'proposal')
        review=db.execute(f'SELECT {R_COLS} FROM reviews WHERE proposal_id=?',(identifier,)).fetchone()
        result=_row(review,'review') if review else None
        if result and result['proposal_sha256']!=proposal['payload_sha256']:
            raise CatalogueError('corrupt_record')
        return dict(proposal,review=result)


def list_records(db_path, limit=20):
    if type(limit) is not int or not 1<=limit<=50:
        raise CatalogueError('invalid_limit')
    with _database(db_path) as db:
        rows=db.execute(f'SELECT {P_COLS} FROM proposals ORDER BY created_at DESC,id DESC LIMIT ?',(limit,)).fetchall()
        return [_row(row,'proposal') for row in rows]


def events(db_path, identifier):
    record=get(db_path,identifier)
    # Both records are append-only; expose references without price text.
    result=[dict(kind='proposal',id=record['id'],at=record['created_at'],payload_sha256=record['payload_sha256'])]
    if record['review']:
        result.append(dict(kind='review',id=record['review']['id'],at=record['review']['created_at'],
                           payload_sha256=record['review']['payload_sha256']))
    return result


def _unique_pairs(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise CatalogueError('duplicate_field')
        result[key]=value
    return result


def main():
    try:
        parser=history._Parser(add_help=False)
        parser.add_argument('--db',required=True)
        args=parser.parse_args()
        raw=sys.stdin.buffer.read(MAX_BYTES+1)
        if len(raw)>MAX_BYTES:raise CatalogueError('input_too_large')
        payload=json.loads(raw,object_pairs_hook=_unique_pairs)
        if type(payload) is not dict:raise CatalogueError('invalid_schema')
        action=payload.get('action')
        if action=='propose' and payload.keys()=={'action','proposal','idempotency_key'}:
            result=dict(record=propose(args.db,payload['proposal'],idempotency_key=payload['idempotency_key']))
        elif action=='review' and payload.keys()=={'action','review','idempotency_key'}:
            result=dict(review=record_review(args.db,payload['review'],idempotency_key=payload['idempotency_key']))
        elif action=='get' and payload.keys()=={'action','id'}:
            result=dict(record=get(args.db,payload['id']))
        elif action=='list' and set(payload) in ({'action'},{'action','limit'}):
            result=dict(records=list_records(args.db,payload.get('limit',20)))
        elif action=='events' and payload.keys()=={'action','id'}:
            result=dict(events=events(args.db,payload['id']))
        else:raise CatalogueError('invalid_schema')
        print(json.dumps(dict(ok=True,**result),ensure_ascii=False,allow_nan=False))
        return 0
    except (CatalogueError,history.HistoryError,ValueError,TypeError,UnicodeError,RecursionError) as error:
        code=error.code if isinstance(error,(CatalogueError,history.HistoryError)) else 'invalid_json'
        print(json.dumps(dict(ok=False,error=code if code in {'invalid_schema','invalid_proposal','invalid_review','invalid_id',
            'invalid_idempotency_key','invalid_limit','invalid_supersedes','stale_proposal','not_found',
            'source_unavailable','unknown_database','unsupported_storage_mode','database_unavailable',
            'corrupt_record','input_too_large','invalid_json','duplicate_field','invalid_arguments',
            'idempotency_conflict','already_reviewed','review_reference_conflict'} else 'invalid_schema')))
        return 1


if __name__=='__main__':sys.exit(main())
