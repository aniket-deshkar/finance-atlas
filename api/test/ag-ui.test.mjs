import test from "node:test";
import assert from "node:assert/strict";
import {createApi} from "../app.mjs";
import {assistantCatalog} from "../assistant.mjs";

test("AG-UI authenticates, carries approved memory and completes a correlated run", async t => {
  let received;
  const api = await createApi({ownerUid:"owner",verifyToken:async () => ({uid:"owner"}),storage:{},rateLimitEnabled:false,
    assistant:{catalog:assistantCatalog({"gemini-3.1-flash-lite":{location:"global",input:.25,output:1.5}}),
      usage:{reserve:async () => "2026-11",finish:async () => {}},
      invoke:async input => {received=input;return {answer:"Check your savings.",references:[],usage:{input:10,output:5,calls:1}};}}});
  t.after(() => api.close());
  const payload = {threadId:"2c8d72ab-a0e1-462c-870f-4192a186f4dd",runId:"3c8d72ab-a0e1-462c-870f-4192a186f4dd",
    messages:[{id:"one",role:"user",content:"Remember my trip goal."},{id:"two",role:"user",content:"What next?"}],state:{facts:[]},tools:[],context:[],forwardedProps:{}};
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
});
