#!/usr/bin/env python3
"""برنامج لابتوب حارث (المصنع) لـ AQSA LIVE: سُهيل والبوت وClaude يدزون أوامر، وهذا ينفّذها بنفس الجهاز.

    python factory_agent.py setup [--origin https://aqsa-bot.companyaqsaalfurat.workers.dev] [--device-id harith-laptop]
    python factory_agent.py run          (يشتغل لحاله ويه تسجيل الدخول بعد setup)
    python factory_agent.py once         (دورة وحدة: للفحص)

إذا البرنامج من نسخة المستودع (git) على main، يتحدّث لحاله كل 6 ساعات (git pull --ff-only)
ويعيد تشغيل نفسه إذا تغيّر كود المصنع. نسخة الـ zip ما تتحدث لحالها.

الأوامر ثابتة بس (مثل validation.mjs FACTORY_COMMANDS): الحالة، الملفات جوّا My Drive، أوامر office.py،
دراسة وبناء المناقصات (tender_engine)، الجزء الرابع (tools)، والحساس بعد ✅ صاحب البوت: البناء الرسمي،
تنصيب برنامج من القائمة، وتحديث الكود (git pull). ماكو طباعة ولا أمر حر.
كل طلب موقّع بمفتاح الجهاز (HMAC)، والمفتاح محفوظ بـ DPAPI لحساب ويندوز الحالي.
"""
from __future__ import annotations
import argparse
import base64
import hashlib
import hmac
import json
import os
import platform
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

FACTORY = Path(__file__).resolve().parent
sys.path.insert(0, str(FACTORY))
REPO = FACTORY.parents[2]
VERSION = '1.0'
DEFAULT_ORIGIN = 'https://aqsa-bot.companyaqsaalfurat.workers.dev'
HOME = Path(os.environ.get('APPDATA') or Path.home() / '.config') / 'AqsaFactory'
RESULT_MAX = 60000
OFFICE_OPS = {'xlsx_sheets', 'xlsx_read', 'xlsx_find', 'xlsx_set', 'xlsx_append', 'xlsx_new', 'xlsx_add_sheet',
              'docx_read', 'docx_tables', 'docx_replace', 'docx_new', 'docx_append',
              'pptx_read', 'pptx_replace', 'pptx_new', 'pptx_add',
              'pdf_info', 'pdf_text', 'pdf_merge', 'pdf_split', 'pdf_rotate', 'pdf_delete_pages', 'pdf_crop',
              'doc_paras', 'doc_edit', 'doc_revert', 'doc_versions', 'doc_preview'}
SIDE_EFFECTS = {'put', 'mkdir', 'office', 'tender_build', 'tender_official', 'tender_condense', 'part4', 'install', 'sync_code'}
INSTALLABLE = {'sumatra': 'SumatraPDF.SumatraPDF', 'libreoffice': 'TheDocumentFoundation.LibreOffice',
               'python': 'Python.Python.3.12', 'gdrive': 'Google.GoogleDrive', '7zip': '7zip.7zip',
               'chrome': 'Google.Chrome', 'acrobat': 'Adobe.Acrobat.Reader.64-bit', 'git': 'Git.Git',
               'notepadpp': 'Notepad++.Notepad++', 'vscode': 'Microsoft.VisualStudioCode', 'office': 'Microsoft.Office',
               'claude': 'Anthropic.Claude', 'anydesk': 'AnyDeskSoftwareGmbH.AnyDesk', 'winrar': 'RARLab.WinRAR'}


class Refused(ValueError):
    pass


# ------------------------------------------------------------------ الإعداد والمفتاح
def _protect(data: bytes) -> bytes:
    try:
        import win32crypt  # pywin32 (ويندوز)
        return b'DPAPI' + win32crypt.CryptProtectData(data, 'AqsaFactory', None, None, None, 0)
    except ImportError:
        return b'PLAIN' + data


def _unprotect(blob: bytes) -> bytes:
    if blob.startswith(b'DPAPI'):
        import win32crypt
        return win32crypt.CryptUnprotectData(blob[5:], None, None, None, 0)[1]
    if blob.startswith(b'PLAIN'):
        return blob[5:]
    raise Refused('ملف المفتاح خربان؛ أعد setup')


def load_config(home=HOME):
    cfg = json.loads((home / 'device.json').read_text(encoding='utf-8'))
    secret = _unprotect((home / 'device.key').read_bytes()).decode()
    return cfg, secret


