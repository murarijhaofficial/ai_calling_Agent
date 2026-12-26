# Verification results — 26 December 2026

Environment: Node 24.24.0, npm 11.21.3. Dependency install succeeded. Next.js resolved to 16.5.3.

| Check | Result |
|---|---|
| npm test | PASS — 8 tests, 0 failures |
| npm run typecheck | PASS |
| npm run build | PASS — optimized production pages generated |
| HTTP integration | PASS — real local Express process, authentication, agent/contact update, validation, disabled dialing, missing-key behavior |
| AudioWorklet unit fixture | PASS — 48 kHz float samples produce two 640-byte 16 kHz PCM frames |
| Gemini transport protocol fixture | PASS — real local WS connection, setup, greeting, PCM send/receive, transcripts, interruption, turn completion |
| Audio codec tests | PASS — resampling and G.711 mu-law reference samples |
| Twilio/Exotel frame format | PASS — sample media conversions and clear packets, TwiML generation |
| Local persistence | PASS — seed, concurrent writes, restart, updates |
| Browser smoke | PASS on Windows with installed Chrome and Node 24.16.0. Verified sign-in, saving agents and contacts, synthetic microphone input, playback and interruption, waiting for the session to close, disabled dialing, and mobile layout. |
| Actual microphone and speakers | NOT VERIFIED — physical device not available. Worklet tested with controlled input. |
| Gemini hosted live endpoint with user's credentials | NOT RUN — no user key supplied. |
| Neon hosted database | NOT RUN — no connection string supplied. |
| Real inbound/outbound PSTN calls | NOT RUN — no activated credentials or approval to call. |

No claimed external connections or call success. No paid requests or deployment. The test-only local WebSocket endpoint injection is only called in the test suite and is not selectable via production configuration. Browser test intercepts the application's WebSocket with a local fixture and uses Chromium's synthetic microphone. It must not be confused with actual Gemini service validation.

## Manual acceptance test when credentials are ready
1. Install dependencies, copy .env.example, configure a unique token and valid Gemini key, leave telephone calling disabled.
2. Login, select agent, permit microphone, wait for Live status, and converse in two supported languages. Verify audio and transcript from the actual model. Speak while the agent responds to verify barge-in.
3. Save/edit agent and a contact, restart backend, confirm persistence. If using Neon, first apply migration and verify records survive restart.
4. Check mobile layout and accessibility in your browser.
5. Only with approval and a consented test number, enable one phone provider and attempt a single call. Validate actual bidirectional audio and callback delivery in provider logs. No claims of PSTN success until that test passes.
