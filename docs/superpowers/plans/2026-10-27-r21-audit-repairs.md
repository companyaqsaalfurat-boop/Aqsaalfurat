# R21 audit repairs implementation plan

**Goal:** Integrate the R21 candidate without regressing the deployed UI, repair evidence and isolation bugs, and complete a verifiable remote tender/document review path before considering release.

**Architecture:** Keep existing production routes unchanged. Extend the opt-in R19 pilot with company-scoped review jobs, private attachment/artifact storage, immutable revisions and distinct handoff/print permissions. Local processing stays deterministic and uses the existing tender pipeline and DOCX safety gate.

**Spec:** User-supplied SUHAIL_R21_OMEGA_GAP_AUDIT_PROGRAMMER_AR.md, authorized for implementation and conditional publication.

## Constraints
- Preserve original files, current UI, production resource identities and secrets.
- No real printing, tender submission or paid AI calls without the particular authorization.
- Never substitute local tests for actual hardware/security evidence. Release stays blocked while required checks are missing.

## Tasks
- [x] Integrate candidate modules and run baseline R16–R21 tests; preserve the newer frontend.
- [x] Repair evidence JSON generation and Windows test launching; add regression coverage and regenerate honest evidence.
- [x] Verify R20 source hashes from actual supplied bytes; preserve declared-only legacy records and require verified sources for new approvals.
- [x] Repair R19 device-company scope and rehash before approval; test cross-company devices and post-upload tampering.
- [x] Add private tender attachments, bounded input validation and review-device processing using R18/R16/R17; actual DOCX verified by HTTP integration. Preview remains optional/unverified without converter.
- [x] Add immutable remote revisions with expected-hash concurrency control; separate document approval and targeted handoff authorization. Protected data changes require new source review.
- [x] Add review UI, source/output receipts and operational retention/recovery runbook. Browser UI loaded, file chooser returned no files in this environment; full browser upload remains unverified.
- [ ] Run focused and full checks, inspect browser flow, get independent code review, then assess staging/hardware availability. Publish only if every required release gate has evidence.

## Review focus
- Cross-company device access and guessed job identifiers.
- Corrupt uploads, ZIP bombs, external document references and mismatched manifests.
- Concurrent revisions, approval invalidation and uncertain leases after outage.
- PDF tied to wrong Word version and signatures mistaken for document truth.
- False release approvals, stale evidence, and staged files mislabeled as printed.
