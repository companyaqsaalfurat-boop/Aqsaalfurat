# Realtime Mini voice

Authorized: Harith confirmed a new Realtime Mini integration using the existing OpenAI key and deployment after checks. Browser WebRTC audio; same-origin authenticated SDP proxy keeps the permanent key server-side. Input transcription goes through existing handle()/canonical office permissions; Realtime speaks only the resulting response, with interruption support. No new business tools or laptop privileges.

Use gpt-realtime-2.1-mini. User click starts/stops. Stop on hidden tab, navigation, logout, 60 seconds idle, 10 minutes elapsed. Three session starts/user/UTC day as a best-effort KV guard (not a hard billing limit); the OpenAI budget remains the financial control. No continuous/background microphone. Fail closed if KV missing. Existing clip voice is available if realtime is disabled.

Implement: server endpoint + tests for authentication, CSRF, limits, model pinning and redaction; browser lifecycle + cancellation tests; integrate UI and same-origin assets; build/full checks; independent review; PR/CI/merge; verify deployed artifact and synthetic browser flow. Actual Iraqi speech quality requires the user's microphone test.
