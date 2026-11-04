#!/usr/bin/env python3
"""يولّد single/Code.gs من ملفات apps-script/ بالترتيب الصحيح."""
import os

ORDER = "Config Telegram Storage Bot Search Tenders Admin Office Api Setup Poll Worker".split()
HERE = os.path.dirname(os.path.abspath(__file__))
HEAD = ("// بوت أقصى الفرات — كل الكود بملف واحد. انسخه كامل لملف Code.gs بـ Apps Script.\n"
        "// مولّد من مجلد apps-script/ (لا تعدّل هنا، عدّل الملفات الأصلية وأعد التوليد).\n\n")

parts = []
for name in ORDER:
    with open(os.path.join(HERE, "apps-script", name + ".gs"), encoding="utf-8") as fh:
        parts.append("// ===== %s.gs =====\n%s" % (name, fh.read().rstrip("\n") + "\n"))
# بطاقة D: باب الدرايف ينحط ويه البوت القديم بنفس المشروع (الرجوع يبقى يشتغل)
with open(os.path.join(HERE, "apps-script-drive", "Gate.gs"), encoding="utf-8") as fh:
    gate = fh.read().rstrip("\n") + "\n"
parts.append("// ===== Gate.gs (apps-script-drive) =====\n" + gate)
with open(os.path.join(HERE, "single", "Code.gs"), "w", encoding="utf-8") as fh:
    fh.write(HEAD + "\n".join(parts))
print("single/Code.gs جاهز")

# الباب لحاله (لمّا يتقاعد البوت القديم): Gate.gs + GateMain.gs
with open(os.path.join(HERE, "apps-script-drive", "GateMain.gs"), encoding="utf-8") as fh:
    main = fh.read().rstrip("\n") + "\n"
with open(os.path.join(HERE, "single", "DriveGate.gs"), "w", encoding="utf-8") as fh:
    fh.write("// باب الدرايف لأقصى الفرات — ملف واحد لمشروع Apps Script لحاله. مولّد من apps-script-drive/ (لا تعدّل هنا).\n\n"
             "// ===== Gate.gs =====\n" + gate + "\n// ===== GateMain.gs =====\n" + main)
print("single/DriveGate.gs جاهز")
