# Spec Delta

## Purpose

Protect Finance Atlas API routes from request bursts consistently across Cloud Run instances while keeping limiter records free of raw user identities, request bodies and financial information.

## ADDED Requirements

### Requirement: API-RL-1 Enforce shared route request limits
The API SHALL enforce each route's configured request count in a fixed time window across all serving instances, preserving the current global, market quote and desktop exchange limits.

#### Scenario: Requests within a route limit
- **GIVEN** the route has remaining capacity in the current window
- **WHEN** the caller makes a request
- **THEN** the request proceeds to the route's existing authentication and validation behavior

#### Scenario: Route limit is exceeded
- **GIVEN** the route has reached its configured limit in the current window
- **WHEN** another request arrives through any API instance
- **THEN** the API returns HTTP 429 with a positive `Retry-After` value and does not run the route handler

#### Scenario: Window expires
- **GIVEN** the route's prior limit window has expired
- **WHEN** the caller makes a new request
- **THEN** the request is evaluated against a fresh window and may proceed

### Requirement: API-RL-2 Keep rate-limit records private
The API SHALL derive limiter keys from the direct peer address, route and time window using a server-held HMAC secret, and SHALL persist no raw address, authorization token, request body or financial data in limiter records.

#### Scenario: Address headers cannot bypass a limit
- **GIVEN** a caller has reached a route's request limit
- **WHEN** it retries with a different forwarded address header
- **THEN** the API keeps the same direct-peer bucket and persists only the keyed digest

#### Scenario: Distinct routes have independent counters
- **GIVEN** one route has reached its request limit
- **WHEN** the same peer calls a different route
- **THEN** the second route is evaluated against its own configured counter

### Requirement: API-RL-3 Fail safely when shared limits are unavailable
The API SHALL reject a limited request when its shared counter cannot be read or updated, and SHALL keep liveness probes available without exposing limiter errors.

#### Scenario: Counter storage is unavailable
- **GIVEN** the shared limiter store cannot complete an atomic check
- **WHEN** a limited route receives a request
- **THEN** the API returns a generic HTTP 503 before provider calls, token minting or financial-state mutation

#### Scenario: Liveness probe during a limiter outage
- **GIVEN** the shared limiter store is unavailable
- **WHEN** a caller requests `/health` or `/healthz`
- **THEN** the liveness response remains available without querying the limiter store

### Requirement: API-RL-4 Expire limiter records
The API SHALL assign an expiry to every shared counter record so abandoned windows are automatically eligible for cleanup.

#### Scenario: Expired window cleanup
- **GIVEN** a limiter record has passed its configured expiry
- **WHEN** Firestore TTL cleanup runs
- **THEN** the record can be deleted without affecting active windows or the encrypted vault
