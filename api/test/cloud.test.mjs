import assert from "node:assert/strict";
import {createHash, randomBytes, randomUUID} from "node:crypto";
import {test} from "node:test";
import {createApi} from "../app.mjs";
import {createUsage} from "../assistant.mjs";

const owner = {authorization: "Bearer " + "a".repeat(24)};
const other = {authorization: "Bearer " + "b".repeat(24)};

async function fixture(t, analyze) {
  const reserved = new Set();
  const snapshots = new Map(), pairings = new Map();
  let head = null, spent = 0, recoverySlot = null;
  const app = await createApi({
    ownerUid: "owner", verifyToken: async token => ({uid: token.startsWith("a") ? "owner" : "other"}), rateLimitEnabled: false,
    storage: {read: async () => null},
    cloud: {
      analyze, reserveAnalysis: async runId => {
        if (runId && reserved.has(runId)) return null;
        if (runId) reserved.add(runId);
        return spent++ < 5;
      },
      recovery: {
        read: async () => recoverySlot,
        save: async slot => { recoverySlot = slot; },
        remove: async () => { recoverySlot = null; },
        claim: async () => {
          if (!recoverySlot) return {status: "missing"};
          const maxAttempts = recoverySlot.maxAttempts ?? 5;
          if ((recoverySlot.attempts ?? 0) >= maxAttempts) {
            recoverySlot = null;
            return {status: "locked"};
          }
          recoverySlot.attempts = (recoverySlot.attempts ?? 0) + 1;
          const remaining = Math.max(0, maxAttempts - recoverySlot.attempts);
          const slot = {
            version: recoverySlot.version, salt: recoverySlot.salt, iv: recoverySlot.iv,
            wrappedKey: recoverySlot.wrappedKey, serverSecret: recoverySlot.serverSecret, createdAt: recoverySlot.createdAt,
          };
          if (recoverySlot.attempts >= maxAttempts) recoverySlot = null;
          return {status: "ok", attemptsRemaining: remaining, slot};
        },
      },
      pairing: {
        store: async (hash, challenge, expiry) => pairings.set(hash, [challenge, expiry]),
        consume: async (hash, verify) => {
          const ticket = pairings.get(hash);
          if (!ticket || !verify(...ticket)) return false;
          return pairings.delete(hash);
        },
        token: async () => "test-custom-token",
      },
      sync: {
        head: async () => head,
        read: async id => snapshots.get(id)?.bytes ?? null,
        put: async (meta, bytes, expected) => {
          const saved = snapshots.get(meta.revision);
          if (saved?.meta.digest === meta.digest) return {status: "replay", revision: meta.revision};
          if (saved || expected !== (head?.revision ?? null)) return {status: "conflict", revision: head?.revision ?? null};
          snapshots.set(meta.revision, {meta, bytes});
          head = meta;
          return {status: "saved", revision: meta.revision};
        }
      }
    }
  });
  t.after(() => app.close());
  return app;
}

test("owner setup denies vault access even if a token's UID matches the placeholder", async t => {
  const app = await createApi({
    ownerUid: "unassigned",
    verifyToken: async () => ({uid: "unassigned"}),
    storage: {read: async () => {throw Error("Owner setup must not read the vault");}},
    rateLimitEnabled: false,
  });
  t.after(() => app.close());

  assert.equal((await app.inject({url: "/v1/vault"})).statusCode, 401);
  const response = await app.inject({url: "/v1/vault", headers: owner});
  assert.equal(response.statusCode, 403);
  assert.equal(response.json().code, "owner_not_configured");
});

test("a sync-only deployment reports disabled AI to the owner", async t => {
  const app = await fixture(t);
  const models = headers => app.inject({url: "/v1/ai/models", headers});
  assert.equal((await models({})).statusCode, 401);
  assert.equal((await models(other)).statusCode, 403);
  assert.deepEqual((await models(owner)).json(), {enabled: false, models: [], research: false});
});

test("binary snapshot sync protects the owner boundary and rejects a stale device", async t => {
  const app = await fixture(t);
  const bytes = Buffer.alloc(1_000_000, 8);
  const first = randomUUID(), second = randomUUID(), stale = randomUUID();
  const url = id => "/v1/sync/snapshots/" + id;
  const put = (id, base, authentication = owner) => app.inject({
    method: "PUT", url: url(id), payload: bytes,
    headers: {...authentication, "content-type": "application/octet-stream", "x-atlas-base": base,
      "x-atlas-salt": Buffer.alloc(16).toString("base64"), "x-atlas-iv": Buffer.alloc(12).toString("base64")}
  });
  assert.equal((await put(first, "none", other)).statusCode, 403);
  assert.equal((await put(first, "none")).json().status, "saved");
  assert.equal((await put(second, first)).json().status, "saved");
  assert.equal((await put(first, "none")).json().status, "replay");
  assert.equal((await put(stale, first)).statusCode, 409);
  const head = await app.inject({url: "/v1/sync/head", headers: owner});
  assert.equal(head.json().head.revision, second);
  assert.equal((await app.inject({url: url(first), headers: other})).statusCode, 403);
  assert.deepEqual((await app.inject({url: url(first), headers: owner})).rawPayload, bytes);
});

