import Fastify from "fastify";
import {randomUUID} from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import {registerCloudRoutes} from "./cloud-routes.mjs";
import {registerAssistant} from "./assistant.mjs";
import {registerMarket} from "./market.mjs";
import {registerCloudIntelligence} from "./cloud-intelligence.mjs";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function validBase64(text, minimum, maximum) {
  if (typeof text !== "string" || text.length > Math.ceil(maximum / 3) * 4) return false;
  const buffer = Buffer.from(text, "base64");
  return buffer.length >= minimum && buffer.length <= maximum && buffer.toString("base64") === text;
}

function parseUpdate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { expectedRevision, envelope } = body;
  if (expectedRevision !== null && (typeof expectedRevision !== "string" || !uuid.test(expectedRevision))) return null;
  if (!envelope || envelope.version !== 1 || typeof envelope.revision !== "string" || !uuid.test(envelope.revision) ||
      !validBase64(envelope.salt, 16, 16) || !validBase64(envelope.iv, 12, 12) ||
      !validBase64(envelope.ciphertext, 17, 512 * 1024)) return null;
  if (Object.keys(body).length !== 2 || Object.keys(envelope).length !== 5) return null;
  const {version, revision, salt, iv, ciphertext} = envelope;
  return { expectedRevision, envelope: {version, revision, salt, iv, ciphertext} };
}

