#!/usr/bin/env python3
"""Suhail R19 pilot — explicit, signed Windows laptop agent.
Review laptop builds an UNAPPROVED R16 Word draft. Printer laptop STAGES the
approved Word file only. It NEVER invokes a print command, shell, or tender submission.
"""
import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import uuid
from urllib import request, error, parse

API = "/api/aqsa/v1/r19/device/"
MAX_DOWNLOAD = 8 * 1024 * 1024
def digest(data):
    return hashlib.sha256(data).hexdigest()

class R19Client:
    def __init__(self, base, device_id, secret):
        parsed = parse.urlsplit(base)
        if parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1")):
            raise ValueError("HTTPS_REQUIRED")
        if parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.username or parsed.password:
            raise ValueError("INVALID_SERVER_ORIGIN")
        if not device_id or not device_id.replace("-", "").replace("_", "").isalnum():
            raise ValueError("INVALID_DEVICE_ID")
        self.base = base.rstrip("/")
        self.device_id = device_id
        self.secret = secret.encode("utf-8")
        if len(self.secret) < 32:
            raise ValueError("SHORT_SECRET")
    def post(self, action, data, extra=None, binary=False):
        if action not in ("claim", "upload", "fetch", "staged", "fail", "review-claim", "review-input", "review-complete", "review-staged"):
            raise ValueError("INVALID_ACTION")
        raw = data if binary else json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        path = API + action
        timestamp = str(int(time.time()))
        nonce = uuid.uuid4().hex
        message = f"POST\n{path}\n{digest(raw)}\n{timestamp}\n{nonce}".encode("utf-8")
        signature = hmac.new(self.secret, message, hashlib.sha256).hexdigest()
        headers = {"X-Aqsa-Device-Id": self.device_id, "X-Aqsa-Timestamp": timestamp,
                   "X-Aqsa-Nonce": nonce, "X-Aqsa-Signature": signature,
                   "Content-Type": "application/octet-stream" if binary else "application/json; charset=utf-8"}
        headers.update(extra or {})
        req = request.Request(self.base + path, raw, headers=headers, method="POST")
        try:
            with request.urlopen(req, timeout=40) as response:
                payload = response.read(MAX_DOWNLOAD + 1)
                if len(payload) > MAX_DOWNLOAD:
                    raise RuntimeError("OVERSIZED_RESPONSE")
                if action in ("fetch", "review-input"):
                    return payload, response.headers.get("x-content-sha256")
                return json.loads(payload)
        except error.HTTPError as e:
            code = e.read(1024).decode("utf-8", "replace")
            raise RuntimeError(f"R19_HTTP_{e.code}: {code[:200]}") from None

def validated_id(value):
    try:
        return str(uuid.UUID(value)) if isinstance(value, str) and len(value) == 36 else None
    except ValueError:
        return None

def save_new(location, data):
    # Never overwrite local documents, even after a network retry/restart.
    location.parent.mkdir(parents=True, exist_ok=True)
    if location.exists():
        if digest(location.read_bytes()) != digest(data):
            raise RuntimeError("EXISTING_FILE_CONFLICT")
        return
    with location.open("xb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())

def run_once(client, role, output):
    job = client.post("claim", {}).get("job")
    if not job:
        return "NO_JOBS"
    ident = validated_id(job.get("job_id"))
    token = validated_id(job.get("lease_token"))
    if not ident or not token:
        raise RuntimeError("INVALID_REMOTE_JOB")
    try:
        if role == "review":
            repo = Path(__file__).resolve().parents[2]
            sys.path.insert(0, str(repo / "scripts"))
            from suhail_letter_draft import create_draft
            with tempfile.TemporaryDirectory(prefix="suhail-r19-", dir=output) as folder:
                draft = Path(folder) / "LETTER_DRAFT_REVIEW_ONLY.docx"
                create_draft({"schema": "suhail_letter_request_v1",
                              "recipient": job["recipient"], "subject": job["subject"],
                              "body": job["body"]}, draft)
                content = draft.read_bytes()
            result = client.post("upload", content,
                                 {"X-R19-Job-Id": ident, "X-R19-Lease-Token": token}, binary=True)
            if result.get("state") != "review_ready" or result.get("artifact_sha256") != digest(content):
                raise RuntimeError("REVIEW_UPLOAD_NOT_CONFIRMED")
            save_new(output / "review" / (ident + ".docx"), content)
            return "REVIEW_READY:" + ident
        content, remote_hash = client.post("fetch", {"job_id": ident, "lease_token": token})
        if not isinstance(remote_hash, str) or digest(content) != remote_hash or remote_hash != job.get("sha256"):
            raise RuntimeError("APPROVED_CONTENT_MISMATCH")
        if content[:4] != b"PK\x03\x04":
            raise RuntimeError("INVALID_DOCX")
        save_new(output / "printer_staging" / (ident + ".docx"), content)
        result = client.post("staged", {"job_id": ident, "lease_token": token, "sha256": remote_hash})
        if result.get("state") != "printer_staged":
            raise RuntimeError("STAGING_NOT_CONFIRMED")
        return "PRINTER_STAGED_NOT_PRINTED:" + ident
    except Exception as exc:
        # Never automatically retry uncertain side effects or pretend an approval exists.
        # Device reporting may itself fail during an outage; the server then shows LEASE_EXPIRED_RECONCILE.
        code = "LOCAL_PROCESSING_FAILED" if role == "review" else "PRINTER_STAGING_FAILED"
        try:
            client.post("fail", {"job_id": ident, "lease_token": token, "code": code})
        except Exception:
            pass
        raise RuntimeError(code) from exc

def main():
    parser = argparse.ArgumentParser(description="R19 pilot; no automatic printing")
    parser.add_argument("--server", required=True)
    parser.add_argument("--device-id", required=True)
    parser.add_argument("--secret-file", required=True)
    parser.add_argument("--role", choices=("review", "printer"), required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--interval", type=int, default=15)
    args = parser.parse_args()
    if args.interval < 5:
        parser.error("--interval must be >=5")
    secret_path = Path(args.secret_file)
    if not secret_path.is_file():
        parser.error("device secret file missing")
    # File is a local one-line secret, never command-line or application output.
    client = R19Client(args.server, args.device_id, secret_path.read_text(encoding="utf-8-sig").strip())
    output = Path(args.out).resolve()
    output.mkdir(parents=True, exist_ok=True)
    while True:
        try:
            status = run_once(client, args.role, output)
            print(status)
        except Exception as exc:
            print("R19_PILOT_ERROR: " + type(exc).__name__, file=sys.stderr)
            if args.once:
                raise SystemExit(1)
        if args.once:
            return
        time.sleep(args.interval)

if __name__ == "__main__":
    main()
