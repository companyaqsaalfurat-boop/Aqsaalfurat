#!/usr/bin/env python3
"""تعديل الكتب على لابتوب حارث (بدون لابتوب المكتب ولا الإنترنت).

    python doc_edit_local.py [--root "H:\\My Drive"] [--port 8765]

يفتح صفحة «عدّل الكتاب» (نفس صفحة سُهيل) على http://127.0.0.1 بالمتصفح. الصفحة تكلّم هذا
الخادم بس، وهو يشغّل office.py (doc_* و pdf_*) مباشرة. يسمع على 127.0.0.1 بس، وكل طلب يحتاج
رمز التشغيل اللي ينطبع بالرابط، وكل مسار لازم يكون جوّا المجلدات المسموحة (--root).
"""
from __future__ import annotations
import argparse
import base64
import json
import os
import secrets
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FACTORY = Path(__file__).resolve().parent
sys.path.insert(0, str(FACTORY))
import office  # noqa: E402

APP = FACTORY.parents[1] / 'cloudflare' / 'suhail-app'
ASSETS = {'/suhail-app/files.css': 'files.css', '/suhail-app/edit.css': 'edit.css',
          '/suhail-app/icon.svg': 'icon.svg', '/suhail-app/src/doc-edit.mjs': 'src/doc-edit.mjs',
          '/suhail-app/src/doc-edit-core.mjs': 'src/doc-edit-core.mjs'}
TYPES = {'.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.mjs': 'text/javascript; charset=utf-8'}
# نفس أوامر صفحة التعديل بس؛ ماكو أمر حر
OFFICE_OPS = {'doc_paras', 'doc_edit', 'doc_revert', 'doc_versions', 'doc_preview',
              'pdf_info', 'pdf_merge', 'pdf_rotate', 'pdf_delete_pages', 'pdf_crop'}
MAX_GET = 15 * 1024 * 1024
MAX_BODY = 1024 * 1024


class Refused(ValueError):
    pass


def default_roots():
    data = os.environ.get('AQSA_FACTORY_DATA', '')
    if data and Path(data).is_dir():
        return [str(Path(data).resolve().parent)]      # «My Drive»: الأرشيف والمصنع
    return []


class Local:
    def __init__(self, roots, token=None):
        self.roots = [Path(r).resolve() for r in roots]
        if not self.roots or not all(r.is_dir() for r in self.roots):
            raise Refused('حدد --root لمجلد موجود (مثل H:\\My Drive)')
        self.token = token or secrets.token_urlsafe(24)

    def allowed(self, p):
        if not isinstance(p, str) or not p.strip():
            raise Refused('مسار فارغ')
        full = Path(p).resolve()
        if not any(full == r or r in full.parents for r in self.roots):
            raise Refused('المسار برا المجلدات المسموحة: ' + p)
        return str(full)

    def run(self, op, args):
        if not isinstance(args, dict):
            raise Refused('INVALID_ARGS')
        if op == 'roots':
            return {'roots': [str(r) for r in self.roots]}
        if op == 'ls':
            p = Path(self.allowed(args.get('path')))
            items = [{'name': c.name, 'dir': c.is_dir(), 'size': 0 if c.is_dir() else c.stat().st_size,
                      'modified': __import__('datetime').datetime.fromtimestamp(c.stat().st_mtime)
                      .strftime('%Y-%m-%d %H:%M')} for c in sorted(p.iterdir())[:500]]
            return {'path': str(p), 'items': items}
        if op == 'get':
            p = Path(self.allowed(args.get('path')))
            if not p.is_file() or p.stat().st_size > MAX_GET:
                raise Refused('الملف مو موجود أو أكبر من 15 ميغا')
            return {'path': str(p), 'name': p.name, 'b64': base64.b64encode(p.read_bytes()).decode()}
        if op == 'office':
            req = dict(args)
            if req.get('op') not in OFFICE_OPS:
                raise Refused('أمر office مو مسموح هنا: ' + str(req.get('op')))
            for k in ('path', 'out', 'out_dir'):
                if req.get(k):
                    req[k] = self.allowed(req[k])
            if req.get('paths'):
                req['paths'] = [self.allowed(p) for p in req['paths']]
            try:
                return dict(office.OPS[req['op']](req), ok=True)
            except Exception as e:  # noqa: BLE001  نفس شكل office.main
                code = getattr(e, 'code', None)
                raise Refused(str(e) if code else '%s: %s' % (type(e).__name__, e)) from e
        raise Refused('أمر مو مسموح: ' + str(op))


def page(token):
    html = (APP / 'edit.html').read_text(encoding='utf-8')
    return html.replace('<head>', f'<head>\n<meta name="aqsa-local" content="{token}">', 1)


def handler(local: Local, port: int):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send(self, code, body, ctype='application/json; charset=utf-8'):
            data = body if isinstance(body, bytes) else body.encode('utf-8')
            self.send_response(code)
            self.send_header('Content-Type', ctype)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; "
                             "frame-src blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(data)

        def host_ok(self):
            return self.headers.get('Host') in (f'127.0.0.1:{port}', f'localhost:{port}')

        def do_GET(self):
            if not self.host_ok():
                return self.send(403, '{"ok":false}')
            path = self.path.split('?', 1)[0]
            if path in ('/', '/edit'):
                if f't={local.token}' not in self.path:
                    return self.send(403, 'افتح الرابط اللي طلع بالشاشة (بيه رمز التشغيل).', 'text/plain; charset=utf-8')
                return self.send(200, page(local.token), 'text/html; charset=utf-8')
            if path in ASSETS:
                f = APP / ASSETS[path]
                return self.send(200, f.read_bytes(), TYPES[f.suffix])
            self.send(404, '{"ok":false}')

        def do_POST(self):
            if not self.host_ok() or self.path != '/local/pc':
                return self.send(403, '{"ok":false}')
            if not secrets.compare_digest(self.headers.get('X-Local-Token', ''), local.token):
                return self.send(403, json.dumps({'ok': False, 'error': 'رمز التشغيل غلط'}, ensure_ascii=False))
            n = int(self.headers.get('Content-Length') or 0)
            if n > MAX_BODY:
                return self.send(413, '{"ok":false}')
            try:
                body = json.loads(self.rfile.read(n) or b'{}')
                data = local.run(body.get('op'), body.get('args') or {})
                self.send(200, json.dumps({'ok': True, 'data': data}, ensure_ascii=False, default=str))
            except (Refused, ValueError, OSError) as e:
                self.send(200, json.dumps({'ok': False, 'error': str(e)}, ensure_ascii=False))
    return H


def serve(roots, port=8765, open_browser=True):
    local = Local(roots)
    server = ThreadingHTTPServer(('127.0.0.1', port), handler(local, port))
    url = f'http://127.0.0.1:{server.server_address[1]}/?t={local.token}'
    print('صفحة تعديل الكتب:', url, flush=True)
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--root', action='append', help='مجلد مسموح (يتكرر). الافتراضي: My Drive من AQSA_FACTORY_DATA')
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--no-browser', action='store_true')
    a = ap.parse_args(argv)
    try:
        serve(a.root or default_roots(), a.port, not a.no_browser)
    except Refused as e:
        print('⛔', e)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
