#!/usr/bin/env python3
"""F2: prepare a read-only, review-only JSON register from *local* tender archives.

No D1, Drive, network, or production write. Outcome values (won/lost/submitted)
are NEVER inferred from a build manifest. The owner must verify all records.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import re
import os
from pathlib import Path

MAX_MANIFESTS = 3000
MAX_MANIFEST_SIZE = 512 * 1024


class ImportRefused(ValueError):
    pass


def _digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _within(root, rel):
    p = (root / rel).resolve()
    if not p.is_relative_to(root.resolve()) or not p.is_file() or p.is_symlink():
        raise ImportRefused("SOURCE_NOT_IN_ARCHIVE")
    return p


def _date(value):
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise ImportRefused("INVALID_DATE")
    try:
        if re.fullmatch(r"\d{1,2}/\d{1,2}/20\d{2}", value):
            return dt.datetime.strptime(value, "%d/%m/%Y").date().isoformat()
        return dt.date.fromisoformat(value).isoformat()
    except ValueError as exc:
        raise ImportRefused("INVALID_DATE") from exc


def _money(value):
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not re.fullmatch(r"[0-9]{1,12}", str(value)):
        raise ImportRefused("INVALID_AMOUNT")
    return int(value)


def _clean_str(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ImportRefused("MISSING_OR_INVALID_FIELD")
    return value.strip()


def stage(root, *, expiry_csv=None):
    root = Path(root).resolve()
    if not root.is_dir():
        raise ImportRefused("ARCHIVE_NOT_FOUND")
    paths = sorted(root.rglob("manifest.json"))
    if len(paths) > MAX_MANIFESTS:
        raise ImportRefused("TOO_MANY_MANIFESTS")
    tenders, expiries, issues = [], [], []
    seen = set()
    for path in paths:
        if path.is_symlink() or path.stat().st_size > MAX_MANIFEST_SIZE:
            issues.append({"path": str(path.relative_to(root)), "reason": "MANIFEST_UNREADABLE"})
            continue
        rel = str(path.relative_to(root))
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
            if doc.get("mode") != "official":
                continue
            reservation = doc.get("reservation")
            if (not isinstance(reservation, dict) or
                reservation.get("source") not in ("file", "counter") or
                not isinstance(reservation.get("numbers"), list) or
                not reservation["numbers"] or
                not all(type(n) is int and n > 0 for n in reservation["numbers"]) or
                not isinstance(doc.get("manager_decision"), str) or
                len(doc["manager_decision"].strip()) < 3):
                issues.append({"path": rel, "reason": "OFFICIAL_EVIDENCE_MISSING"})
                continue
            tender = doc.get("tender") or {}
            entity = _clean_str(tender.get("entity"), 300)
            number = _clean_str(tender.get("number"), 120)
            title = _clean_str(tender.get("title"), 400)
            key = hashlib.sha256((entity+"\0"+number).encode()).hexdigest()[:24]
            if key in seen:
                issues.append({"path": rel, "reason": "DUPLICATE_TENDER_REVIEW"})
                continue
            seen.add(key)
            amount = _money(doc.get("total"))
            closing = _date(tender.get("closing"))
            # A built official package is not proof that the tender was submitted.
            tenders.append({
                "tender_id": "archive-"+key, "entity": entity, "tender_number": number,
                "title": title, "stage": "built", "offer_iqd": amount, "closing_date": closing,
                "source": {"path": rel, "manifest_sha256": _digest(path),
                           "original_pdf_sha256_claimed": (doc.get("source") or {}).get("sha256")},
                "requires_owner_review": True,
            })
        except (OSError, ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
            issues.append({"path": rel, "reason": "INVALID_MANIFEST", "detail": type(exc).__name__})
    if expiry_csv:
        source = _within(root, Path(expiry_csv))
        if source.stat().st_size > 4 * 1024 * 1024:
            raise ImportRefused("EXPIRY_CSV_TOO_LARGE")
        with source.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            needed = {"ref", "kind", "amount_iqd", "expiry_date", "source_path"}
            if not needed.issubset(set(reader.fieldnames or [])):
                raise ImportRefused("EXPIRY_COLUMNS_MISSING")
            seen_refs = set()
            for index, row in enumerate(reader, 2):
                if index > 10002:
                    raise ImportRefused("TOO_MANY_EXPIRIES")
                try:
                    ref = _clean_str(row["ref"], 120)
                    kind = row["kind"]
                    if kind not in ("guarantee", "document") or ref in seen_refs:
                        raise ImportRefused("INVALID_OR_DUPLICATE_EXPIRY")
                    linked = _within(root, Path(_clean_str(row["source_path"], 300)))
                    seen_refs.add(ref)
                    expiries.append({
                        "ref": ref, "kind": kind, "amount_iqd": _money(row["amount_iqd"]),
                        "expiry_date": _date(row["expiry_date"]),
                        "source": {"path": str(linked.relative_to(root)), "sha256": _digest(linked)},
                        "requires_owner_review": True
                    })
                except (ImportRefused, ValueError) as exc:
                    issues.append({"path": str(source.relative_to(root)), "row": index,
                                   "reason": str(exc)})
    return {"schema_version": 1, "status": "REVIEW_ONLY_NOT_IMPORTED",
            "tenders": tenders, "expiries": expiries, "issues": issues,
            "instructions": "Owner must verify records against originals and approve D1 migration separately."}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--archive-root", required=True)
    ap.add_argument("--expiry-csv", help="CSV path relative to archive root with source_path evidence")
    ap.add_argument("--out", required=True)
    args = ap.parse_args(argv)
    result = stage(args.archive_root, expiry_csv=args.expiry_csv)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise SystemExit("OUTPUT_EXISTS_REFUSE_OVERWRITE") from None
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        file.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"status": result["status"], "tenders": len(result["tenders"]),
                      "expiries": len(result["expiries"]), "issues": len(result["issues"])},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