test("desktop sign-in code requires the original PKCE verifier and cannot be replayed", async t => {
  const app = await fixture(t);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const issue = headers => app.inject({method: "POST", url: "/v1/auth/desktop/issue", headers, payload: {challenge}});
  assert.equal((await issue(other)).statusCode, 403);
  const {code} = (await issue(owner)).json();
  const exchange = proof => app.inject({method: "POST", url: "/v1/auth/desktop/exchange", payload: {code, verifier: proof}});
  assert.equal((await exchange(randomBytes(32).toString("base64url"))).statusCode, 401);
  assert.equal((await exchange(verifier)).json().token, "test-custom-token");
  assert.equal((await exchange(verifier)).statusCode, 401);
});

test("AI rejects extra private fields, invented facts and unsupported classifications", async t => {
  const app = await fixture(t, async () => ({
    spending: [{ref: "spend-0", reason: "over_budget"}, {ref: "spend-1", reason: "near_budget"}, {ref: "spend-99", reason: "over_budget"}],
    obligations: null,
  }));
  const input = {
    start: "2026-11-01", end: "2026-11-30", asOf: "2026-11-15",
    spending: [{id: "spend-0", actual: 120, budget: 100}, {id: "spend-1", actual: 40, budget: 100}],
    obligations: [{id: "due-0", dueDate: "2026-11-07", amount: 100, kind: "bill", status: "overdue"}]
  };
  const post = (payload, headers = owner) => app.inject({method: "POST", url: "/v1/ai/analyze", headers, payload});
  assert.equal((await post(input, other)).statusCode, 403);
  assert.equal((await post({...input, accountName: "Fake"})).statusCode, 400);
  assert.equal((await post({...input, asOf: "2026-02-31"})).statusCode, 400);
  assert.deepEqual((await post(input)).json().results, [
    {specialist: "spending", status: "complete", items: [{ref: "spend-0", reason: "over_budget"}]},
    {specialist: "obligations", status: "unavailable", items: []}
  ]);
  const identified = {...input, runId:"2c8d72ab-a0e1-462c-870f-4192a186f4dd"};
  assert.equal((await post(identified)).statusCode, 200);
  assert.equal((await post(identified)).statusCode, 409);
  for (let i = 0; i < 3; i++) assert.equal((await post(input)).statusCode, 200);
  assert.equal((await post(input)).statusCode, 429);
});

test("API grants CORS preflight only to explicitly allowlisted web origins", async t => {
  const app = await createApi({
    ownerUid: "owner", verifyToken: async () => ({uid: "owner"}), rateLimitEnabled: false,
    storage: {read: async () => null},
    cloud: {sync: {head: async () => null, read: async () => null, put: async () => ({status: "saved"})}},
    allowedOrigins: ["https://finance-atlas.web.app"]
  });
  t.after(() => app.close());

  const allowed = await app.inject({method: "OPTIONS", url: "/v1/sync/head", headers: {origin: "https://finance-atlas.web.app"}});
  assert.equal(allowed.statusCode, 204);
  assert.equal(allowed.headers["access-control-allow-origin"], "https://finance-atlas.web.app");

  const blocked = await app.inject({method: "OPTIONS", url: "/v1/sync/head", headers: {origin: "https://evil.example"}});
  assert.equal(blocked.statusCode, 403);
  assert.equal(blocked.headers["access-control-allow-origin"], undefined);

  const marketApp = await createApi({
    ownerUid: "owner", verifyToken: async () => ({uid: "owner"}), rateLimitEnabled: false,
    storage: {read: async () => null}, market: {}, allowedOrigins: ["https://finance-atlas.web.app"]
  });
  t.after(() => marketApp.close());
  assert.equal((await marketApp.inject({method: "OPTIONS", url: "/v1/market/quotes", headers: {origin: "https://evil.example"}})).statusCode, 403);
  assert.equal((await marketApp.inject({method: "OPTIONS", url: "/v1/market/quotes", headers: {origin: "https://finance-atlas.web.app"}})).statusCode, 204);
});

