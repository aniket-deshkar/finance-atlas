const DEFAULT_VISION_MONTHLY_CAP = 900; // Buffer under 1,000 free units/month
const DEFAULT_NL_MONTHLY_CAP = 4500;    // Buffer under 5,000 free units/month

function monthId() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
}

function createFirestoreQuota(db, projectScope) {
  return async (kind, units, cap) => {
    const month = monthId();
    const ref = db.collection("atlasIntelligenceUsage").doc(projectScope).collection("months").doc(month);
    return db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const current = Number(snap.get(kind) ?? 0);
      if (current + units > cap) return {allowed: false, used: current, remaining: Math.max(0, cap - current)};
      const next = current + units;
      tx.set(ref, {[kind]: next, updatedAt: new Date().toISOString()}, {merge: true});
      return {allowed: true, used: next, remaining: Math.max(0, cap - next)};
    });
  };
}

export function createCloudIntelligence({
  db,
  projectScope,
  consumeQuota,
  getAccessToken,
  fetcher = fetch,
  visionCap = DEFAULT_VISION_MONTHLY_CAP,
  nlCap = DEFAULT_NL_MONTHLY_CAP,
}) {
  const reserve = consumeQuota || createFirestoreQuota(db, projectScope);

  return {
    async ocrReceipt({imageBase64}, signal) {
      const quota = await reserve("visionUnits", 1, visionCap);
      if (!quota.allowed) {
        return {status: 429, body: {error: `Monthly free-tier Cloud Vision cap (${visionCap} receipts) reached.`}};
      }
      const token = await getAccessToken();
      const response = await fetcher("https://vision.googleapis.com/v1/images:annotate", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requests: [{
            image: {content: imageBase64},
            features: [{type: "DOCUMENT_TEXT_DETECTION"}],
            imageContext: {languageHints: ["en"]},
          }],
        }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => null);
        return {status: 502, body: {error: err?.error?.message || `Cloud Vision returned HTTP ${response.status}.`}};
      }
      const payload = await response.json().catch(() => null);
      const first = payload?.responses?.[0];
      if (first?.error?.message) {
        return {status: 502, body: {error: first.error.message}};
      }
      const text = String(first?.fullTextAnnotation?.text || first?.textAnnotations?.[0]?.description || "").trim().slice(0, 6000);
      const pages = first?.fullTextAnnotation?.pages || [];
      const confValues = pages.map(p => p.confidence).filter(c => typeof c === "number" && Number.isFinite(c));
      const confidence = confValues.length ? Number((confValues.reduce((a, b) => a + b, 0) / confValues.length).toFixed(2)) : null;
      return {
        status: 200,
        body: {
          text,
          confidence,
          remainingFreeUnits: quota.remaining,
        },
      };
    },

    async analyzeText({text}, signal) {
      const units = Math.max(1, Math.ceil(Buffer.byteLength(text, "utf8") / 1000));
      const quota = await reserve("nlUnits", units, nlCap);
      if (!quota.allowed) {
        return {status: 429, body: {error: `Monthly free-tier Cloud Natural Language cap (${nlCap} units) reached.`}};
      }
      const token = await getAccessToken();
      const response = await fetcher("https://language.googleapis.com/v1/documents:analyzeEntities", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          document: {type: "PLAIN_TEXT", content: text},
          encodingType: "UTF8",
        }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => null);
        return {status: 502, body: {error: err?.error?.message || `Cloud Natural Language returned HTTP ${response.status}.`}};
      }
      const payload = await response.json().catch(() => null);
      const rawEntities = Array.isArray(payload?.entities) ? payload.entities : [];
      const entities = rawEntities.slice(0, 15).map(e => ({
        name: String(e.name || "").trim().slice(0, 120),
        type: String(e.type || "OTHER"),
        salience: typeof e.salience === "number" ? Number(e.salience.toFixed(3)) : 0,
      })).filter(e => e.name);

      const organizations = entities.filter(e => e.type === "ORGANIZATION").map(e => e.name);
      const locations = entities.filter(e => e.type === "LOCATION").map(e => e.name);
      const people = entities.filter(e => e.type === "PERSON").map(e => e.name);
      const prices = entities.filter(e => e.type === "PRICE").map(e => e.name);

      return {
        status: 200,
        body: {
          entities,
          organizations,
          locations,
          people,
          prices,
          suggestedMerchant: organizations[0] || "",
          suggestedCity: locations[0] || "",
          suggestedPerson: people[0] || "",
          remainingFreeUnits: quota.remaining,
        },
      };
    },
  };
}

export function registerCloudIntelligence(app, owner, intelligence) {
  if (intelligence?.ocrReceipt) {
    app.post("/v1/ocr/receipt", {
      onRequest: owner,
      bodyLimit: 5_500_000,
      config: {rateLimit: {max: 12, timeWindow: "1 minute"}},
    }, async (request, reply) => {
      const body = request.body;
      const raw = typeof body?.imageBase64 === "string" ? body.imageBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").trim() : "";
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          Object.keys(body).some(k => !["imageBase64", "mimeType"].includes(k)) ||
          !raw || raw.length > 5_000_000 || !/^[A-Za-z0-9+/=]+$/.test(raw)) {
        return reply.code(400).send({error: "Upload a valid base64 receipt image (up to ~3.5 MB)."});
      }
      const res = await intelligence.ocrReceipt({imageBase64: raw}, request.raw?.signal ?? AbortSignal.timeout(25_000));
      return reply.code(res.status).send(res.body);
    });
  }

  if (intelligence?.analyzeText) {
    app.post("/v1/nl/analyze", {
      onRequest: owner,
      bodyLimit: 8_192,
      config: {rateLimit: {max: 20, timeWindow: "1 minute"}},
    }, async (request, reply) => {
      const body = request.body;
      const text = typeof body?.text === "string" ? body.text.trim() : "";
      const unscrubbed = /(?:https?:\/\/|www\.)/i.test(text) || /\b(?:otp|one[- ]time\s+(?:password|passcode)|upi\s+pin|cvv|mpin)\b/i.test(text);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          Object.keys(body).some(k => k !== "text") ||
          !text || text.length > 1500 || unscrubbed) {
        return reply.code(400).send({error: "Provide clean transaction/receipt text (max 1500 chars, no URLs or OTPs)."});
      }
      const res = await intelligence.analyzeText({text}, request.raw?.signal ?? AbortSignal.timeout(20_000));
      return reply.code(res.status).send(res.body);
    });
  }
}