export async function createApi({ ownerUid, allowedUids, allowedEmails, allowAnyUser = false, verifyToken, verifyAppCheck, requireAppCheck = false, configFlags = {}, storage, cloud, assistant, market, intelligence, rateLimitEnabled = true, rateLimitStore, auditLog, releaseRevision, allowedOrigins = [] }) {
  if ((!allowAnyUser && !ownerUid && !allowedUids?.size && !allowedEmails?.size) || !verifyToken || !storage) throw new Error("Configure the owner identity and encrypted vault store.");
  if (rateLimitEnabled && !rateLimitStore) throw new Error("Configure the shared API rate-limit store.");
  const app = Fastify({bodyLimit: 710_000, requestTimeout: 40_000, logger: false, requestIdHeader: false, genReqId: () => randomUUID()});
  if (rateLimitEnabled) await app.register(rateLimit, {
    max: 90,
    timeWindow: "1 minute",
    store: rateLimitStore,
    skipOnError: false,
    keyGenerator: request => `${request.ip}\0${request.routeOptions.url || "unmatched"}`
  });
  const corsOrigins = new Set([
    "http://tauri.localhost", "https://tauri.localhost", "tauri://localhost",
    ...allowedOrigins.filter(item => typeof item === "string" && /^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(item))
  ]);
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("X-Frame-Options", "DENY");
    reply.header("X-Request-Id", request.id);
    const origin = request.headers.origin;
    if ((cloud || assistant || market) && origin && corsOrigins.has(origin)) {
      reply.header("Access-Control-Allow-Origin", origin).header("Vary", "Origin");
      if (request.method === "OPTIONS") {
        return reply.header("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE, OPTIONS")
          .header("Access-Control-Allow-Headers", "authorization, content-type, x-atlas-base, x-atlas-salt, x-atlas-iv, x-firebase-appcheck")
          .code(204).send();
      }
    }
  });
  if (auditLog) app.addHook("onResponse", async (request, reply) => {
    auditLog({
      severity: reply.statusCode >= 500 ? "ERROR" : reply.statusCode >= 400 ? "WARNING" : "INFO",
      event: "atlas.http", requestId: request.id, method: request.method, route: request.routeOptions.url || "unmatched",
      status: reply.statusCode, durationMs: Math.round(reply.elapsedTime)
    });
  });
  if (cloud || assistant || market) app.options("/v1/*", async (_request, reply) => reply.code(403).send());
  const health = async () => ({status: "ok", ...(releaseRevision ? {revision: releaseRevision} : {})});
  app.get("/health", {config: {rateLimit: false}}, health);
  app.get("/healthz", {config: {rateLimit: false}}, health);
  app.get("/v1/config", {config: {rateLimit: false}}, async () => ({
    ok: true,
    ...(releaseRevision ? {revision: releaseRevision} : {}),
    features: {
      ai: Boolean(assistant),
      market: Boolean(market),
      sync: Boolean(cloud?.sync),
      recovery: Boolean(cloud?.recovery),
      pairing: Boolean(cloud?.pairing),
      push: Boolean(cloud?.notifications?.pushEnabled),
      vision: Boolean(intelligence?.ocrReceipt),
      nl: Boolean(intelligence?.analyzeText),
      appCheckRequired: Boolean(requireAppCheck && verifyAppCheck),
      ...configFlags,
    },
  }));

  async function owner(request, reply) {
    const match = /^Bearer ([A-Za-z0-9_.-]{20,8192})$/.exec(request.headers.authorization ?? "");
    if (!match) return reply.code(401).send({error: "Sign in to access the vault."});
    let identity;
    try { identity = await verifyToken(match[1]); }
    catch { return reply.code(401).send({error: "Sign in again to access the vault."}); }
    if (!allowAnyUser && !allowedUids?.size && !allowedEmails?.size && ownerUid === "unassigned") {
      return reply.code(403).send({code: "owner_not_configured", error: "Vault access is restricted."});
    }
    const uid = typeof identity?.uid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(identity.uid) ? identity.uid : "";
    if (!uid) return reply.code(403).send({error: "Vault access is restricted."});
    if (!allowAnyUser) {
      const emailAllowed = Boolean(
        allowedEmails?.size &&
        identity?.email_verified === true &&
        typeof identity?.email === "string" &&
        allowedEmails.has(identity.email.trim().toLowerCase())
      );
      const uidAllowed = Boolean(allowedUids?.size && allowedUids.has(uid));
      const ownerMatches = ownerUid !== "*" && ownerUid !== "unassigned" && uid === ownerUid;
      if (allowedUids?.size || allowedEmails?.size) {
        if (!uidAllowed && !emailAllowed && !ownerMatches) return reply.code(403).send({error: "Vault access is restricted."});
      } else if (!ownerMatches) {
        return reply.code(403).send({error: "Vault access is restricted."});
      }
    }
    if (requireAppCheck && verifyAppCheck) {
      const token = typeof request.headers["x-firebase-appcheck"] === "string" ? request.headers["x-firebase-appcheck"].trim() : "";
      if (!token) return reply.code(401).send({code: "app_check_required", error: "App Check verification is required."});
      try { await verifyAppCheck(token); }
      catch { return reply.code(401).send({code: "app_check_invalid", error: "App Check verification failed."}); }
    }
    request.userUid = uid;
  }

  if (assistant) registerAssistant(app, owner, assistant);
  else app.get("/v1/ai/models", {onRequest: owner}, async () => ({enabled: false, models: [], research: false}));
  if (market) registerMarket(app, owner, market);
  if (intelligence) registerCloudIntelligence(app, owner, intelligence);
  if (cloud) registerCloudRoutes(app, owner, cloud);
  else {
    app.get("/v1/vault", {onRequest: owner}, async (request, reply) => {
      const envelope = await storage.read(request.userUid);
      if (!envelope) return reply.code(404).send({error: "No encrypted snapshot has been uploaded."});
      return envelope;
    });

    app.put("/v1/vault", {onRequest: owner}, async (request, reply) => {
      const update = parseUpdate(request.body);
      if (!update) return reply.code(400).send({error: "Upload a valid encrypted snapshot within the size limit."});
      const result = await storage.put(update, request.userUid);
      if (result.status === "conflict") return reply.code(409).send({error: "The cloud snapshot changed.", revision: result.revision});
      return {revision: result.revision, replayed: result.status === "replay"};
    });
  }

  app.setErrorHandler((error, _request, reply) => {
    const status = error.code === "ATLAS_RATE_LIMIT_STORE_UNAVAILABLE" ? 503
      : error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    reply.code(status).send({error: status === 500 || status === 503 ? "Vault service unavailable." : "The request could not be accepted."});
  });
  return app;
}

export function resolveUpdate(existing, update) {
  const revision = existing?.revision ?? null;
  if (existing && revision === update.envelope.revision) {
    const same = ["version", "salt", "iv", "ciphertext"].every(key => existing[key] === update.envelope[key]);
    return {status: same ? "replay" : "conflict", revision};
  }
  if (revision !== update.expectedRevision) return {status: "conflict", revision};
  return {status: "saved", revision: update.envelope.revision};
}
