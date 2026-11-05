# Plan P local factory integration

Goal: run an actual LMD PDF through Plan P and generate the existing seven-document internal draft package, including missing-price markers and a machine-readable audit.

Architecture: Python extracts the PDF; a Node subprocess computes the existing Plan P preview from those exact rows and optional evidence JSON; the existing template renderer receives those computed unit prices, never target allocations. All output stays draft, no outgoing numbers. PDF conversion uses the existing local converter. Production financial authorization and online market connectors remain distinct unfinished capabilities.

Tasks:
- Add integration tests for missing prices, complete evidence, tampering/legacy input and draft boundaries; observe failures.
- Implement Node adapter and Python subprocess boundary with exact BOQ matching.
- Connect existing LMD renderer, preserve legacy fixture tests, and mark every document as draft.
- Run the actual nine-item invitation, inspect rendered outputs, run regression suites and document the command.

Constraints: missing is never zero; target totals never price inputs; source files/templates remain unchanged; no submissions, deployments or messages.
