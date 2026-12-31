import {validIsoDate} from "./cloud-routes.mjs";
import {isIP} from "node:net";
import {withWorkerSignal, workerFailure} from "./worker-request.mjs";
import {registerAgUi} from "./ag-ui.mjs";

const availableModels = [
  {id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite", provider: "Vertex AI", levels: ["minimal", "low", "medium", "high"], fallback: "low"},
  {id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider: "Vertex AI", levels: ["low", "medium", "high", "xhigh"], fallback: "low"},
  {id: "gemini-4-carbon", label: "Gemini 4 Carbon", provider: "Vertex AI", levels: ["low", "medium", "high"], fallback: "low"},
  {id: "gpt-6-luna", label: "GPT-6 Luna", provider: "OpenAI via Google Model Garden", levels: ["low", "medium", "high"],
    fallback: "low", endpoint: "global", unavailable: "Google Cloud private preview. Requires project capacity."},
  {id: "gpt-6.1-terra", label: "GPT-6.1 Terra", provider: "OpenAI via Google Model Garden", levels: ["low", "medium", "high"],
    fallback: "low", endpoint: "global", unavailable: "Google Cloud private preview. Requires project capacity."},
  {id: "gpt-oss-120b-maas", label: "GPT-OSS 120B", provider: "OpenAI via Google Model Garden", levels: ["low", "medium", "high"],
    fallback: "low", endpoint: "global", processing: "United States"}
];
const ref = /^[a-z][a-z0-9-]{0,65}$/;
const requestId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maximum = 768;
const publicTopics = new Set(["trip-savings", "emergency-fund", "cash-savings", "deposit-protection", "budgeting"]);
const knownFields = new Set(["income", "spending", "savings", "liquidBalance", "cardOutstanding", "cashOutflow", "expectedOutflow", "projected", "due", "count",
  "fundingNeeded", "shortfall", "budgeted", "invested", "marketValue", "valuedCount", "linkedCosts", "salary", "interest", "tds", "estimatedTaxOld", "estimatedTaxNew", "debit", "credit",
  "netWorth", "knownDebt", "missingDebtCount", "unpricedHoldingCount"]);
const regions = /^[a-z0-9-]{1,45}$/;

// Search results are untrusted. Do not turn local-network or credential-bearing
// URLs into clickable links in the finance workspace.
export function publicSource(source) {
  if (typeof source?.title !== "string" || !source.title.trim() || source.title.length > 300 ||
      typeof source.url !== "string" || source.url.length > 2048) return false;
  try {
    const url = new URL(source.url);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    return url.protocol === "https:" && !url.username && !url.password && !isIP(host.replace(/^\[|\]$/g, "")) &&
      host !== "localhost" && !host.endsWith(".localhost") && !host.endsWith(".local") && host.includes(".");
  } catch {return false;}
}

export function assistantCatalog(config) {
  return availableModels.map(({id, label, provider, levels, fallback, endpoint, processing, unavailable}) => {
    const spec = Object.hasOwn(config, id) ? config[id] : null;
    const enabled = Boolean(spec && typeof spec.location === "string" && regions.test(spec.location) && (!endpoint || spec.location === endpoint) &&
      [spec.input, spec.output].every(value => Number.isFinite(value) && value > 0));
    return {id, label, provider, levels, fallback, enabled, unavailable: enabled ? undefined : unavailable ?? "Not enabled in this deployment.",
      ...(enabled ? {input: spec.input, output: spec.output, location: spec.location, processing, pricingDate: spec.pricingDate || ""} : {})};
  });
}

export function validateChat(body, catalog) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["id", "model", "reasoning", "question", "context", "history"].includes(key))) return null;
  const {id, reasoning, question, context, history} = body;
  const model = catalog.find(item => item.id === body.model && item.enabled);
  if (typeof id !== "string" || !requestId.test(id) || !model?.levels.includes(reasoning) || typeof question !== "string" || !question.trim() || question.length > 1600 ||
      !Array.isArray(context) || context.length > 6 || !Array.isArray(history) || history.length > 4) return null;
  for (const item of context) {
    if (!item || Object.keys(item).some(key => !["ref", "start", "end", "asOf", "values"].includes(key)) || typeof item.ref !== "string" || !ref.test(item.ref) ||
        ![item.start, item.end].every(validIsoDate) || item.start > item.end ||
        (Object.hasOwn(item, "asOf") && !validIsoDate(item.asOf)) ||
        !item.values || Array.isArray(item.values) || typeof item.values !== "object" ||
        Object.keys(item.values).length > 24 ||
        !Object.entries(item.values).every(([name, value]) => knownFields.has(name) && Number.isSafeInteger(value) && Math.abs(value) <= 1e13)) return null;
  }
  for (const item of history) {
    if (!item || Object.keys(item).some(key => !["role", "text"].includes(key)) ||
        !["user", "assistant"].includes(item.role) || typeof item.text !== "string" || item.text.length > 1000) return null;
  }
  if (new Set(context.map(item => item.ref)).size !== context.length) return null;
  return {id, model, reasoning, question: question.trim(), context, history};
}

