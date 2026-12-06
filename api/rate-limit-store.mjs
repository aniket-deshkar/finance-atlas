import {createHmac} from "node:crypto";

const collection = "atlasRateLimits";
const secretPattern = /^[A-Za-z0-9_-]{43}$/;

export function decodeRateLimitSecret(value) {
  if (typeof value !== "string" || !secretPattern.test(value)) throw new Error("Configure a 256-bit rate-limit secret.");
  const secret = Buffer.from(value, "base64url");
  if (secret.length !== 32 || secret.toString("base64url") !== value) throw new Error("Configure a 256-bit rate-limit secret.");
  return secret;
}

export function createFirestoreRateLimitStore({db, secret, now = Date.now}) {
  if (!db || typeof db.collection !== "function" || typeof db.runTransaction !== "function")
    throw new Error("Configure the shared rate-limit database.");
  const hmacKey = Buffer.isBuffer(secret) ? secret : decodeRateLimitSecret(secret);
  if (hmacKey.length !== 32) throw new Error("Configure a 256-bit rate-limit secret.");

  return class FirestoreRateLimitStore {
    incr(key, callback, timeWindow) {
      try {
        const currentTime = now();
        if (typeof key !== "string" || !Number.isSafeInteger(timeWindow) || timeWindow <= 0 || !Number.isFinite(currentTime)) {
          callback(unavailable());
          return;
        }
        const windowStart = Math.floor(currentTime / timeWindow) * timeWindow;
        const windowEnd = windowStart + timeWindow;
        const id = createHmac("sha256", hmacKey).update(`${key}\0${windowStart}`).digest("hex");
        const reference = db.collection(collection).doc(id);
        db.runTransaction(async transaction => {
          const prior = await transaction.get(reference);
          const count = (prior.exists ? prior.get("count") : 0) + 1;
          transaction.set(reference, {
            count,
            resetAt: new Date(windowEnd),
            expiresAt: new Date(windowEnd + timeWindow)
          });
          return {current: count, ttl: Math.max(1, windowEnd - currentTime)};
        }).then(result => callback(null, result), () => callback(unavailable()));
      } catch {
        callback(unavailable());
      }
    }

    child() { return this; }
  };
}

function unavailable() {
  return Object.assign(new Error("Shared rate-limit storage is unavailable."), {
    statusCode: 503,
    code: "ATLAS_RATE_LIMIT_STORE_UNAVAILABLE"
  });
}