def setup(origin, device_id, roots, home=HOME, register_task=True):
    home.mkdir(parents=True, exist_ok=True)
    secret = secrets.token_urlsafe(36)
    key = home / 'device.key'
    key.write_bytes(_protect(secret.encode()))
    try:
        os.chmod(key, 0o600)
    except OSError:
        pass
    cfg = {'origin': origin.rstrip('/'), 'device_id': device_id, 'roots': roots, 'version': VERSION}
    (home / 'device.json').write_text(json.dumps(cfg, ensure_ascii=False, indent=1), encoding='utf-8')
    (home / 'receipts').mkdir(exist_ok=True)
    if register_task and platform.system() == 'Windows':
        py = Path(sys.executable)
        pyw = py.with_name('pythonw.exe') if py.with_name('pythonw.exe').exists() else py
        subprocess.run(['schtasks', '/Create', '/F', '/SC', 'ONLOGON', '/RL', 'LIMITED', '/TN', 'AqsaFactory',
                        '/TR', f'"{pyw}" "{Path(__file__).resolve()}" run'], check=False, capture_output=True)
    return secret


# ------------------------------------------------------------------ الطلبات الموقّعة
class Client:
    def __init__(self, origin, device_id, secret, opener=None):
        self.origin, self.device_id, self.secret = origin.rstrip('/'), device_id, secret
        self.opener = opener or urllib.request.urlopen

    def send(self, path, body: bytes, ctype='application/json', timeout=60):
        ts, nonce = str(int(time.time())), uuid.uuid4().hex
        msg = f'POST\n{path}\n{hashlib.sha256(body).hexdigest()}\n{ts}\n{nonce}'
        sig = hmac.new(self.secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
        req = urllib.request.Request(self.origin + path, data=body, method='POST', headers={
            'Content-Type': ctype, 'X-Aqsa-Device-Id': self.device_id, 'X-Aqsa-Timestamp': ts,
            'X-Aqsa-Nonce': nonce, 'X-Aqsa-Signature': sig, 'User-Agent': 'AqsaFactory/' + VERSION})
        try:
            with self.opener(req, timeout=timeout) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def call(self, action, data=None):
        status, raw = self.send('/api/aqsa/v1/agent/' + action, json.dumps(data or {}, ensure_ascii=False).encode())
        try:
            return status, json.loads(raw or b'{}')
        except ValueError:
            return status, {}

    def blob(self, lease):
        status, raw = self.send('/api/aqsa/v1/agent/blob', json.dumps(lease).encode(), timeout=600)
        if status != 200:
            raise Refused(f'الملف ما نزل من الوسيط ({status})')
        return raw

    def upload(self, job_id, data: bytes):
        status, _ = self.send('/api/aqsa/v1/agent/upload/' + job_id, data, 'application/octet-stream', timeout=600)
        if status != 200:
            raise Refused(f'الملف ما صعد للوسيط ({status})')


# ------------------------------------------------------------------ الأوامر
class Factory:
    def __init__(self, roots, data_dir=None):
        from doc_edit_local import Local
        self.local = Local(roots)
        self.data_dir = data_dir or os.environ.get('AQSA_FACTORY_DATA', '')

    def path(self, p):
        return self.local.allowed(p)

    def status(self, a):
        return {'computer': socket.gethostname()[:120], 'agent': VERSION, 'python': platform.python_version(),
                'roots': [str(r) for r in self.local.roots], 'factory_data': bool(self.data_dir and Path(self.data_dir).is_dir()),
                'word': bool(shutil.which('winword')) or Path(r'C:\Program Files\Microsoft Office').exists(),
                'libreoffice': bool(shutil.which('soffice')), 'git': bool(shutil.which('git'))}

    def check_package(self, folder):
        """المدقق (بطاقة G) بعد كل بناء: غلط = send_blocked والإرسال للمدير يوكف."""
        from engine import checker
        r = checker.check(folder, data=self.data_dir or None)
        return {'check': {'ok': r['ok'], 'mode': r['mode'], 'checked_files': r['checked_files'],
                          'errors': r['errors'][:40], 'warnings': r['warnings'][:20]},
                'check_summary': checker.summary_ar(r), 'send_blocked': not r['ok']}

    def run(self, op, a, blob=None):
        if op == 'status':
            return self.status(a)
        if op in ('roots', 'ls', 'get'):
            return self.local.run(op, a)
        if op == 'mkdir':
            p = Path(self.path(a['path']))
            p.mkdir(parents=True, exist_ok=True)
            return {'path': str(p)}
        if op == 'put':
            p = Path(self.path(a['path']))
            if p.exists():
                raise Refused('الملف موجود؛ ما نكتب فوك ملف (اختار اسم ثاني)')
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(blob())
            return {'path': str(p), 'size': p.stat().st_size}
        if op == 'office':
            req = dict(a)
            if req.get('op') not in OFFICE_OPS:
                raise Refused('أمر office مو مسموح: ' + str(req.get('op')))
            for k in ('path', 'out', 'out_dir'):
                if req.get(k):
                    req[k] = self.path(req[k])
            if req.get('paths'):
                req['paths'] = [self.path(p) for p in req['paths']]
            import office
            return dict(office.OPS[req['op']](req), ok=True)
        if op in ('tender_study', 'tender_condense', 'part4'):
            with tempfile.TemporaryDirectory() as tmp:
                if a.get('file'):
                    ext = Path(a.get('name') or 'source.pdf').suffix.lower() if op == 'tender_condense' else (
                        '.pdf' if op == 'tender_study' else Path(a.get('name') or 'x.xlsx').suffix or '.xlsx')
                    src = Path(tmp) / ('source' + ext)
                    src.write_bytes(blob())
                    if a.get('size') is not None and src.stat().st_size != int(a['size']):
                        raise Refused('حجم الملف النازل ما يطابق')
                else:
                    src = Path(self.path(a['path']))
                if op == 'tender_study':
                    import tender_engine
                    return tender_engine.study(src)
                if op == 'tender_condense':
                    import condense
                    if a.get('out'):
                        out = Path(self.path(a['out']))
                    else:
                        if not self.data_dir:
                            raise Refused('حدد AQSA_FACTORY_DATA أو مسار out')
                        folder = Path(self.path(str(Path(self.data_dir) / 'ملخصات المناقصات')))
                        folder.mkdir(parents=True, exist_ok=True)
                        out = Path(self.path(str(folder / ('condense-' + uuid.uuid4().hex + '.md'))))
                    fields = Path(self.path(str(out.with_suffix('.json'))))
                    if out.suffix.lower() != '.md' or out.exists() or fields.exists() or not out.parent.is_dir():
                        raise Refused('مسار الملخص لازم ينتهي بـ .md ويكون جديد بمجلد مسموح')
                    kind = str(a.get('kind') or 'general')
                    ocr = str(a.get('ocr') or 'none')
                    ocr_dir = self.path(a['ocr_dir']) if a.get('ocr_dir') else None
                    summary, report = condense.condense(src, kind=kind, ocr=ocr, ocr_dir=ocr_dir)
                    # Only new outputs: no user document is overwritten.
                    try:
                        with out.open('x', encoding='utf-8') as f:
                            f.write(summary)
                        with fields.open('x', encoding='utf-8') as f:
                            json.dump(report, f, ensure_ascii=False, indent=2)
                    except OSError:
                        raise Refused('تعذر حفظ الملخص؛ راجع وجود الملفات وصلاحيات المجلد')
                    payload = {key: report[key] for key in ('schema_version', 'source', 'complete',
                              'pages', 'missing_ocr_pages', 'fields', 'stats', 'text')}
                    small = len(json.dumps(payload, ensure_ascii=False)) <= 35000
                    return {'summary': str(out), 'fields_file': str(fields),
                            'complete': report['complete'], 'missing_ocr_pages': report['missing_ocr_pages'],
                            'stats': report['stats'], 'source': report['source'],
                            'summary_preview': summary[:8000], 'preview_truncated': len(summary) > 8000,
                            'condensed': payload if small else None,
                            # Evidence memory (optional): page index + rule facts with verbatim quotes, for the server
                            # to index by source sha256. Absent from older reports; the server ignores it when off.
                            'evidence': report.get('evidence'),
                            'warning': 'المراجعة على أصل الوثيقة لازمة قبل قرار المدير'}
                import tools
                if not self.data_dir:
                    raise Refused('AQSA_FACTORY_DATA مو مضبوط بهذا اللابتوب')
                return tools.run(str(src), self.data_dir)
        if op in ('tender_build', 'tender_official'):
            import tender_engine
            official = op == 'tender_official'
            out = self.path(a['out'])
            result = tender_engine.build(self.path(a['source']), a['config'], self.path(a['templates']), out,
                                         official=official, decision=a.get('decision'), data=self.data_dir,
                                         pdf=bool(a.get('pdf')), archive=official and bool(a.get('archive')))
            return dict(result, **self.check_package(out))
        if op == 'tender_check':
            return self.check_package(self.path(a['path']))
        if op == 'install':
            name = str(a.get('name', '')).lower()
            if name not in INSTALLABLE:
                raise Refused('مو بالقائمة المسموحة. المسموح: ' + ', '.join(sorted(INSTALLABLE)))
            if not shutil.which('winget'):
                raise Refused('winget مو موجود بهذا اللابتوب')
            r = subprocess.run(['winget', 'install', '-e', '--id', INSTALLABLE[name], '--silent',
                                '--accept-package-agreements', '--accept-source-agreements'],
                               capture_output=True, text=True, timeout=1800)
            return {'name': name, 'exit': r.returncode, 'output': (r.stdout + r.stderr)[-3000:]}
        if op == 'sync_code':
            r = subprocess.run(['git', '-C', str(REPO), 'pull', '--ff-only'], capture_output=True, text=True, timeout=600)
            if r.returncode:
                raise Refused('git pull فشل: ' + (r.stderr or r.stdout)[-500:])
            return {'output': r.stdout[-2000:]}
        raise Refused('أمر مو معروف بهذا البرنامج: ' + str(op))


# ------------------------------------------------------------------ الدورة
class Agent:
    def __init__(self, client: Client, factory: Factory, receipts: Path):
        self.client, self.factory, self.receipts = client, factory, receipts
        receipts.mkdir(parents=True, exist_ok=True)

    def _save(self, r):
        p = self.receipts / (r['job_id'] + '.json')
        tmp = p.with_suffix('.tmp')
        tmp.write_text(json.dumps(r, ensure_ascii=False), encoding='utf-8')
        os.replace(tmp, p)

    def _report(self, r):
        status, _ = self.client.call('result', {'job_id': r['job_id'], 'lease_token': r['lease_token'],
                                                 'state': r['outcome'], 'result': r['result']})
        if status in (200, 400, 409):
            (self.receipts / (r['job_id'] + '.json')).unlink(missing_ok=True)
            return True
        return False

    def resume(self):
        """بعد انقطاع: ما نعيد أي أمر إله أثر. اللي انقطع وقت التنفيذ يتبلّغ «غير مؤكد» حتى حارث يراجع."""
        for f in sorted(self.receipts.glob('*.json')):
            r = json.loads(f.read_text(encoding='utf-8'))
            if r['state'] == 'executing':
                r.update(outcome='uncertain' if r.get('side_effect') else 'failed',
                         result={'code': 'INTERRUPTED_DURING_EXECUTION'}, state='executed')
                self._save(r)
            elif r['state'] == 'acking':
                r.update(outcome='failed', result={'code': 'NOT_STARTED'}, state='executed')
                self._save(r)
            if r['state'] == 'executed':
                self._report(r)

    def tick(self):
        self.resume()
        status, body = self.client.call('claim')
        if status != 200:
            raise Refused(f'claim {status}')
        job = body.get('job')
        if not job:
            return 'idle'
        params = job.get('params') or {}
        op, a = params.get('op'), params.get('args') or {}
        r = {'job_id': job['job_id'], 'lease_token': job['lease_token'], 'state': 'acking',
             'side_effect': op in SIDE_EFFECTS, 'outcome': None, 'result': None}
        valid = job.get('type') == 'laptop_command' and params.get('target') == 'factory' and isinstance(a, dict)
        self._save(r)
        status, _ = self.client.call('ack', {'job_id': r['job_id'], 'lease_token': r['lease_token']})
        if status != 200:
            return 'ack_failed'
        if not valid:
            r.update(outcome='failed', result={'code': 'INVALID_PARAMS'}, state='executed')
            self._save(r)
            self._report(r)
            return 'refused'
        r['state'] = 'executing'
        self._save(r)
        lease = {'job_id': r['job_id'], 'lease_token': r['lease_token']}
        try:
            data = self.factory.run(op, a, blob=lambda: self.client.blob(lease))
            if not isinstance(data, dict):
                data = {'value': data}
            out = {'op': op, 'data': data}
            if isinstance(data.get('b64'), str):
                raw = base64.b64decode(data['b64'])
                self.client.upload(r['job_id'], raw)
                name = str(data.get('name') or 'file')[:160]
                out = {'op': op, 'data': {'name': name, 'path': str(data.get('path', '')), 'size': len(raw)},
                       'blob': {'name': name, 'size': len(raw)}}
            else:
                text = json.dumps(data, ensure_ascii=False, default=str)
                if len(text) > RESULT_MAX:
                    raw = text.encode()
                    self.client.upload(r['job_id'], raw)
                    out = {'op': op, 'data': {'truncated': True}, 'blob': {'name': 'result.json', 'size': len(raw)}}
                else:
                    out['data'] = json.loads(text)
            r.update(outcome='completed', result=out)
        except Exception as e:  # noqa: BLE001  أي فشل يرجع رسالة، ما يوكّف البرنامج
            r.update(outcome='failed', result={'code': 'EXECUTION_FAILED', 'message': str(e).replace('\n', ' ')[:500]})
        r['state'] = 'executed'
        self._save(r)
        self._report(r)
        return r['outcome']


UPDATE_EVERY = 6 * 3600


def auto_update(repo=REPO, run=subprocess.run):
    """تحديث تلقائي من GitHub (fast-forward بس). يرجّع True إذا تغيّر كود المصنع فلازم نعيد تشغيل البرنامج.

    يشتغل بس إذا البرنامج من نسخة المستودع (git)، وعلى فرع main، وماكو تعديلات محلية بالكود."""
    if not (repo / '.git').exists() or not shutil.which('git'):
        return False
    git = lambda *a: run(['git', '-C', str(repo), *a], capture_output=True, text=True, timeout=600)
    if git('rev-parse', '--abbrev-ref', 'HEAD').stdout.strip() != 'main':
        return False
    if git('status', '--porcelain', '--', 'bot/laptop/factory').stdout.strip():
        return False      # أحد عدّل الكود بإيده: ما نكتب فوقه
    before = git('rev-parse', 'HEAD').stdout.strip()
    if git('pull', '--ff-only', '--quiet').returncode:
        return False
    after = git('rev-parse', 'HEAD').stdout.strip()
    if before == after:
        return False
    changed = git('diff', '--name-only', before, after, '--', 'bot/laptop/factory').stdout.strip()
    return bool(changed)


def build_agent(home=HOME):
    cfg, secret = load_config(home)
    factory = Factory(cfg['roots'])
    return Agent(Client(cfg['origin'], cfg['device_id'], secret), factory, home / 'receipts')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('setup')
    s.add_argument('--origin', default=DEFAULT_ORIGIN)
    s.add_argument('--device-id', default='harith-laptop')
    s.add_argument('--root', action='append')
    sub.add_parser('run')
    sub.add_parser('once')
    a = ap.parse_args(argv)
    if a.cmd == 'setup':
        from doc_edit_local import default_roots
        roots = a.root or default_roots()
        if not roots:
            print('⛔ حدد --root (مثل "H:\\My Drive") أو اضبط AQSA_FACTORY_DATA أول')
            return 2
        secret = setup(a.origin, a.device_id, roots)
        print('✅ انضبط لابتوب المصنع:', a.device_id)
        print('حط هذا المفتاح بإعدادات الوسيط aqsa-bot كـ Secret اسمه AQSA_FACTORY_DEVICE_SECRET')
        print('(وضيف متغير AQSA_FACTORY_DEVICE_ID =', a.device_id + '). لا تلصقه بأي محادثة:')
        print(secret)
        return 0
    agent = build_agent()
    if a.cmd == 'once':
        print(agent.tick())
        return 0
    delay, next_update = 8, time.time() + 60
    while True:
        if time.time() >= next_update:
            next_update = time.time() + UPDATE_EVERY
            try:
                if auto_update():
                    # الكود الجديد ينقرا من جديد: نفس الأمر ونفس البيئة
                    os.execv(sys.executable, [sys.executable, str(Path(__file__).resolve()), 'run'])
            except Exception:  # noqa: BLE001  تحديث فاشل ما يوكّف البرنامج
                pass
        try:
            state = agent.tick()
            delay = 2 if state not in ('idle', 'ack_failed') else 8
        except Exception:  # noqa: BLE001  الشبكة تنقطع: نرجع نحاول
            delay = min(delay * 2, 120)
        time.sleep(delay)


if __name__ == '__main__':
    sys.exit(main())
