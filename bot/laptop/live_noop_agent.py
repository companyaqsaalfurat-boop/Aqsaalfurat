"""Opt-in development connectivity probe. Never executes office or shell commands.

This is separate from agent.ps1; it does not install or update a service. Only a
locally configured preview endpoint and constant noop schema are supported.
"""
import argparse
import json
import os
from pathlib import Path
import sqlite3
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

RESULT = {'probe': 'connectivity', 'agent': 'aqsa-noop-v1'}

class ProtocolError(Exception):
    """Untrusted response does not match the harmless protocol."""

class TransportError(Exception):
    def __init__(self, status=0):
        self.status = status
        super().__init__('preview transport unavailable')

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ProtocolError('preview redirects are forbidden')

def _uuid(value):
    try:
        return isinstance(value, str) and str(UUID(value)) == value
    except (ValueError, AttributeError):
        return False

def validate_job(value):
    keys = {'schemaVersion', 'id', 'type', 'payload', 'leaseToken', 'leaseUntil'}
    if (not isinstance(value, dict) or set(value) != keys or
            type(value['schemaVersion']) is not int or value['schemaVersion'] != 1 or
            value['type'] != 'noop' or value['payload'] != {'probe': 'connectivity'} or
            not _uuid(value['id']) or not _uuid(value['leaseToken']) or
            type(value['leaseUntil']) is not int or value['leaseUntil'] <= 0):
        raise ProtocolError('unsupported preview job')
    return value

class HttpTransport:
    def __init__(self, endpoint, token):
        parsed = urlsplit(endpoint)
        loopback = parsed.hostname in ('127.0.0.1', '::1', 'localhost')
        if (not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or
                parsed.path not in ('', '/') or
                not (parsed.scheme == 'https' or parsed.scheme == 'http' and loopback) or
                not isinstance(token, str) or len(token) < 32 or '\r' in token or '\n' in token):
            raise ValueError('HTTPS preview origin and independent device token required')
        self.endpoint, self._token = endpoint.rstrip('/'), token
        self._opener = build_opener(NoRedirect())

    def call(self, path, body):
        if path not in ('/claim', '/ack', '/result'):
            raise ProtocolError('unsupported preview route')
        request = Request(self.endpoint + '/live/jobs' + path,
                          data=json.dumps(body, separators=(',', ':')).encode(), method='POST',
                          headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + self._token})
        try:
            with self._opener.open(request, timeout=10) as response:
                if response.status == 204:
                    return None
                raw = response.read(16385)
                if len(raw) > 16384:
                    raise ProtocolError('preview response too large')
                try:
                    result = json.loads(raw)
                except (ValueError, UnicodeError):
                    raise ProtocolError('invalid preview response') from None
                if not isinstance(result, dict):
                    raise ProtocolError('invalid preview response')
                return result
        except HTTPError as error:
            raise TransportError(error.code) from None
        except (URLError, OSError):
            raise TransportError() from None

class Journal:
    """Durable result outbox. No office files, credentials or arbitrary job data."""
    def __init__(self, path):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, timeout=10)
        self.db.execute('PRAGMA synchronous=FULL')
        self.db.execute('''CREATE TABLE IF NOT EXISTS noop_results (
            id TEXT PRIMARY KEY, lease_token TEXT NOT NULL, state TEXT NOT NULL,
            executions INTEGER NOT NULL CHECK(executions=1))''')
        self.db.commit()

    def prepare(self, job):
        # Only the constant noop result exists: repeat leases reuse it, never code.
        with self.db:
            self.db.execute("INSERT OR IGNORE INTO noop_results VALUES (?,?,'pending',1)",
                            (job['id'], job['leaseToken']))
            self.db.execute("UPDATE noop_results SET lease_token=?,state='pending' WHERE id=?",
                            (job['leaseToken'], job['id']))

    def pending(self):
        return [dict(id=row[0], leaseToken=row[1]) for row in self.db.execute(
            "SELECT id,lease_token FROM noop_results WHERE state='pending' ORDER BY rowid LIMIT 20")]

    def mark(self, entry, state):
        if state not in ('sent', 'stale'):
            raise ValueError('invalid journal state')
        with self.db:
            self.db.execute('UPDATE noop_results SET state=? WHERE id=? AND lease_token=?',
                            (state, entry['id'], entry['leaseToken']))

    def execution_count(self, job_id):
        row = self.db.execute('SELECT executions FROM noop_results WHERE id=?', (job_id,)).fetchone()
        return row[0] if row else 0

    def close(self):
        self.db.close()

def _confirmed(value, job_id=None, state=None):
    if (not isinstance(value, dict) or value.get('ok') is not True or
            job_id is not None and value.get('id') != job_id or
            state is not None and value.get('state') != state):
        raise ProtocolError('preview acknowledgement not confirmed')

def _send_result(transport, journal, entry):
    body = dict(schemaVersion=1, id=entry['id'], leaseToken=entry['leaseToken'], ok=True, result=RESULT.copy())
    try:
        _confirmed(transport.call('/result', body), entry['id'], 'completed')
    except TransportError as error:
        if error.status == 409:
            journal.mark(entry, 'stale')
            return 'stale'
        return 'pending'
    journal.mark(entry, 'sent')
    return 'confirmed'

def run_once(transport, journal):
    for entry in journal.pending():
        state = _send_result(transport, journal, entry)
        if state == 'pending':
            return {'state': state, 'id': entry['id']}
    response = transport.call('/claim', {'schemaVersion': 1})
    if response is None:
        return {'state': 'idle'}
    _confirmed(response)
    job = validate_job(response.get('job'))
    _confirmed(transport.call('/ack', dict(schemaVersion=1, id=job['id'], leaseToken=job['leaseToken'])), job['id'], 'running')
    journal.prepare(job)  # Commit the constant result before reporting it over the network.
    state = _send_result(transport, journal, job)
    return {'state': state, 'id': job['id']}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--journal', required=True, help='explicit local preview journal path')
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    if os.environ.get('AQSA_LIVE_NOOP_AGENT_ENABLED') != '1':
        parser.error('development agent disabled; explicit preview opt-in required')
    try:
        transport = HttpTransport(os.environ.get('AQSA_LIVE_URL', ''), os.environ.get('AQSA_LIVE_DEVICE_TOKEN', ''))
    except ValueError:
        parser.error('preview endpoint or independent token configuration invalid')
    journal = Journal(args.journal)
    try:
        while True:
            try:
                print(json.dumps(run_once(transport, journal)), flush=True)
            except (ProtocolError, TransportError, sqlite3.Error):
                # Never include exception bodies, URLs, credentials or transcripts.
                print('{"state":"error","message":"preview protocol unavailable"}', flush=True)
            if args.once:
                break
            time.sleep(5)
    except KeyboardInterrupt:
        pass
    finally:
        journal.close()

if __name__ == '__main__':
    main()
