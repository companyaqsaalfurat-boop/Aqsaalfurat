"""Consistent SQLite backup with hash manifest; never silently overwrites an existing file."""
from pathlib import Path
import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from nexus.app import DB, DATA

dest=DATA / "backups"
dest.mkdir(exist_ok=True)
name="nexus_"+datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")+".sqlite3"
file=dest / name
if file.exists(): raise SystemExit("Backup already exists; no overwrite.")
with sqlite3.connect(DB) as src, sqlite3.connect(file) as dst:
    src.backup(dst)
with sqlite3.connect(file) as check:
    assert check.execute("PRAGMA integrity_check").fetchone()[0]=="ok"
sha=hashlib.sha256(file.read_bytes()).hexdigest()
meta={"file":str(file),"sha256":sha,"created_at":datetime.now(timezone.utc).isoformat(),
      "warning":"Local copy only; encrypt and replicate offsite for production."}
(file.with_suffix(".json")).write_text(json.dumps(meta,ensure_ascii=False,indent=2),encoding="utf-8")
print(json.dumps(meta,ensure_ascii=False,indent=2))
