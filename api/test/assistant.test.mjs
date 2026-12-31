import test from "node:test";
import assert from "node:assert/strict";
import {createApi} from "../app.mjs";
import {assistantCatalog, validateChat} from "../assistant.mjs";
import {parseNav} from "../market.mjs";

const id = "2c8d72ab-a0e1-462c-870f-4192a186f4dd";
const token = "abcdefgh.abcdefghi.abcdefghijk";
const model = "gemini-4-hydrogen";
const auth = {authorization:"Bearer " + token};
const catalog = assistantCatalog({[model]:{location:"global", input:1.5,output:7.5}});
const body = {id,model,reasoning:"low",question:"What did I save?",history:[],
  context:[{ref:"overview",start:"2026-11-01",end:"2026-11-30",values:{savings:2400000}}]};

test("a timeout retains an unknown cost and a replay cannot invoke the provider twice", async t => {
  const outcomes = [];
  let reserved = false;
  const api = await createApi({
    ownerUid: "owner", verifyToken: async () => ({uid: "owner"}), storage: {}, rateLimitEnabled: false,
    assistant: {
      catalog,
      usage: {
        reserve: async () => {
          if (reserved) return null;
          reserved = true;
          return "2026-12";
        },
        finish: async (_metadata, _month, result) => outcomes.push(result)
      },
      invoke: async (_input, signal) => {
        assert.equal(signal.aborted, false);
        throw new DOMException("Provider timeout", "TimeoutError");
      }
    }
  });
  t.after(() => api.close());
  const send = () => api.inject({method:"POST", url:"/v1/ai/chat", headers:auth, payload:body});
  assert.equal((await send()).statusCode, 504);
  assert.equal((await send()).statusCode, 409);
  assert.deepEqual(outcomes, [{status:"timeout", cost:null}]);
});

test("research preserves the estimate on transport timeouts and filters unverified sources", async t => {
  const outcomes = [];
  const api = await createApi({
    ownerUid: "owner", verifyToken: async () => ({uid: "owner"}), storage: {}, rateLimitEnabled: false,
    assistant: {
      catalog,
      usage: {reserve: async () => "2026-12", finish: async (_data, _month, outcome) => outcomes.push(outcome)},
      publicSearch: {model, invoke: async (_input, signal) => {
        assert.equal(signal.aborted, false);
        throw Object.assign(Error("Request timed out"), {code: "ETIMEDOUT"});
      }},
      research: {model, invoke: async () => ({
        answer: "Policy terms", sources: [{title: "Private", url: "http://127.0.0.1"}]
      })}
    }
  });
  t.after(() => api.close());
  const post = (route, payload) => api.inject({method: "POST", url: "/v1/ai/" + route, headers: auth, payload});
  assert.equal((await post("public-search", {id, topic: "budgeting"})).statusCode, 504);
  assert.equal((await post("policy", {id, insurer: "Example", product: "Term plan", uin: ""})).statusCode, 502);
  assert.deepEqual(outcomes, [{status: "timeout", cost: null}, {status: "failed", cost: null}]);
});

test("the model catalog requires an explicit processing location", () => {
  for (const configuration of [{input:1.5,output:7.5}, {location:null,input:1.5,output:7.5}]) {
    assert.equal(assistantCatalog({[model]:configuration}).find(entry => entry.id === model).enabled,false);
  }
});

test("the backend selects Gemini based on the question and falls back to the enabled model", async t => {
  const models = assistantCatalog({
    "gemini-3.1-flash-lite":{location:"global",input:.25,output:1.5},
    "gemini-4-hydrogen":{location:"global",input:1.5,output:7.5}
  });
  const calls = [];
  const api = await createApi({ownerUid:"owner",verifyToken:async () => ({uid:"owner"}),storage:{},rateLimitEnabled:false,
    assistant:{catalog:models,usage:{read:async () => ({}),reserve:async () => "2026-11",finish:async () => {}},
      invoke:async request => {calls.push(request.model);return {answer:"Review the figures.",references:[],usage:{input:100,output:20,calls:1}};}}});
  t.after(() => api.close());
  for (const question of ["What did I save?", "Compare my savings strategy"]) {
    const result = await api.inject({method:"POST",url:"/v1/ai/chat",headers:auth,payload:{...body,question}});
    assert.equal(result.statusCode,200);
  }
  assert.deepEqual(calls,["gemini-3.1-flash-lite","gemini-4-hydrogen"]);
});

