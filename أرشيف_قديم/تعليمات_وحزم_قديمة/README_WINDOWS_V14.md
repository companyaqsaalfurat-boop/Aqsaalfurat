# Suhail Dev Agent v1.4 — Windows test release (English)

## Purpose
This package updates the LOCAL clone of the Aqsa Al Furat/Suhail project.
It does not connect ChatGPT to your computer, deploy production, or migrate old KV tasks.

## Review fixes in v1.4
1. Cloudflare /office/upload, /office/part, and /office/commit now return HTTP 503
   BEFORE they write file content/chunks/metadata when the unsafe legacy KV queue is disabled.
2. Approving an old Telegram device command while that queue is disabled leaves
   its pending approval and queue unchanged; the callback explicitly says NOT executed.
   Rejections continue to work. No automatic migration is attempted.
3. The Windows agent records a SHA-256 snapshot of the project AFTER successful
   tests, build, and checks. Git push and isolated preview refuse a changed tree.
4. Review reports stored on disk now contain ONLY filenames, file sizes, and SHA-256
   values. Sensitive source-code diffs can be displayed transiently in the console
   with SHOW, but are not written to the report. Windows file permissions for backup
   and review folders are restricted to the current account and SYSTEM. The tool
   automatically removes review reports older than 7 days.
5. Menu 8 allows deletion of previous reports (v1.3 reports may contain
   plaintext diffs). This does NOT remove backups. File deletion cannot guarantee
   irreversible erasure on all storage hardware.

## Important limitations
- The old KV queue remains disabled by default. THIS IS NOT A D1 MIGRATION.
- Windows PowerShell 5.1 runtime was NOT available in the build environment.
  The included VERIFY_AGENT.ps1 parses the script on the user's Windows PC;
  a successful parse does not prove that file permissions or UI work.
- The disabled-KV checks are tested with local KV stubs, not Cloudflare production.
- No GitHub or Cloudflare deployment has been performed.
- Automated browser and PowerShell integration tests are still skipped.
- Legacy queue approval records may expire under existing KV TTLs; disabled approval
  callbacks do not extend their TTL. Manual remediation may be needed.
- Existing orphaned KV chunks from earlier runs are not automatically cleaned up.

## Use safely
1. Back up your Git repository; use a local clone OUTSIDE OneDrive.
2. Check you are on a suhail/* test branch and the Git working tree is clean.
3. Start START_SUHAIL_AGENT.cmd in the NEW v1.4 extracted folder.
4. Choose 1 (repository), then 2 (status), then 6 (patch).
5. Select SUHAIL_V14_PATCH_ONLY.zip from this extracted folder.
6. Review the metadata report. Choose SHOW to view transient actual diffs
   before replacing existing files, then type REVIEWED and FIX.
7. Choose 4 (tests and build). Push (menu 5) ONLY if checks succeed and
   you have inspected the changes. Push never updates main automatically.
8. DO NOT MERGE OR DEPLOY TO PRODUCTION. D1 job migration and real Windows
   and Cloudflare integration tests are prerequisites.
9. Option 8 deletes old review files from the user's local AppData directory.

The application itself remains Arabic-first. The updater menus are English-only.
