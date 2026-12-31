import {createHash, randomBytes, timingSafeEqual} from "node:crypto";

import {withWorkerSignal} from "./worker-request.mjs";

const revision = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const secret = /^[A-Za-z0-9_-]{43}$/;
const factId = /^(?:spend|due)-[0-9]{1,2}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const maxBytes = 30_000_016;
const digest = value => createHash("sha256").update(value).digest();
const keysAre = (value, keys) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const money = value => Number.isSafeInteger(value) && Math.abs(value) <= 1_000_000_000_000;
export const validIsoDate = value => typeof value === "string" && datePattern.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const base64 = (value, size) => typeof value === "string" && value.length === Math.ceil(size / 3) * 4 &&
  Buffer.from(value, "base64").length === size && Buffer.from(value, "base64").toString("base64") === value;

export function validateAnalysis(body) {
  if (!keysAre(body, ["start", "end", "asOf", "spending", "obligations"]) ||
      ![body.start, body.end, body.asOf].every(validIsoDate) || body.start > body.end) return false;
  if (!Array.isArray(body.spending) || body.spending.length > 12 || !Array.isArray(body.obligations) || body.obligations.length > 12) return false;
  if (!body.spending.every(item => keysAre(item, ["id", "actual", "budget"]) &&
      /^spend-[0-9]{1,2}$/.test(item.id) && [item.actual, item.budget].every(money) && item.budget > 0)) return false;
  if (!body.obligations.every(item => keysAre(item, ["id", "dueDate", "amount", "kind", "status"]) &&
      /^due-[0-9]{1,2}$/.test(item.id) && validIsoDate(item.dueDate) && money(item.amount) && item.amount > 0 &&
      ["bill", "emi", "card", "other"].includes(item.kind) && ["overdue", "upcoming", "pending"].includes(item.status))) return false;
  return new Set([...body.spending, ...body.obligations].map(item => item.id)).size === body.spending.length + body.obligations.length;
}

export function filterAnalysis(result, input) {
  return ["spending", "obligations"].map(specialist => {
    const rows = result?.[specialist];
    if (!Array.isArray(rows)) return {specialist, status: "unavailable", items: []};
    const facts = new Map(input[specialist].map(fact => [fact.id, fact]));
    const items = [], seen = new Set();
    for (const item of rows.slice(0, 6)) {
      if (!keysAre(item, ["ref", "reason"]) || typeof item.ref !== "string" || !factId.test(item.ref) || seen.has(item.ref)) continue;
      const fact = facts.get(item.ref);
      if (!fact) continue;
      const allowed = specialist === "spending"
        ? item.reason === "over_budget" && fact.actual > fact.budget || item.reason === "near_budget" && fact.actual >= fact.budget * 0.8 && fact.actual <= fact.budget
        : item.reason === "overdue" && fact.status === "overdue" || item.reason === "due_soon" && fact.status === "upcoming" ||
          item.reason === "check_pending" && fact.status === "pending";
      if (!allowed) continue;
      seen.add(item.ref);
      items.push(item);
    }
    return {specialist, status: !facts.size ? "insufficient_data" : "complete", items};
  });
}