test("cloud recovery slot enforces owner auth and 5-claim wipe limit", async t => {
  const app = await fixture(t);
  const payload = {
    version: 1,
    salt: Buffer.alloc(16, 1).toString("base64"),
    iv: Buffer.alloc(12, 2).toString("base64"),
    wrappedKey: Buffer.alloc(40, 3).toString("base64"),
    serverSecret: Buffer.alloc(32, 4).toString("base64"),
    createdAt: "2026-12-31T00:00:00.000Z",
  };
  assert.equal((await app.inject({method: "PUT", url: "/v1/recovery/slot", headers: other, payload})).statusCode, 403);
  assert.equal((await app.inject({method: "PUT", url: "/v1/recovery/slot", headers: owner, payload: {...payload, salt: "bad"}})).statusCode, 400);
  assert.equal((await app.inject({method: "PUT", url: "/v1/recovery/slot", headers: owner, payload})).statusCode, 200);

  const status = await app.inject({method: "GET", url: "/v1/recovery/slot", headers: owner});
  assert.equal(status.statusCode, 200);
  assert.equal(status.json().slot.attemptsRemaining, 5);
  assert.equal(status.json().slot.serverSecret, undefined);

  for (let i = 1; i <= 5; i++) {
    const claimed = await app.inject({method: "POST", url: "/v1/recovery/claim", headers: owner, payload: {}});
    assert.equal(claimed.statusCode, 200);
    assert.equal(claimed.json().attemptsRemaining, 5 - i);
    assert.equal(claimed.json().slot.serverSecret, payload.serverSecret);
  }
  assert.equal((await app.inject({method: "POST", url: "/v1/recovery/claim", headers: owner, payload: {}})).statusCode, 404);
});

test("multi-user mode isolates sync heads and recovery slots by authenticated UID", async t => {
  const heads = new Map();
  const recoveryByUid = new Map();
  const app = await createApi({
    ownerUid: "*",
    allowAnyUser: true,
    verifyToken: async token => ({uid: token.startsWith("a") ? "user-a" : "user-b"}),
    storage: {read: async () => null},
    rateLimitEnabled: false,
    cloud: {
      sync: {
        head: async uid => heads.get(uid) ?? null,
        read: async () => null,
        put: async (meta, _bytes, _expected, uid) => {
          heads.set(uid, meta);
          return {status: "saved", revision: meta.revision};
        },
      },
      recovery: {
        read: async uid => recoveryByUid.get(uid) ?? null,
        save: async (slot, uid) => { recoveryByUid.set(uid, slot); },
        remove: async uid => { recoveryByUid.delete(uid); },
        claim: async () => ({status: "missing"}),
      },
    },
  });
  t.after(() => app.close());

  const revA = randomUUID(), revB = randomUUID();
  const bytes = Buffer.alloc(64, 9);
  const putHeaders = authHeader => ({
    ...authHeader,
    "content-type": "application/octet-stream",
    "x-atlas-base": "none",
    "x-atlas-salt": Buffer.alloc(16, 1).toString("base64"),
    "x-atlas-iv": Buffer.alloc(12, 2).toString("base64"),
  });

  assert.equal((await app.inject({method: "PUT", url: "/v1/sync/snapshots/" + revA, headers: putHeaders(owner), payload: bytes})).statusCode, 200);
  assert.equal((await app.inject({method: "PUT", url: "/v1/sync/snapshots/" + revB, headers: putHeaders(other), payload: bytes})).statusCode, 200);
  assert.equal((await app.inject({url: "/v1/sync/head", headers: owner})).json().head.revision, revA);
  assert.equal((await app.inject({url: "/v1/sync/head", headers: other})).json().head.revision, revB);
});

test("allowedEmails permits verified whitelisted Gmail and rejects unverified or unlisted emails", async t => {
  const app = await createApi({
    ownerUid: "owner-1",
    allowedEmails: new Set(["aniketdeshkarofficial@gmail.com"]),
    verifyToken: async token => {
      if (token.startsWith("a")) return {uid: "uid-gmail-verified", email: "aniketdeshkarofficial@gmail.com", email_verified: true};
      if (token.startsWith("b")) return {uid: "uid-gmail-unverified", email: "aniketdeshkarofficial@gmail.com", email_verified: false};
      return {uid: "uid-stranger", email: "stranger@example.com", email_verified: true};
    },
    storage: {read: async () => null},
    rateLimitEnabled: false,
    cloud: {sync: {head: async uid => ({uid}), read: async () => null, put: async () => ({status: "saved"})}},
  });
  t.after(() => app.close());

  const verifiedRes = await app.inject({url: "/v1/sync/head", headers: owner});
  assert.equal(verifiedRes.statusCode, 200);
  assert.equal(verifiedRes.json().head.uid, "uid-gmail-verified");

  const unverifiedRes = await app.inject({url: "/v1/sync/head", headers: other});
  assert.equal(unverifiedRes.statusCode, 403);

  const strangerRes = await app.inject({url: "/v1/sync/head", headers: {authorization: "Bearer " + "c".repeat(24)}});
  assert.equal(strangerRes.statusCode, 403);
});

