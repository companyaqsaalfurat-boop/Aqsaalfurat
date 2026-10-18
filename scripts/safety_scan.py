#!/usr/bin/env python3
"""High-confidence accidental credential detector. Not a replacement for GitHub secret scanning."""
import re
import sys
from pathlib import Path
from zipfile import is_zipfile

ROOT = Path(__file__).resolve().parents[1]
SUFFIXES = {'.js', '.mjs', '.html', '.py', '.ps1', '.gs', '.json', '.jsonc', '.md', '.yml', '.yaml', '.sh', '.txt'}
PATTERNS = {
    'private-key-block': re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
    'github-token': re.compile(r'\bgh[pousr]_[a-zA-Z0-9]{30,}\b'),
    'openai-key': re.compile(r'\bsk-(?:proj-)?[a-zA-Z0-9_-]{24,}\b'),
    'cloudflare-token': re.compile(r'\b(?:cfpat|cfapi)_[a-zA-Z0-9_-]{25,}\b'),
    'aws-access-key': re.compile(r'\bAKIA[0-9A-Z]{16}\b'),
    'slack-bot-token': re.compile(r'\bxoxb-\d{10,}-[a-zA-Z0-9-]{20,}\b'),
    'url-credentials': re.compile(r'https?://[^/\s:@]+:[^@/\s]+@', re.I),
}
failures = []
for p in ROOT.rglob('*'):
    if not p.is_file() or p.suffix.lower() not in SUFFIXES or any(part in ('.git', 'node_modules') for part in p.parts):
        continue
    try:
        t = p.read_text('utf-8')
    except UnicodeError:
        continue
    for name, rx in PATTERNS.items():
        if rx.search(t):
            failures.append((str(p.relative_to(ROOT)), name))
for p, name in failures:
    print('POTENTIAL SECRET:', p, name)
if failures:
    sys.exit(1)
print('High-confidence source secret scan passed (not a security guarantee).')
