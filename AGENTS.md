# AQSA NEXUS — Codex upload instructions

This bundle is complete and source-based. Your job is **upload only**, not redesign, regenerate, deploy, or execute scripts.

Repository: `learned16/Aqsaalfurat`
Target branch: `feature/nexus-command-v2` (or another non-production branch).
1. Extract this archive outside the repository. Copy its contents into the existing Git checkout preserving paths (merge, do not delete unrelated files).
2. Verify no untracked secret files are added (`.env`, `.dev.vars`, `config.json`, API keys, credentials).
3. Commit and push the changed/additional files to the feature branch. Open a pull request into `main` for human review.
4. Do NOT merge, force push, run `wrangler deploy`, modify Cloudflare DNS, or touch the laptop.
5. Do NOT change `wrangler.jsonc` worker name or KV binding: live Cloudflare identity has not been verified.
6. Provide the branch/PR link and list of uploaded files; the owner handles approval.

Full Arabic instructions: `CODEX_UPLOAD_ONLY_AR.md`.
