"""Create local AQSA user: python manage_users.py <username> <role>."""
from getpass import getpass
import sys
from nexus.app import db, hash_password, ROLES, audit

if __name__=="__main__":
    if len(sys.argv)!=3 or sys.argv[2] not in ROLES:
        raise SystemExit("Usage: python manage_users.py <username> <director|engineer|accountant|employee>")
    username,role=sys.argv[1:]
    if not username.isascii() or not username.replace("_","").isalnum():
        raise SystemExit("Username must contain ASCII letters/numbers/underscores")
    full_name=input("الاسم الكامل: ").strip()
    if len(full_name)<2:raise SystemExit("الاسم قصير")
    password=getpass("كلمة المرور الجديدة (12 حرف على الأقل): ")
    if len(password)<12:raise SystemExit("كلمة المرور قصيرة")
    with db() as con:
        con.execute("INSERT INTO users(username,full_name,role,password_hash) VALUES(?,?,?,?)",
                    (username,full_name,role,hash_password(password)))
        audit(con,"local-admin-cli","user_created","user",con.execute("SELECT id FROM users WHERE username=?",(username,)).fetchone()["id"],role)
    print("تم إنشاء المستخدم محلياً:",username,"الدور:",role)