export function registerCloudRoutes(app, owner, {sync, pairing, recovery, notifications, analyze, reserveAnalysis}) {
  app.addContentTypeParser("application/octet-stream", {parseAs: "buffer"}, (_request, body, done) => done(null, body));
  app.get("/v1/sync/head", {onRequest: owner}, async request => ({head: await sync.head(request.userUid)}));
  app.get("/v1/sync/snapshots/:revision", {onRequest: owner}, async (request, reply) => {
    const id = request.params.revision;
    if (!revision.test(id)) return reply.code(400).send({error: "Invalid revision."});
    const snapshot = await sync.read(id, request.userUid);
    if (!snapshot) return reply.code(404).send({error: "Snapshot unavailable."});
    return reply.type("application/octet-stream").send(snapshot);
  });
  app.put("/v1/sync/snapshots/:revision", {onRequest: owner, bodyLimit: maxBytes}, async (request, reply) => {
    const id = request.params.revision;
    const expected = request.headers["x-atlas-base"];
    const salt = request.headers["x-atlas-salt"], iv = request.headers["x-atlas-iv"], bytes = request.body;
    if (!revision.test(id) || (expected !== "none" && (typeof expected !== "string" || !revision.test(expected))) ||
        !base64(salt, 16) || !base64(iv, 12) || !Buffer.isBuffer(bytes) || bytes.length < 17 || bytes.length > maxBytes)
      return reply.code(400).send({error: "Invalid encrypted snapshot."});
    const result = await sync.put({revision: id, salt, iv, digest: digest(bytes).toString("hex"), size: bytes.length}, bytes, expected === "none" ? null : expected, request.userUid);
    return reply.code(result.status === "conflict" ? 409 : 200).send(result);
  });

  if (pairing) {
    app.post("/v1/auth/desktop/issue", {onRequest: owner, bodyLimit: 1024}, async (request, reply) => {
      const {challenge} = request.body || {};
      if (typeof challenge !== "string" || !secret.test(challenge)) return reply.code(400).send({error: "Invalid pairing request."});
      const code = randomBytes(32).toString("base64url");
      await pairing.store(digest(code).toString("hex"), challenge, Date.now() + 120_000, request.userUid);
      return {code};
    });
    app.post("/v1/auth/desktop/exchange", {bodyLimit: 1024, config: {rateLimit: {max: 10, timeWindow: "1 minute"}}}, async (request, reply) => {
      const {code, verifier} = request.body || {};
      if (typeof code !== "string" || typeof verifier !== "string" || !secret.test(code) || !secret.test(verifier))
        return reply.code(400).send({error: "Invalid pairing code."});
      const consumed = await pairing.consume(digest(code).toString("hex"), (challenge, expiresAt) =>
        typeof challenge === "string" && secret.test(challenge) && expiresAt > Date.now() &&
        timingSafeEqual(digest(verifier), Buffer.from(challenge, "base64url")));
      if (!consumed) return reply.code(401).send({error: "Pairing code expired or invalid."});
      const uid = typeof consumed === "object" && consumed?.uid ? consumed.uid : undefined;
      return {token: await pairing.token(uid)};
    });
  }

  if (recovery) {
    app.get("/v1/recovery/slot", {onRequest: owner}, async request => {
      const slot = await recovery.read(request.userUid);
      return {
        slot: slot ? {
          salt: slot.salt,
          createdAt: slot.createdAt,
          attemptsRemaining: Math.max(0, (slot.maxAttempts ?? 5) - (slot.attempts ?? 0)),
        } : null
      };
    });
    app.put("/v1/recovery/slot", {onRequest: owner, bodyLimit: 4096}, async (request, reply) => {
      const slot = request.body;
      if (!slot || typeof slot !== "object" || Array.isArray(slot) || slot.version !== 1 ||
          !base64(slot.salt, 16) || !base64(slot.iv, 12) ||
          typeof slot.wrappedKey !== "string" || slot.wrappedKey.length < 32 || slot.wrappedKey.length > 256 ||
          typeof slot.serverSecret !== "string" || slot.serverSecret.length < 32 || slot.serverSecret.length > 128 ||
          typeof slot.createdAt !== "string" || !slot.createdAt || slot.createdAt.length > 40) {
        return reply.code(400).send({error: "Invalid cloud recovery slot."});
      }
      await recovery.save({
        version: 1,
        salt: slot.salt,
        iv: slot.iv,
        wrappedKey: slot.wrappedKey,
        serverSecret: slot.serverSecret,
        createdAt: slot.createdAt,
        attempts: 0,
        maxAttempts: 5,
      }, request.userUid);
      return {ok: true, createdAt: slot.createdAt};
    });
    app.post("/v1/recovery/claim", {onRequest: owner, bodyLimit: 1024, config: {rateLimit: {max: 10, timeWindow: "1 minute"}}}, async (request, reply) => {
      const result = await recovery.claim(request.userUid);
      if (result.status === "missing") return reply.code(404).send({error: "No cloud recovery slot is configured for this account."});
      if (result.status === "locked") return reply.code(410).send({error: "Cloud recovery slot was removed after too many attempts."});
      return {slot: result.slot, attemptsRemaining: result.attemptsRemaining};
    });
    app.delete("/v1/recovery/slot", {onRequest: owner}, async request => {
      await recovery.remove(request.userUid);
      return {ok: true};
    });
  }

  if (notifications) {
    app.get("/v1/notifications/status", {onRequest: owner}, async request => notifications.status(request.userUid));
    app.put("/v1/notifications/token", {onRequest: owner, bodyLimit: 4096}, async (request, reply) => {
      const {token, userAgent} = request.body || {};
      if (typeof token !== "string" || token.trim().length < 20 || token.trim().length > 512)
        return reply.code(400).send({error: "Invalid notification registration token."});
      if (userAgent !== undefined && (typeof userAgent !== "string" || userAgent.length > 200))
        return reply.code(400).send({error: "Invalid device label."});
      return notifications.registerToken({token: token.trim(), userAgent: userAgent || ""}, request.userUid);
    });
    app.delete("/v1/notifications/token", {onRequest: owner, bodyLimit: 2048}, async (request, reply) => {
      const {token} = request.body || {};
      if (token !== undefined && (typeof token !== "string" || token.length > 512))
        return reply.code(400).send({error: "Invalid notification token."});
      return notifications.removeToken(token ? token.trim() : "*", request.userUid);
    });
    app.put("/v1/notifications/schedules", {onRequest: owner, bodyLimit: 65_536}, async (request, reply) => {
      const {items} = request.body || {};
      if (!Array.isArray(items) || items.length > 100)
        return reply.code(400).send({error: "Provide up to 100 reminder schedules."});
      const valid = items.every(item =>
        item && typeof item === "object" && !Array.isArray(item) &&
        typeof item.id === "string" && item.id.trim().length > 0 && item.id.length <= 120 &&
        typeof item.title === "string" && item.title.trim().length > 0 && item.title.length <= 120 &&
        validIsoDate(item.dueDate) &&
        typeof item.kind === "string" && item.kind.length > 0 && item.kind.length <= 40 &&
        Array.isArray(item.offsets) && item.offsets.length <= 5 &&
        item.offsets.every(n => Number.isInteger(n) && n >= 0 && n <= 30)
      );
      if (!valid) return reply.code(400).send({error: "Invalid reminder schedule entries."});
      return notifications.saveSchedules(items.map(item => ({
        id: item.id.trim(),
        title: item.title.trim(),
        dueDate: item.dueDate,
        kind: item.kind.trim(),
        offsets: [...new Set(item.offsets)].sort((a, b) => a - b),
      })), request.userUid);
    });
    app.post("/v1/notifications/dispatch", {onRequest: owner, bodyLimit: 2048, config: {rateLimit: {max: 15, timeWindow: "1 minute"}}}, async (request, reply) => {
      const {test, asOf} = request.body || {};
      if (test !== undefined && typeof test !== "boolean")
        return reply.code(400).send({error: "Invalid dispatch request."});
      if (asOf !== undefined && !validIsoDate(asOf))
        return reply.code(400).send({error: "Invalid reminder dispatch date."});
      return notifications.dispatch({test: Boolean(test), asOf}, request.userUid);
    });
  }

  app.post("/v1/ai/analyze", {onRequest: owner, bodyLimit: 12_000}, async (request, reply) => {
    if (!analyze) return reply.code(503).send({error: "Cloud analysis is disabled."});
    const {runId, ...summary} = request.body ?? {};
    if ((runId !== undefined && (typeof runId !== "string" || !revision.test(runId))) || !validateAnalysis(summary))
      return reply.code(400).send({error: "Invalid analysis summary."});
    if (!request.body.spending.length && !request.body.obligations.length) return {results: filterAnalysis({spending: [], obligations: []}, request.body)};
    const reserved = await reserveAnalysis(runId, request.userUid);
    if (reserved === null) return reply.code(409).send({error: "This analysis was already submitted."});
    if (!reserved) return reply.code(429).send({error: "The five-analysis daily limit has been reached."});
    try {
      const result = await withWorkerSignal(reply, signal => analyze(summary, runId, signal, request.userUid));
      return {results: filterAnalysis(result, summary)};
    } catch (error) {
      if (error?.code === "ATLAS_AI_REPLAY") return reply.code(409).send({error: "This analysis was already submitted."});
      if (error?.code === "ATLAS_AI_TIMEOUT") return reply.code(504).send({error: "The AI service timed out."});
      if (error?.code === "ATLAS_AI_LIMIT") return reply.code(429).send({error: "The monthly AI budget limit has been reached."});
      return reply.code(502).send({error: "The AI service could not complete this request."});
    }
  });
}
