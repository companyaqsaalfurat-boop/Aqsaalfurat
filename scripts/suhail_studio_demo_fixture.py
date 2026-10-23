#!/usr/bin/env python3
"""Create exclusively SYNTHETIC local studio source, template and input files."""
import json
from pathlib import Path
import sys
from openpyxl import Workbook
from docx import Document

ROOT=Path(__file__).resolve().parents[1]
def build(target:Path)->None:
    target=target.resolve()
    if target.exists():
        raise SystemExit("Refusing to overwrite an existing demo folder.")
    target.mkdir(parents=True,mode=0o700)
    data=json.loads((ROOT/"examples/suhail_tender_compiler_DEMO_ONLY.json").read_text(encoding="utf-8"))
    data["source_files"]=[{"ref":"DOC-01","path":"DEMO_SOURCE.xlsx"}]
    (target/"INPUT.json").write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    wb=Workbook()
    ws=wb.active;ws.title="DEMO BOQ"
    ws.append(["رقم البند","المادة","الكمية","الوحدة"])
    for row in data["tender"]["boq"]:
        ws.append([row["id"],row["spec"],float(row["quantity"]),row["unit"]])
    wb.save(target/"DEMO_SOURCE.xlsx")
    d=Document()
    t=d.add_table(rows=4,cols=9)
    headers=["رقم الفقرة","رقم الفقرة","وصف الفقرة","الوحدة","الكمية",
             "السعر رقما","السعر كتابة","مبلغ الفقرة رقما","مبلغ الفقرة كتابة"]
    for i,h in enumerate(headers):t.cell(0,i).text=h
    t.cell(3,0).text="المجموع"
    d.save(target/"DEMO_TEMPLATE.docx")
    (target/"DEMO_ONLY.txt").write_text(
        "DEMO ONLY / بيانات صناعية — ليست مناقصة أو قالب شركة حقيقي.\n",encoding="utf-8")
    print("DEMO ONLY test files created:",target)
if __name__=="__main__":
    if len(sys.argv)!=2:
        raise SystemExit("Usage: python scripts/suhail_studio_demo_fixture.py NEW_DIRECTORY")
    build(Path(sys.argv[1]))