const usdMicros = (input, output, model) => Math.ceil(input * model.input + output * model.output);
export function estimateRun(body) {
  return usdMicros((Buffer.byteLength(JSON.stringify([body.question, body.context, body.history])) + 1200) * 3, maximum * 3, body.model);
}

export function createUsage(db, defaultUid, monthlyLimit, {perUser = false} = {}) {
  const userRoot = uid => db.collection("atlasAiUsage").doc(perUser && uid ? uid : defaultUid);
  const monthId = () => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit"}).format(new Date());
  return {
    read: async uid => {
      const root = userRoot(uid);
      const month = monthId(), budget = await root.collection("months").doc(month).get();
      const records = await root.collection("runs").where("month", "==", month).limit(500).get();
      return {month, limit: monthlyLimit, used: budget.get("total") ?? 0, runs: records.docs.map(doc => doc.data()).sort((a, b) => b.at.localeCompare(a.at))};
    },
    reserve(data, uid) {
      return db.runTransaction(async tx => {
        const root = userRoot(uid);
        const month = monthId(), budget = root.collection("months").doc(month), run = root.collection("runs").doc(data.id);
        const [prior, totals] = await Promise.all([tx.get(run), tx.get(budget)]);
        if (prior.exists) return null;
        const total = totals.get("total") ?? 0, count = totals.get("count") ?? 0;
        if (total + data.estimate > monthlyLimit || count >= 500) return false;
        tx.set(budget, {total: total + data.estimate, count: count + 1});
        tx.create(run, {...data, month, at: new Date().toISOString(), status: "pending"});
        return month;
      });
    },
    finish(data, month, result, uid) {
      return db.runTransaction(async tx => {
        const root = userRoot(uid);
        const budget = root.collection("months").doc(month), run = root.collection("runs").doc(data.id);
        const [prior, totals] = await Promise.all([tx.get(run), tx.get(budget)]);
        if (prior.get("status") !== "pending") return;
        tx.update(run, result);
        if (result.cost !== null) {
          tx.update(budget, {total: Math.max(0, (totals.get("total") ?? 0) - data.estimate + result.cost)});
        } else if (result.status === "failed") {
          tx.update(budget, {
            total: Math.max(0, (totals.get("total") ?? 0) - data.estimate),
            count: Math.max(0, (totals.get("count") ?? 1) - 1)
          });
        }
      });
    }
  };
}

