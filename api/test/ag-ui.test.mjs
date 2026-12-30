import test from "node:test";
import assert from "node:assert/strict";
import {createApi} from "../app.mjs";
import {assistantCatalog} from "../assistant.mjs";

const payload = {threadId:"2c8d72ab-a0e1-462c-870f-4192a186f4dd",runId:"3c8d72ab-a0e1-462c-870f-4192a186f4dd",
    messages:[{id:"one",role:"user",content:"Remember my trip goal."},{id:"two",role:"user",content:"What next?"}],state:{facts:[]},tools:[],context:[],forwardedProps:{}};

test("AG-UI authenticates, carries approved memory and completes a correlated run", async t => {
  let received, reservations = 0, completions = 0;
  const api = await createApi({ownerUid:"owner",verifyToken:async () => ({uid:"owner"}),storage:{},rateLimitEnabled:false,
    assistant:{catalog:assistantCatalog({"gemini-3.1-flash-lite":{location:"global",input:.25,output:1.5}}),
      usage:{reserve:async () => {reservations++;return "2026-11";},finish:async () => {completions++;}},
      invoke:async input => {received=input;return {answer:"Check your savings.",references:[],usage:{input:10,output:5,calls:1}};}}});
  t.after(() => api.close());
  assert.equal((await api.inject({method:"POST",url:"/v1/ai/ag-ui",payload})).statusCode,401);
  const response = await api.inject({method:"POST",url:"/v1/ai/ag-ui",headers:{authorization:"Bearer abcdefgh.abcdefghi.abcdefghijk"},payload});
  assert.equal(response.statusCode,200);
  assert.match(response.headers["content-type"],/text\/event-stream/);
  const events = response.body.trim().split("\n\n").map(frame => JSON.parse(frame.slice(6)));
  assert.deepEqual(events.map(event => event.type),["RUN_STARTED","TEXT_MESSAGE_START","TEXT_MESSAGE_CONTENT","TEXT_MESSAGE_END","STATE_SNAPSHOT","RUN_FINISHED"]);
  assert.equal(events[0].threadId,payload.threadId);
  assert.equal(events.at(-1).runId,payload.runId);
  assert.equal(received.history[0].text,"Remember my trip goal.");
  assert.equal(received.question,"What next?");
  assert.equal(reservations, 1);
  assert.equal(completions, 1);
});

test("disconnecting a stream aborts the worker and settles the reservation once", {timeout: 10000}, async t => {
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const settled = Promise.withResolvers();
  const outcomes = [];
  const api = await createApi({
    ownerUid: "owner", verifyToken: async () => ({uid: "owner"}), storage: {}, rateLimitEnabled: false,
    assistant: {
      catalog: assistantCatalog({"gemini-3.1-flash-lite": {location: "global", input: .25, output: 1.5}}),
      usage: {
        reserve: async () => "2026-12",
        finish: async (_metadata, _month, outcome) => {
          outcomes.push(outcome);
          settled.resolve();
        }
      },
      invoke: async (_input, signal) => {
        started.resolve();
        await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), {once: true}));
      }
    }
  });
  t.after(async () => {
    controller.abort();
    await api.close();
  });
  const url = await api.listen({host: "127.0.0.1", port: 0});
  const response = await fetch(url + "/v1/ai/ag-ui", {
    method: "POST", signal: controller.signal, body: JSON.stringify(payload),
    headers: {authorization: "Bearer abcdefgh.abcdefghi.abcdefghijk", "content-type": "application/json"}
  });
  assert.equal(response.status, 200);
  await started.promise;
  controller.abort();
  await settled.promise;
  assert.deepEqual(outcomes, [{status: "cancelled", cost: null}]);
});

test("AG-UI supports any enabled catalog model and respects forwardedProps model choice", async t => {
  const seen = [];
  const api = await createApi({ownerUid:"owner",verifyToken:async () => ({uid:"owner"}),storage:{},rateLimitEnabled:false,
    assistant:{catalog:assistantCatalog({
      "gemini-4-carbon":{location:"global",input:1.2,output:6},
      "gpt-oss-120b-maas":{location:"global",input:.09,output:.36}
    }),
      usage:{reserve:async () => "2026-11",finish:async () => {}},
      invoke:async input => {seen.push(input.model);return {answer:"Model reply.",references:[],usage:{input:10,output:5,calls:1}};}}});
  t.after(() => api.close());
  const basePayload = {threadId:"2c8d72ab-a0e1-462c-870f-4192a186f4dd",messages:[{id:"one",role:"user",content:"Summarize cash flow."}],
    state:{facts:[]},tools:[],context:[]};
  const r1 = await api.inject({method:"POST",url:"/v1/ai/ag-ui",headers:{authorization:"Bearer abcdefgh.abcdefghi.abcdefghijk"},
    payload:{...basePayload,runId:"4c8d72ab-a0e1-462c-870f-4192a186f4dd",forwardedProps:{}}});
  assert.equal(r1.statusCode,200);
  const r2 = await api.inject({method:"POST",url:"/v1/ai/ag-ui",headers:{authorization:"Bearer abcdefgh.abcdefghi.abcdefghijk"},
    payload:{...basePayload,runId:"5c8d72ab-a0e1-462c-870f-4192a186f4dd",forwardedProps:{model:"gpt-oss-120b-maas",reasoning:"medium"}}});
  assert.equal(r2.statusCode,200);
  assert.deepEqual(seen,["gemini-4-carbon","gpt-oss-120b-maas"]);
});
