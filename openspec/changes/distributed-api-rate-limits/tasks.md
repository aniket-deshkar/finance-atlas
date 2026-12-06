# Tasks

## 1. Shared counter and privacy

- [x] 1.1 Implement the atomic Firestore fixed-window store with HMAC document IDs and expiry fields for API-RL-1, API-RL-2 and API-RL-4; verify concurrent increments, reset boundaries, route separation, keyed-digest privacy and expiry using `node --test api/test/rate-limit-store.test.mjs` with a synthetic Firestore adapter.

## 2. API enforcement and failure behavior

- [x] 2.1 Wire the shared store into Fastify using direct peer addresses and matched route templates, preserve 90/minute global, 4/minute quote and 10/minute exchange limits, and exempt `/health` and `/healthz` for API-RL-1; verify existing API contracts and `429` plus `Retry-After` with `npm.cmd --prefix api test`.
- [x] 2.2 Add API regression cases for distinct route counters, spoofed forwarding headers, shared counters across two API instances, and unavailable-store fail-closed behavior for API-RL-1 through API-RL-3; verify blocked handlers make no provider, token-mint or storage calls with `npm.cmd --prefix api test`.

## 3. Runtime configuration and release

- [x] 3.1 Load and validate the 256-bit limiter HMAC secret from Secret Manager, enable Firestore TTL for `atlasRateLimits.expiresAt`, grant only the API runtime identity the required access, and document setup/rotation/rollback in the cloud operations guide for API-RL-2 and API-RL-4; verify startup rejects a missing or malformed secret and the configured TTL field is enabled.
- [x] 3.2 Run `npm.cmd test`, `npm.cmd run check -- --incremental false`, `npm.cmd --prefix api test` and the production build; deploy the API revision with the secret and TTL configured, then verify the deployed revision, health probes, anonymous denial and unchanged frontend/API contract without sending financial data.