test("createUsage scopes AI budget and runs to the GCP project deployment across signed-in users", async () => {
  const docs = new Map();
  const makeDoc = key => ({
    async get() {
      const data = docs.get(key);
      return {exists: Boolean(data), get: field => data?.[field]};
    },
    collection(sub) {
      return {
        doc: id => ({
          _key: `${key}/${sub}/${id}`,
          async get() {
            const data = docs.get(`${key}/${sub}/${id}`);
            return {exists: Boolean(data), get: field => data?.[field]};
          },
        }),
        where: (_field, _op, val) => ({
          limit: () => ({
            async get() {
              const prefix = `${key}/${sub}/`;
              const matched = [...docs.entries()]
                .filter(([k, v]) => k.startsWith(prefix) && v?.month === val)
                .map(([, v]) => ({data: () => v}));
              return {docs: matched};
            },
          }),
        }),
      };
    },
  });
  const db = {
    collection: name => ({doc: id => makeDoc(`${name}/${id}`)}),
    async runTransaction(fn) {
      const tx = {
        async get(ref) { return ref.get(); },
        set(ref, val) { docs.set(ref._key, val); },
        create(ref, val) { docs.set(ref._key, val); },
        update(ref, val) { docs.set(ref._key, {...docs.get(ref._key), ...val}); },
      };
      return fn(tx);
    },
  };

  const usage = createUsage(db, "project-demo", 10_000);
  const monthA = await usage.reserve({id: "run-a", model: "gemini-3.1-flash-lite", estimate: 4000, kind: "chat"}, "uid-user-a");
  await usage.finish({id: "run-a", estimate: 4000}, monthA, {status: "complete", cost: 3500}, "uid-user-a");
  const monthB = await usage.reserve({id: "run-b", model: "gemini-3.1-flash-lite", estimate: 4000, kind: "chat"}, "uid-user-b");
  await usage.finish({id: "run-b", estimate: 4000}, monthB, {status: "complete", cost: 2500}, "uid-user-b");

  const summary = await usage.read("uid-user-a");
  assert.equal(summary.used, 6000);
  assert.equal(summary.runs.length, 2);
});

test("/v1/config exposes feature flags and requireAppCheck enforces X-Firebase-AppCheck header when enabled", async t => {
  const app = await createApi({
    ownerUid: "owner",
    verifyToken: async () => ({uid: "owner"}),
    verifyAppCheck: async token => {
      if (token !== "valid-appcheck-token") throw Error("Invalid App Check token");
      return {appId: "app-1"};
    },
    requireAppCheck: true,
    configFlags: {multiUser: true},
    storage: {read: async () => null},
    rateLimitEnabled: false,
    cloud: {
      sync: {head: async () => null, read: async () => null, put: async () => ({status: "saved"})},
      recovery: {read: async () => null, save: async () => {}, remove: async () => {}, claim: async () => ({status: "missing"})},
    },
  });
  t.after(() => app.close());

  const cfg = await app.inject({url: "/v1/config"});
  assert.equal(cfg.statusCode, 200);
  assert.deepEqual(cfg.json(), {
    ok: true,
    features: {
      ai: false,
      market: false,
      sync: true,
      recovery: true,
      pairing: false,
      appCheckRequired: true,
      multiUser: true,
    },
  });

  const missingHeader = await app.inject({url: "/v1/sync/head", headers: owner});
  assert.equal(missingHeader.statusCode, 401);
  assert.equal(missingHeader.json().code, "app_check_required");

  const invalidHeader = await app.inject({url: "/v1/sync/head", headers: {...owner, "x-firebase-appcheck": "bad"}});
  assert.equal(invalidHeader.statusCode, 401);
  assert.equal(invalidHeader.json().code, "app_check_invalid");

  const validHeader = await app.inject({url: "/v1/sync/head", headers: {...owner, "x-firebase-appcheck": "valid-appcheck-token"}});
  assert.equal(validHeader.statusCode, 200);
  assert.deepEqual(validHeader.json(), {head: null});
});
