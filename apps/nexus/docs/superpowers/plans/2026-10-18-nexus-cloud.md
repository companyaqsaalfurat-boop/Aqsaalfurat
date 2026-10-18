# AQSA NEXUS cloud deployment
Scope: execute the supplied v0.1 as an isolated Cloudflare MVP, retaining the native Python app and existing aqsa-bot. The roadmap remains the authority for later production gates.
1. Prove baseline, inspect all known branch differences and published deployment metadata. Existing ZIP extraction is an isolated workspace; no second worktree required.
2. Test then implement a D1 core and service-bound read-only legacy adapter. Preserve owner/manager boundaries. Use revocable HttpOnly encrypted-credential sessions; revalidate legacy credentials per authenticated request. No external writes or shared PIN exposure.
3. Share the supplied UI, replacing local/demo copy only in the cloud build. Show real source and connector availability, no demo records in cloud DB. Cloud archive requires R2 and must return an explicit unavailable state until enabled.
4. Verify regression suite, cloud authorization/CSRF/persistence/export tests and desktop/mobile browser flows; publish isolated aqsa-nexus Worker and branch apps/nexus. Verify deployed health/static headers, legacy service reachability and no changes to aqsa-bot deployment ID.
Gates not claimed complete: OIDC/MFA, Postgres, OCR/LLM, official factory approval, payment, printing migration, disaster recovery, production access review.
