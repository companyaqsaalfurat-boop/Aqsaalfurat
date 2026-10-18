"""Start with: python run.py (localhost only)."""
import os
import uvicorn

if __name__=="__main__":
    host=os.environ.get("AQSA_BIND_HOST","127.0.0.1")
    if host not in ("127.0.0.1","localhost","::1") and os.environ.get("AQSA_ALLOW_REMOTE")!="I_UNDERSTAND_TLS_REQUIRED":
        raise SystemExit("Remote binding disabled. Use a hardened HTTPS reverse proxy and explicitly opt in.")
    print("AQSA NEXUS local prototype: http://127.0.0.1:8787")
    print("On first startup read data/first_run_password.txt for a randomly generated password.")
    uvicorn.run("nexus.app:app",host=host,port=int(os.environ.get("AQSA_PORT","8787")),reload=False)