export function registerAssistant(app, owner, {catalog, usage, invoke, classifyMail, research, publicSearch, webResearch}) {
  registerAgUi(app, owner, catalog, runChat);
  const searchModel = catalog.find(model => model.id === publicSearch?.model && model.enabled && model.provider === "Vertex AI");
  const webResearchModel = catalog.find(model => model.id === (webResearch?.model || publicSearch?.model) && model.enabled && model.provider === "Vertex AI");
  app.get("/v1/ai/models", {onRequest: owner}, async () => ({enabled: true, models: catalog, maxOutput: maximum, research: Boolean(research), publicSearch: Boolean(searchModel), webResearch: Boolean(webResearchModel)}));
  app.get("/v1/ai/usage", {onRequest: owner}, async request => usage.read(request.userUid));
  app.post("/v1/ai/chat", {onRequest: owner, bodyLimit: 18_000}, async (request, reply) => {
    const result = await withWorkerSignal(reply, signal => runChat(request.body, signal, request.userUid));
    return reply.code(result.status).send(result.body);
  });

  if (classifyMail) app.post("/v1/ai/classify-mail", {onRequest: owner, bodyLimit: 12_000}, async (request, reply) => {
    const body = request.body;
    const validCategories = value => Array.isArray(value) && value.length <= 60 && value.every(c => typeof c === "string" && c.trim().length > 0 && c.length <= 60);
    const validAccounts = Array.isArray(body?.accounts) ? body.accounts : [];
    const accountsOk = validAccounts.length <= 25 && validAccounts.every(a =>
      a && typeof a === "object" && !Array.isArray(a) &&
      typeof a.id === "string" && a.id.trim().length > 0 && a.id.length <= 120 &&
      typeof a.name === "string" && a.name.trim().length > 0 && a.name.length <= 100 &&
      ["bank", "cash", "credit"].includes(a.type));
    const snippet = typeof body?.snippet === "string" ? body.snippet.trim() : "";
    const unscrubbed = /(?:https?:\/\/|www\.)/i.test(snippet) || /\b(?:otp|one[- ]time\s+(?:password|passcode)|upi\s+pin)\b/i.test(snippet);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(k => !["id", "model", "snippet", "categories", "accounts"].includes(k)) ||
        typeof body.id !== "string" || !requestId.test(body.id) ||
        !snippet || snippet.length > 1200 || unscrubbed ||
        !body.categories || typeof body.categories !== "object" || Array.isArray(body.categories) ||
        !validCategories(body.categories.expense) || !validCategories(body.categories.income) ||
        !accountsOk) {
      return reply.code(400).send({error: "Provide a scrubbed email snippet and valid categories."});
    }
    const preferred = [body.model, "gemini-3.1-flash-lite", "gemini-4-hydrogen"]
      .map(id => typeof id === "string" && catalog.find(item => item.enabled && item.id === id))
      .find(Boolean) || catalog.find(item => item.enabled);
    if (!preferred) return reply.code(503).send({error: "Mail classification model is unavailable."});
    const metadata = {
      id: body.id,
      model: preferred.id,
      reasoning: preferred.fallback,
      estimate: usdMicros((Buffer.byteLength(snippet) + 900) * 2, 240, preferred),
      kind: "classify-mail",
    };
    const month = await usage.reserve(metadata, request.userUid);
    if (month === null) return reply.code(409).send({error: "This mail classification was already submitted."});
    if (!month) return reply.code(429).send({error: "The AI budget limit has been reached."});
    let outcome = {status: "failed", cost: null};
    let failure = "failed";
    try {
      const result = await withWorkerSignal(reply, async signal => {
        try {
          return await classifyMail({
            id: body.id,
            model: preferred.id,
            location: preferred.location,
            reasoning: preferred.fallback,
            maxOutput: 256,
            snippet,
            categories: {expense: body.categories.expense, income: body.categories.income},
            accounts: validAccounts.map(({id, name, type}) => ({id, name, type})),
          }, signal);
        } catch (error) {
          failure = workerFailure(error, signal);
          throw error;
        }
      });
      const cls = result?.classification;
      const verdicts = new Set(["transaction", "irrelevant", "needs_clarification"]);
      const types = new Set(["expense", "income", "refund", "transfer", "cardPayment", ""]);
      const allowedCats = new Set([...body.categories.expense, ...body.categories.income]);
      const allowedAccts = new Set(validAccounts.map(a => a.id));
      if (!cls || typeof cls !== "object" || !verdicts.has(cls.verdict) || !types.has(cls.type)) {
        throw Error("Invalid classification result.");
      }
      const clean = {
        verdict: cls.verdict,
        type: cls.type,
        merchant: typeof cls.merchant === "string" ? cls.merchant.trim().slice(0, 80) : "",
        category: typeof cls.category === "string" && allowedCats.has(cls.category) ? cls.category : "",
        accountId: typeof cls.accountId === "string" && allowedAccts.has(cls.accountId) ? cls.accountId : "",
        referenceId: typeof cls.referenceId === "string" ? cls.referenceId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) : "",
        reason: typeof cls.reason === "string" ? cls.reason.trim().slice(0, 240) : "",
      };
      const tokens = result.usage;
      if (tokens && [tokens.input, tokens.output].every(v => Number.isSafeInteger(v) && v >= 0)) {
        outcome = {status: "complete", cost: usdMicros(tokens.input, tokens.output, preferred), input: tokens.input, output: tokens.output, calls: 1, search: 0};
      } else {
        outcome = {status: "complete", cost: null};
      }
      return {classification: clean, usage: {...metadata, ...outcome}};
    } catch {
      if (failure !== "failed") {
        outcome = {status: failure, cost: null};
        return reply.code(failure === "cancelled" ? 499 : 504).send({error: "Mail classification timed out."});
      }
      return reply.code(502).send({error: "Mail classification could not complete."});
    } finally {
      await usage.finish(metadata, month, outcome, request.userUid);
    }
  });

  async function runChat(body, signal, uid) {
    const fail = (status, error) => ({status, body: {error}});
    if (signal.aborted) return fail(499, "Request cancelled.");
    const validated = validateChat(body, catalog);
    const adaptivePair = new Set(["gemini-3.1-flash-lite", "gemini-4-hydrogen"]);
    let selected = validated?.model;
    if (selected && adaptivePair.has(selected.id)) {
      const complex = typeof body?.question === "string" && /\b(?:compare|plan|forecast|strategy|explain|recommend|analysis|analy[sz]e)\b/i.test(body.question);
      const preferred = complex ? ["gemini-4-hydrogen", "gemini-3.1-flash-lite"] : ["gemini-3.1-flash-lite", "gemini-4-hydrogen"];
      const adaptive = preferred.map(id => catalog.find(model => model.id === id && model.enabled)).find(Boolean);
      if (adaptive) selected = adaptive;
    }
    const reasoning = selected?.levels.includes(validated?.reasoning) ? validated.reasoning : selected?.fallback;
    const input = selected && validated && {...validated, model: selected, reasoning};
    if (!input) return fail(400, "Check the selected model, reasoning level and context.");
    const metadata = {id: input.id, model: input.model.id, reasoning: input.reasoning, estimate: estimateRun(input), kind: "chat"};
    const month = await usage.reserve(metadata, uid);
    if (month === null) return fail(409, "This request was already submitted.");
    if (!month) return fail(429, "The AI budget limit has been reached.");
    let outcome = {status: "failed", cost: null};
    try {
      signal.throwIfAborted();
      const result = await invoke({...input, model: input.model.id, location: input.model.location, maxOutput: maximum}, signal);
      signal.throwIfAborted();
      const refs = new Set(input.context.map(item => item.ref));
      if (!result || typeof result.answer !== "string" || !result.answer.trim() || result.answer.length > 25_000 ||
          !Array.isArray(result.references) || !result.references.every(value => refs.has(value))) throw Error("Invalid model result");
      const tokens = result.usage;
      if (tokens && [tokens.input, tokens.output, tokens.calls].every(value => Number.isSafeInteger(value) && value >= 0))
        outcome = {status: "complete", cost: usdMicros(tokens.input, tokens.output, input.model), input: tokens.input, output: tokens.output, calls: tokens.calls, search: 0};
      else outcome = {status: "complete", cost: null};
      return {status: 200, body: {answer: result.answer, references: result.references, usage: {...metadata, ...outcome}}};
    } catch (error) {
      const failure = workerFailure(error, signal);
      if (failure !== "failed") {
        outcome = {status: failure, cost: null};
        return fail(signal.aborted ? 499 : 504, signal.aborted ? "Request cancelled." : "The cloud assistant timed out.");
      }
      const status = error?.response?.status ?? error?.status;
      const detail = typeof error?.response?.data?.detail === "string" && /^Model unavailable \([A-Z_]+\)\.$/.test(error.response.data.detail)
        ? error.response.data.detail : "";
      const suffix = detail ? ` (${detail})` : Number.isInteger(status) ? ` (Worker HTTP ${status})` : "";
      return fail(502, `The cloud assistant could not answer${suffix}.`);
    } finally {await usage.finish(metadata, month, outcome, uid);}
  }

  if (searchModel) app.post("/v1/ai/public-search", {onRequest: owner, bodyLimit: 512}, async (request, reply) => {
    const body = request.body;
    if (!body || Object.keys(body).length !== 2 || typeof body.id !== "string" || !requestId.test(body.id) || !publicTopics.has(body.topic))
      return reply.code(400).send({error: "Choose a supported public research topic."});
    const metadata = {id: body.id, model: searchModel.id, reasoning: searchModel.fallback,
      estimate: usdMicros(2500, maximum, searchModel) + 70_000, kind: "public-search"};
    return runResearch(reply, metadata, searchModel, publicSearch.invoke, {topic: body.topic}, 8, request.userUid);
  });

  if (webResearchModel && (webResearch?.invoke || publicSearch?.invoke)) app.post("/v1/ai/web-research", {onRequest: owner, bodyLimit: 3200}, async (request, reply) => {
    const body = request.body;
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    const rawUrls = Array.isArray(body?.urls) ? body.urls : [];
    const safeUrls = rawUrls.filter(u => typeof u === "string" && publicSource({title: "URL", url: u.trim()})).map(u => u.trim());
    const hasPii = /\b(?:otp|upi\s+pin|cvv|mpin|password|aadhaar)\b/i.test(question) || /\b\d{11,18}\b/.test(question);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(k => !["id", "question", "urls"].includes(k)) ||
        typeof body.id !== "string" || !requestId.test(body.id) ||
        question.length < 2 || question.length > 600 || hasPii ||
        rawUrls.length > 3 || safeUrls.length !== rawUrls.length) {
      return reply.code(400).send({error: "Enter a public research question (without account numbers or PINs) and up to 3 public HTTPS URLs."});
    }
    const invokeWeb = webResearch?.invoke || publicSearch.invoke;
    const metadata = {id: body.id, model: webResearchModel.id, reasoning: webResearchModel.fallback,
      estimate: usdMicros(3000, maximum, webResearchModel) + 70_000, kind: "web-research"};
    return runResearch(reply, metadata, webResearchModel, invokeWeb, {question, urls: safeUrls}, 10, request.userUid);
  });

  if (research) app.post("/v1/ai/policy", {onRequest: owner, bodyLimit: 1200}, async (request, reply) => {
    const {id, insurer, product, uin} = request.body ?? {};
    const phrase = /^[\p{L}\p{N} .,&()’'/-]{2,100}$/u;
    const model = catalog.find(item => item.id === research.model && item.enabled && item.provider === "Vertex AI");
    if (!model) return reply.code(503).send({error: "The policy research model is unavailable."});
    if (typeof id !== "string" || !requestId.test(id) || [insurer, product].some(value => typeof value !== "string" || !phrase.test(value) || /\d{7}/.test(value)) ||
        typeof uin !== "string" || (uin && !/^\d{3}[A-Z]\d{3}V\d{2}\d{4}$/i.test(uin)))
      return reply.code(400).send({error: "Enter the public insurer and product name and the IRDAI UIN if available."});
    const metadata = {id, model: model.id, reasoning: model.fallback, estimate: usdMicros(2500, maximum, model) + 70_000, kind: "policy"};
    return runResearch(reply, metadata, model, research.invoke, {insurer, product, uin}, 12, request.userUid);
  });

  async function runResearch(reply, metadata, model, invoke, input, sourceLimit, uid) {
    const month = await usage.reserve(metadata, uid);
    if (month === null) return reply.code(409).send({error: "This request was already submitted."});
    if (!month) return reply.code(429).send({error: "The AI budget limit has been reached."});
    let outcome = {status: "failed", cost: null};
    try {
      const result = await withWorkerSignal(reply, async signal => {
        try {
          const response = await invoke({...input, model: model.id, location: model.location, reasoning: model.fallback, maxOutput: maximum}, signal);
          signal.throwIfAborted();
          return response;
        } catch (error) {
          outcome.status = workerFailure(error, signal);
          throw error;
        }
      });
      const tokens = result.usage;
      const sources = Array.isArray(result.sources) ? result.sources.filter(publicSource).slice(0, sourceLimit).map(({title, url}) => ({title, url})) : [];
      if (typeof result.answer !== "string" || !result.answer.trim() || result.answer.length > 12000 || !sources.length)
        throw Error("No grounded result");
      if (tokens && [tokens.input, tokens.output, tokens.search].every(value => Number.isSafeInteger(value) && value >= 0))
        outcome = {status: "complete", cost: usdMicros(tokens.input, tokens.output, model) + tokens.search * 14_000,
          input: tokens.input, output: tokens.output, calls: 1, search: tokens.search};
      else outcome = {status: "complete", cost: null};
      return {answer: result.answer, sources, usage: {...metadata, ...outcome}};
    } catch {
      if (outcome.status === "timeout") return reply.code(504).send({error: "The research request timed out."});
      if (outcome.status === "cancelled") return reply.code(499).send({error: "Request cancelled."});
      const error = metadata.kind === "policy" ? "Policy research could not find verified sources for that product."
        : "Public search could not verify sources. Your on-device results remain available.";
      return reply.code(502).send({error});
    } finally {await usage.finish(metadata, month, outcome, uid);}
  }
}