test("GPT-OSS uses the configured Google Model Garden route and its own reasoning allowlist", () => {
  const id = "gpt-oss-120b-maas";
  const price = {input:.09,output:.36,location:"global"};
  const enabled = assistantCatalog({[id]:price});
  const selected = enabled.find(model => model.id === id);
  assert.equal(selected.provider, "OpenAI via Google Model Garden");
  assert.equal(selected.processing, "United States");
  assert.equal(validateChat({...body,model:id}, enabled).model.id, id);
  assert.equal(validateChat({...body,model:id,reasoning:"xhigh"}, enabled), null);
  for (const wrong of [assistantCatalog({}), assistantCatalog({[id]:{...price,location:"asia-south1"}})])
    assert.equal(validateChat({...body,model:id}, wrong), null);
});

test("Luna and Terra remain unavailable until their global preview route and rates are configured", () => {
  for (const id of ["gpt-6-luna", "gpt-6.1-terra"]) {
    assert.match(assistantCatalog({}).find(entry => entry.id === id).unavailable, /private preview/);
    assert.equal(validateChat({...body,model:id}, assistantCatalog({})), null);
    const catalog = assistantCatalog({[id]:{location:"global",input:.1,output:.5}});
    assert.equal(validateChat({...body,model:id}, catalog).model.id, id);
    assert.equal(validateChat({...body,model:id,reasoning:"xhigh"}, catalog), null);
  }
});

test("owner-only chat accepts bounded approved facts, accounts for usage and rejects replay", async t => {
  let dispatched = 0;
  const runs = new Map();
  const api = await createApi({ownerUid:"owner",verifyToken:async value => ({uid:value === token ? "owner" : "other"}),storage:{},rateLimitEnabled:false,
    assistant:{catalog,usage:{
      read:async () => ({runs:[...runs.values()]}),
      reserve:async metadata => {if(runs.has(metadata.id)) return null;runs.set(metadata.id,metadata);return "2026-11";},
      finish:async (metadata,_month,outcome) => runs.set(metadata.id,{...metadata,...outcome})
    },invoke:async () => {
      dispatched++;
      return {answer:"Saved ₹24,000.",references:["overview"],usage:{input:1000,output:100,calls:1}};
    }}
  });
  t.after(() => api.close());
  const send = (payload,headers = auth) => api.inject({method:"POST",url:"/v1/ai/chat",headers,payload});
  assert.equal((await send(body,{})).statusCode,401);
  assert.equal((await send({...body,context:[{...body.context[0],values:{pan:12345}}]})).statusCode,400);
  assert.equal((await send({...body,reasoning:"max"})).statusCode,400);
  const response = await send(body);
  assert.equal(response.statusCode,200,response.body);
  assert.equal(response.json().usage.cost,2250);
  assert.equal((await send(body)).statusCode,409);
  assert.equal(dispatched,1);
  const {runs:recorded} = (await api.inject({url:"/v1/ai/usage",headers:auth})).json();
  assert.equal(recorded[0].status,"complete");
  assert.equal(JSON.stringify(recorded).includes(body.question),false);
});

test("request summaries use route templates and omit payloads, tokens and supplied request IDs", async t => {
  const events = [];
  const api = await createApi({ownerUid:"owner", verifyToken:async () => ({uid:"owner"}), storage:{},
    cloud:{sync:{read:async () => null}}, rateLimitEnabled:false, auditLog:event => events.push(event)});
  t.after(() => api.close());
  const revision = "2c8d72ab-a0e1-462c-870f-4192a186f4dd";
  const response = await api.inject({method:"GET", url:"/v1/sync/snapshots/" + revision + "?private=hidden",
    headers:{...auth, "x-request-id":"supplied-private-value"}});
  assert.equal(response.statusCode,404);
  assert.equal(events.length,1);
  assert.equal(events[0].route,"/v1/sync/snapshots/:revision");
  assert.equal(events[0].requestId,response.headers["x-request-id"]);
  assert.match(events[0].requestId,/^[a-f0-9-]{36}$/);
  assert.ok(![revision, token, "?private", "supplied-private-value"].some(value => JSON.stringify(events).includes(value)));
});

test("market refresh keeps available quotes when an upstream body exceeds its byte limit", async t => {
  const api = await createApi({ownerUid:"owner",verifyToken:async () => ({uid:"owner"}),storage:{},rateLimitEnabled:false,
    market:{dhanToken:"fictional", fetcher:async url => url.includes("amfiindia.com")
      ? new Response("123; ; ;Test fund;10.54;03-Nov-2026")
      : new Response(new Uint8Array(150_001))}
  });
  t.after(() => api.close());
  const result = await api.inject({method:"POST",url:"/v1/market/quotes",headers:auth,
    payload:{instruments:[{id:"fund",kind:"Mutual fund",code:"123"},{id:"stock",kind:"Equity",code:"456"}]}});
  assert.equal(result.statusCode,200);
  assert.deepEqual(result.json().quotes.map(quote => quote.id),["fund"]);
  assert.deepEqual(result.json().missing, [{id:"stock", reason:"unavailable"}]);
  assert.ok(Number.isFinite(Date.parse(result.json().checkedAt)));
});

