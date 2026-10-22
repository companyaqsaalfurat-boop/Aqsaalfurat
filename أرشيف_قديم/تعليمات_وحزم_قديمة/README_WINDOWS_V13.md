# Suhail v1.3 — Windows portability and legacy queue safety

## Python commands
Use `npm run build` and `npm run check` on Windows, Linux or macOS. They invoke
`scripts/python_tasks.mjs`, which probes Python 3.10+, passes arguments directly
without CMD shell glob expansion, and compiles every `.py` file in the factory.
The local updater can set `SUHAIL_PYTHON_EXE` and `SUHAIL_PYTHON_ARGS` for a
verified Python interpreter, including executables in non-ASCII paths.

## Legacy KV queue
`bot/cloudflare/worker.js` disables the unsafe shared `queue` by default
on endpoints that create or consume old laptop commands; clients receive
`LEGACY_KV_QUEUE_DISABLED`. Existing queued records stay in KV.
`LEGACY_KV_QUEUE_ENABLED=true` is a temporary UNSAFE compatibility override:
it is not a fix and must not be used for important production commands.
Migrate operations to the D1 job executor and test them on the real laptop
before retiring the old queue.

## Git updates
The v1.3 local Dev Agent writes a full diff report and fingerprints before
overwriting files. Review is mandatory, backups are created outside Git, and
the test branch cannot be pushed from the tool after failed checks.
The tool cannot automatically identify newer features or merge conflicts.

## Test coverage caveat
Build and Node/Python checks have been performed on Linux.
Windows PowerShell 5.1 runtime, physical printing, Telegram integration,
Cloudflare deployments and browser tests require real environments.
Do not deploy to production from this zip.
