# Deployment guide

## Frontend (Vercel)
1. Upload the extracted project to a private Git repository. Never commit .env, credentials, node_modules or .data.
2. Import the repo into Vercel with Next.js framework. Install command npm ci and build command npm run build.
3. Set NEXT_PUBLIC_API_URL to the public HTTPS URL of your backend (no trailing slash). This is intentionally public and compiled at build time. Redeploy when it changes.
4. Note the deployed frontend's exact origin and configure APP_ORIGIN accordingly. Use only the intended Vercel/own-domain origin, not a wildcard.

## Backend (Render or similar persistent Node hosting)
Use a web service, not Vercel Functions. Build npm ci; start npm run backend. Run npm run migrate with the same DATABASE_URL before accepting traffic. Node 22+; health endpoint /health; Render supplies PORT.
Environment: APP_ORIGIN, ADMIN_TOKEN, GEMINI_API_KEY, GEMINI_MODEL, DATABASE_URL, PUBLIC_BASE_URL, MAX_SESSION_SECONDS; keep ENABLE_PHONE_CALLS=false initially. Set PUBLIC_BASE_URL to the backend HTTPS base URL without a path. A public TLS endpoint must accept WebSocket upgrades. Test from the Vercel frontend after deployment; use a paid always-on instance if reliability is needed. Do not assume a sleeping or free instance can maintain a phone session.
Never place Gemini, provider or admin secrets in NEXT_PUBLIC_* variables. Never expose the permanent admin token to other people. A production system should use per-user authentication, auditable role-based access, stronger rate limits, encrypted storage, and tenant-scoped rows.

## Twilio
Requires an active voice-capable number and an account approved for the destination.
- TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (E.164).
- Set the number's incoming voice webhook to POST https://BACKEND/hooks/twilio/voice.
- Optional incoming status callbacks: POST https://BACKEND/hooks/twilio/status. Outbound calls include the status callback automatically.
- Webhook requests are validated using Twilio's signature helper and exact public URL. Media WebSocket /media/twilio validates the Twilio handshake signature; configure your public URL exactly, including HTTPS and reverse proxy behavior. Verify with your provider before real traffic.
- Outbound creates a call with Connect/Stream TwiML, using a custom callId parameter. Inbound uses PHONE_AGENT_ID. Audio is mu-law 8 kHz transcoded bidirectionally to Gemini PCM; Gemini interruption sends clear.
- Set ENABLE_PHONE_CALLS=true only after a manual review, and only if actual phone calls are intended. Add a contact with E.164 phone and documented consent, select agent, select Twilio, explicitly confirm one call. The provider may charge when the request is placed.

## Exotel
Requires activated ExoPhone and AgentStream/Voicebot entitlement.
- Set EXOTEL_ACCOUNT_SID, EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_CALLER_ID, EXOTEL_REGION (in or sg), EXOTEL_STREAM_SECRET (at least 32 random characters, URL-safe).
- For inbound, configure your Exotel App Bazaar flow to use the **bidirectional Voicebot applet**, not a listen-only Stream applet. Assign it to your number. The WSS URL: wss://BACKEND/media/exotel?sample-rate=16000&secret=YOUR_SECRET. If the provider requires dynamic URL resolver, return this URL from your account's approved flow. Route defaults to PHONE_AGENT_ID. Never publish that URL or log query strings.
- Outbound calls use Calls/connect.json with StreamUrl, StreamType=bidirectional, Record=false, TimeLimit, and terminal StatusCallback. Backend reads stream media_format.sample_rate and streams raw signed PCM frames back at that rate. It sends clear when Gemini interrupts. Provider URL contains a bearer secret that must remain confidential; terminal callback uses the same bearer secret plus a call ID. This is a starter mechanism, not cryptographic provider-origin attestation. Use stronger verification or private network controls where provider supports them.
- Activate only after the provider's own test, account requirements and compliance review. Use only consented contacts and explicit one-call confirmation. If callbacks fail, inspect the provider's call details; do not assume a call failed solely because a request timed out.

## Operational and privacy checklist
- Tell recipients they are interacting with AI. Confirm consent and follow the applicable calling rules and opt-out obligations. Do not contact suppressed people. No automated mass calling capability.
- The browser requests microphone permission. Gemini and the selected provider receive live audio. App saves text transcript fragments only. Inbound caller identity depends on provider metadata. Configure appropriate notices and retention. Do not put confidential customer information in knowledge text.
- Rotate secrets on suspicion of disclosure. Place rate limiting and access restrictions in front of the backend. HTTPS/WSS required outside localhost.
- Set MAX_SESSION_SECONDS to bound costs (default 300, app clamps to 15–900 seconds). Active sessions are limited in-process; provider concurrency limits may be lower.
- Test browser Live setup with valid account key first. Then, if approved, conduct a single provider test with your own authorized number. Check speech in both directions, clear on interruption, terminal webhook delivery and session history. No actual calls were initiated while developing this ZIP.
