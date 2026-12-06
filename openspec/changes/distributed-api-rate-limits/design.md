# Design

## Context

`api/app.mjs` registers `@fastify/rate-limit` with a 90-per-minute global default. Market quotes and desktop pairing exchange lower that limit to 4 and 10 requests per minute. The default store is local to a process, so those counts do not combine across Cloud Run instances. Firebase Admin Firestore is already initialized in `api/main.mjs` and used by the API. See `proposal.md` for motivation and `specs/api-rate-limiting/spec.md` for externally visible behavior.

## Goals / Non-Goals

**Goals:**

- Keep Fastify's existing route configuration and response behavior while making counters shared and atomic.
- Ensure every limited request is checked before its handler, including requests that fail authentication.
- Exclude health probes, retain route-specific windows, and fail closed if the shared store is unavailable.
- Avoid retaining raw IP addresses or request content.

**Non-Goals:**

- Change authentication, AI spend limits, analysis quotas, Cloud Run scaling, or Firebase Hosting routing.
- Add a Redis service, Cloud Armor, browser-side throttling, or per-user financial-data telemetry.

## Decisions

1. **Use the existing Fastify rate-limit hook with a Firestore store.** Implement its `incr(key, callback, timeWindow, max)` contract using a Firestore transaction. A counter is stored in `atlasRateLimits/{digest}` with only `count`, `resetAt` and `expiresAt`. The store uses the fixed window to derive a deterministic document ID and atomically resets or increments its count. Keep the package version and all current max/window values. This gives Cloud Run replicas one counter without a new paid service. An in-memory fallback is rejected because it repeats the current defect; Redis and Cloud Armor add infrastructure and cost beyond the project's current Firebase design.

2. **Use a keyed, route-scoped peer key before route handlers.** Set the plugin's key generator to combine Fastify's direct `request.ip` with the matched route template. Keep Fastify proxy trust disabled and ignore `X-Forwarded-For` and other client-supplied address headers. This checks authentication failures as well as accepted calls. A request cannot choose arbitrary bucket IDs through URL path parameters because the matched route template, not the raw URL, is used.

3. **Keep the HMAC secret in Secret Manager.** `api/main.mjs` reads `ATLAS_RATE_LIMIT_SECRET` from the mounted secret and validates its encoding and entropy before listening. The store computes HMAC-SHA-256 over the peer, route and window; raw keys stay in process memory only for the duration of a call. Counter document IDs therefore do not expose raw IP addresses. Missing or invalid secret configuration prevents startup instead of silently reverting to per-instance quotas.

4. **Fail closed and keep health checks independent.** Retain `skipOnError: false`; map shared-store errors to a generic `503` through the existing error boundary. Mark `/health` and `/healthz` as unmetered. Do not run route work after a limit or store error. Preserve standard `Retry-After` behavior and avoid returning the digest or counter document ID.

5. **Expire records with Firestore TTL.** Set `expiresAt` beyond the end of the rate window and configure TTL for the `atlasRateLimits` collection group. TTL deletion is asynchronous; correctness relies on the window in the transactional counter, not on prompt cleanup.

6. **Keep tests deterministic and separate from production credentials.** Inject a fake Firestore transaction boundary in API tests. Verify two independent API instances share the same counter, concurrent increments do not exceed the configured limit, windows reset, route buckets differ, spoofed forwarding headers do not bypass a bucket, and storage errors return a generic `503` without invoking a handler. Keep existing `rateLimitEnabled: false` fixtures for unrelated route contract tests.

## Risks / Trade-offs

- **One Firestore transaction adds latency and read/write charges per limited request** → retain current low-volume thresholds, measure staging latency and Firestore usage, and do not add a second service.
- **Requests behind a common Google proxy may share a peer address** → this is acceptable for the single-owner deployment and safer than trusting spoofable forwarding headers; verify the production Hosting path in staging.
- **Firestore contention or outage can return `503` for API calls** → health probes remain independent, API errors stay generic, and the previous Cloud Run revision remains available for rollback.
- **HMAC secret rotation makes old buckets unreachable** → rotate only after the longest configured window has expired; stale records are removed by TTL.
- **TTL cleanup is asynchronous** → expiry is checked in application logic, so stale documents never count against a new window.

## Migration Plan

1. Generate a random 256-bit HMAC secret directly into Google Secret Manager; grant the API runtime service account access to that secret and set it as `ATLAS_RATE_LIMIT_SECRET`.
2. Enable Firestore TTL on `atlasRateLimits.expiresAt`; no existing vault or AI usage documents are migrated or modified.
3. Deploy the API candidate to an isolated staging service and verify cross-instance limits, `429`/`Retry-After`, store-error `503`, health availability, TTL configuration and request latency.
4. Deploy the verified API revision. Keep Hosting and the static frontend unchanged for this backend-only change.
5. To roll back, route API traffic to the prior Cloud Run revision. Its local limiter remains active; Firestore counters expire automatically and do not affect vault data.
