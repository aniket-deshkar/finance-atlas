# Proposal

## Why

The consolidated exploration register identifies this as G06: `api/app.mjs` uses process-local limiting, while deployed multi-instance behavior remains unverified. Traffic can therefore exceed the apparent per-route limits when requests are distributed across instances, while the existing AI spending budget only caps money rather than request volume. A shared limiter will make the current limits effective across instances and put a ceiling on bursts before expensive or state-changing handlers run.

## What Changes

- Replace the per-instance rate-limit state with an atomic Firestore-backed window counter shared by API instances.
- Preserve the existing global limit (90 requests per minute), market quote limit (4 per minute), and desktop exchange limit (10 per minute); keep the AI cost budget and analysis quota as separate controls.
- Key requests by a keyed digest of the direct peer address, route and time window; do not trust client-supplied forwarding headers.
- Return a bounded `429` response with `Retry-After` after a limit is reached. If the shared counter cannot be checked, reject the request with a generic `503` before running a provider call, minting a token, or mutating financial state.
- Store only keyed digests, counters and expiry timestamps. Require a Secret Manager key for the digest and a Firestore TTL policy for counter cleanup.

## Capabilities

### New Capabilities

- `api-rate-limiting`: Shared, privacy-preserving API request limits and their failure behavior.

### Modified Capabilities

None. The existing deployment topology and Assistant spending budget remain unchanged; this adds a runtime API protection capability.

## Impact

- API: `api/app.mjs`, `api/main.mjs`, `api/assistant.mjs`, `api/market.mjs`, `api/cloud-routes.mjs`, a shared rate-limit store module, and API tests.
- Cloud configuration: one Secret Manager secret containing a random 256-bit HMAC key, Cloud Run access to that secret, and a Firestore TTL policy for rate-limit documents. No financial payload, prompt, or raw identity is written to the limiter collection.
- Observable behavior: rate-limited calls receive `429`; limiter-store failures receive a retryable generic `503`. Existing successful API contracts and current thresholds remain compatible.
- Cost and operations: each limited request adds a small Firestore transaction and its read/write charges; this is preferred over adding a separately billed Redis service for this low-volume personal application. Staging must verify transaction latency, TTL cleanup, and fail-closed behavior before production rollout.
- No frontend, ledger, Android, AI model selection, rate thresholds, or public URL changes are included.