test("AMFI price parser ignores invalid rows and retains the published date", () => {
  const values = parseNav("000111;AAA;;Fictional fund;18.7250;15-Nov-2026\n999999;;;Invalid;not available;15-Nov-2026");
  assert.deepEqual(values.get("000111"),{price:1873,date:"2026-11-15",source:"AMFI"});
  assert.equal(values.has("999999"),false);
});

test("failed assistant runs refund their reserved estimate and separate replay vs budget status", async t => {
  const {createUsage} = await import("../assistant.mjs");
  const budgetDoc = new Map([["total", 0], ["count", 0]]);
  const runs = new Map();
  const db = {
    collection: () => ({
      doc: () => ({
        collection: name => ({
          doc: id => ({
            _store: name === "months" ? budgetDoc : runs,
            _id: id
          })
        })
      })
    }),
    runTransaction: async fn => {
      const tx = {
        get: async ref => ref._store === budgetDoc
          ? {exists: budgetDoc.get("count") > 0, get: k => budgetDoc.get(k)}
          : {exists: runs.has(ref._id), get: k => runs.get(ref._id)?.[k]},
        set: (ref, val) => {if (ref._store === budgetDoc) {budgetDoc.set("total", val.total);budgetDoc.set("count", val.count);}},
        create: (ref, val) => {runs.set(ref._id, val);},
        update: (ref, val) => {
          if (ref._store === budgetDoc) {
            if ("total" in val) budgetDoc.set("total", val.total);
            if ("count" in val) budgetDoc.set("count", val.count);
          } else runs.set(ref._id, {...runs.get(ref._id), ...val});
        }
      };
      return fn(tx);
    }
  };
  const usage = createUsage(db, "owner", 10000);
  const month = await usage.reserve({id: "run-1", estimate: 4500});
  assert.ok(month);
  assert.equal(budgetDoc.get("total"), 4500);
  assert.equal(budgetDoc.get("count"), 1);
  await usage.finish({id: "run-1", estimate: 4500}, month, {status: "failed", cost: null});
  assert.equal(budgetDoc.get("total"), 0);
  assert.equal(budgetDoc.get("count"), 0);
});

test("classify-mail rejects unscrubbed URLs/OTPs, enforces allowlists, and prevents replay", async t => {
  const seen = new Set();
  const models = assistantCatalog({
    "gemini-3.1-flash-lite": {location: "global", input: 0.25, output: 1.5},
  });
  const api = await createApi({
    ownerUid: "owner",
    verifyToken: async () => ({uid: "owner"}),
    storage: {},
    rateLimitEnabled: false,
    assistant: {
      catalog: models,
      usage: {
        reserve: async meta => {
          if (seen.has(meta.id)) return null;
          seen.add(meta.id);
          return "2026-12";
        },
        finish: async () => {},
      },
      invoke: async () => ({answer: "ok", references: []}),
      classifyMail: async input => {
        assert.equal(input.model, "gemini-3.1-flash-lite");
        return {
          classification: {
            verdict: "transaction",
            type: "expense",
            merchant: "Local Roasters",
            category: "Food",
            accountId: "invented-id",
            referenceId: "UTR123456",
            reason: "Coffee shop purchase",
          },
          usage: {input: 40, output: 15},
        };
      },
    },
  });
  t.after(() => api.close());

  const urlReject = await api.inject({
    method: "POST",
    url: "/v1/ai/classify-mail",
    headers: auth,
    payload: {
      id,
      snippet: "Spent Rs 200 https://bank.example/click",
      categories: {expense: ["Food"], income: ["Paycheck"]},
      accounts: [{id: "hdfc-1", name: "HDFC", type: "bank"}],
    },
  });
  assert.equal(urlReject.statusCode, 400);

  const validReq = {
    method: "POST",
    url: "/v1/ai/classify-mail",
    headers: auth,
    payload: {
      id,
      snippet: "Spent Rs 200 at Local Roasters Ref UTR123456",
      categories: {expense: ["Food"], income: ["Paycheck"]},
      accounts: [{id: "hdfc-1", name: "HDFC", type: "bank"}],
    },
  };
  const okRes = await api.inject(validReq);
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.json().classification.category, "Food");
  assert.equal(okRes.json().classification.accountId, "");
  assert.equal(okRes.json().classification.referenceId, "UTR123456");

  const replayRes = await api.inject(validReq);
  assert.equal(replayRes.statusCode, 409);
});
