import { initializeApp } from "firebase-admin/app";
import { getAppCheck } from "firebase-admin/app-check";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { Storage } from "@google-cloud/storage";
import { GoogleAuth } from "google-auth-library";
import { randomUUID } from "node:crypto";
import { createFirestoreRateLimitStore } from "./rate-limit-store.mjs";
import { createApi, resolveUpdate } from "./app.mjs";
import { createCloud } from "./cloud-store.mjs";
import {workerFailure} from "./worker-request.mjs";
import { assistantCatalog, createUsage } from "./assistant.mjs";
import { createCloudIntelligence } from "./cloud-intelligence.mjs";

const ownerUid = process.env.ATLAS_OWNER_UID || "*";
const allowAnyUser = process.env.ATLAS_MULTI_USER === "true" || ownerUid === "*";
const allowedUidList = (process.env.ATLAS_ALLOWED_UIDS || "")
  .split(",")
  .map(s => s.trim())
  .filter(uid => /^[A-Za-z0-9_-]{1,128}$/.test(uid));
const allowedUids = allowedUidList.length ? new Set(allowedUidList) : null;
const configuredEmails = (process.env.ATLAS_ALLOWED_EMAILS || "")
  .split(",")
  .map(s => s.trim().toLowerCase())
  .filter(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
const allowedEmails = configuredEmails.length ? new Set(configuredEmails) : null;
const projectId = process.env.ATLAS_FIREBASE_PROJECT;
if (!allowAnyUser && !allowedUids && !allowedEmails && !/^[A-Za-z0-9_-]{1,128}$/.test(ownerUid))
  throw new Error("Configure ATLAS_OWNER_UID, ATLAS_ALLOWED_UIDS, ATLAS_ALLOWED_EMAILS, or ATLAS_MULTI_USER=true.");
if (!projectId)
  throw new Error("ATLAS_FIREBASE_PROJECT is required.");
if (process.env.K_SERVICE && (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST))
  throw new Error("Firebase emulators are only supported outside Cloud Run.");

const firebase = initializeApp({projectId});
const requireAppCheck = process.env.ATLAS_REQUIRE_APP_CHECK === "true";
const appCheck = requireAppCheck ? getAppCheck(firebase) : null;
const db = getFirestore(firebase);
const rateLimitStore = createFirestoreRateLimitStore({db, secret: process.env.ATLAS_RATE_LIMIT_SECRET});
const vaultRef = uid => db.collection("atlasVaults").doc(uid || ownerUid);
const storage = {
  async read(uid) {
    const document = await vaultRef(uid).get();
    return document.exists ? document.get("envelope") : null;
  },
  put(update, uid) {
    const ref = vaultRef(uid);
    return db.runTransaction(async tx => {
      const document = await tx.get(ref);
      const result = resolveUpdate(document.get("envelope"), update);
      if (result.status === "saved") tx.set(ref, {envelope: update.envelope});
      return result;
    });
  }
};
const auth = getAuth(firebase);
const release = process.env.ATLAS_RELEASE_SHA;
if (release && !/^[a-f0-9]{40}$/.test(release)) throw Error("Invalid release revision.");
const worker = process.env.ATLAS_AGENT_URL;
if (worker && !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/.test(worker))
  throw Error("Set ATLAS_AGENT_URL to the HTTPS Cloud Run service origin.");
const client = worker ? await new GoogleAuth().getIdTokenClient(worker) : null;
const catalog = assistantCatalog(JSON.parse(process.env.ATLAS_CHAT_MODELS || "{}"));
const maxSpend = Number(process.env.ATLAS_AI_MONTHLY_USD_MICROS || "5000000");
if (!Number.isSafeInteger(maxSpend) || maxSpend < 0) throw Error("Invalid AI monthly budget.");
const projectScope = "project-" + projectId;
const usage = createUsage(db, projectScope, maxSpend);
const cloudAi = process.env.ATLAS_ENABLE_AI === "true" && client;
const analysisModel = catalog.find(model => model.enabled && model.provider === "Vertex AI" && model.id === process.env.ATLAS_ANALYSIS_MODEL);
const messaging = getMessaging(firebase);
const cloud = process.env.ATLAS_SYNC_BUCKET ? createCloud({
  db, ownerUid, projectScope, bucket: new Storage({projectId}).bucket(process.env.ATLAS_SYNC_BUCKET),
  mintToken: uid => auth.createCustomToken(uid || ownerUid),
  sendMulticast: async (tokens, payload) => messaging.sendEachForMulticast({
    tokens,
    notification: {title: payload.title, body: payload.body},
    data: {url: payload.link || "/#/daily-hub", tag: payload.tag || "finance-atlas-reminder"},
    webpush: {
      notification: {title: payload.title, body: payload.body, tag: payload.tag || "finance-atlas-reminder"},
      fcmOptions: {link: payload.link || "/#/daily-hub"},
    },
  }),
  analyze: cloudAi && analysisModel ? async (summary, runId, signal, uid) => {
    const estimate = Math.ceil((Buffer.byteLength(JSON.stringify(summary)) + 4000) * 2 * analysisModel.input + 1500 * analysisModel.output);
    const run = {id: runId ?? randomUUID(), model: analysisModel.id, reasoning: "Worker default", estimate, kind: "analysis"};
    const month = await usage.reserve(run, uid);
    if (month === null) throw Object.assign(Error("Duplicate analysis."), {code: "ATLAS_AI_REPLAY"});
    if (!month) throw Object.assign(Error("AI budget limit reached."), {code: "ATLAS_AI_LIMIT"});
    let status = "failed";
    try {
      const response = await client.request({
        url: worker + "/analyze", method: "POST", data: summary, signal, timeout: 48_000, retry: false,
        headers: {"x-atlas-model": analysisModel.id, "x-atlas-location": analysisModel.location}
      });
      signal.throwIfAborted();
      status = "complete";
      return response.data;
    } catch (error) {
      status = workerFailure(error, signal);
      if (status === "timeout") throw Object.assign(Error("Analysis timed out."), {code: "ATLAS_AI_TIMEOUT"});
      throw error;
    } finally {
      await usage.finish(run, month, {status, cost: null}, uid);
    }
  } : null
}) : undefined;
const invokeWorker = path => async (input, signal) => (await client.request({
  url: worker + path, data: input, method: "POST", timeout: 48_000, retry: false, signal
})).data;
const assistant = cloudAi ? {
  catalog, usage, invoke: invokeWorker("/chat"), classifyMail: invokeWorker("/classify-mail"),
  research: process.env.ATLAS_POLICY_MODEL ? {model: process.env.ATLAS_POLICY_MODEL, invoke: invokeWorker("/policy")} : undefined,
  publicSearch: {model: process.env.ATLAS_PUBLIC_SEARCH_MODEL || process.env.ATLAS_POLICY_MODEL || "gemini-3.1-flash-lite",
    invoke: invokeWorker("/public-search")},
  webResearch: {model: process.env.ATLAS_PUBLIC_SEARCH_MODEL || process.env.ATLAS_POLICY_MODEL || "gemini-3.1-flash-lite",
    invoke: invokeWorker("/web-research")}
} : undefined;
const market = cloud ? {dhanToken: process.env.ATLAS_DHAN_DATA_TOKEN} : undefined;
const intelligenceAuth = new GoogleAuth({scopes: ["https://www.googleapis.com/auth/cloud-platform"]});
const intelligence = createCloudIntelligence({
  db,
  projectScope,
  getAccessToken: async () => {
    const authClient = await intelligenceAuth.getClient();
    const tokenRes = await authClient.getAccessToken();
    const token = typeof tokenRes === "string" ? tokenRes : tokenRes?.token;
    if (!token) throw Error("Could not obtain GCP access token.");
    return token;
  },
});
const allowedOrigins = [
  `https://${projectId}.web.app`,
  `https://${projectId}.firebaseapp.com`,
  ...(process.env.ATLAS_ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean)
];
const app = await createApi({
  ownerUid, allowedUids, allowedEmails, allowAnyUser,
  verifyToken: token => auth.verifyIdToken(token, true),
  verifyAppCheck: appCheck ? token => appCheck.verifyToken(token) : undefined,
  requireAppCheck,
  configFlags: {multiUser: allowAnyUser},
  storage, cloud, assistant, market, intelligence,
  rateLimitStore,
  releaseRevision: release,
  allowedOrigins,
  auditLog: process.env.ATLAS_HTTP_LOGGING === "true" ? event => process.stdout.write(JSON.stringify(event) + "\n") : undefined
});
await app.listen({host: "0.0.0.0", port: Number(process.env.PORT || 8080)});
