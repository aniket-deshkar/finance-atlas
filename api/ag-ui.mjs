import {Readable} from "node:stream";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// AG-UI RunAgentInput adapter. Financial tools remain review-only.
export function registerAgUi(app, owner, catalog) {
  app.post("/v1/ai/ag-ui", {onRequest: owner, bodyLimit: 24000}, async (request, reply) => {
    const input = request.body;
    const model = catalog.find(item => item.enabled && ["gemini-3.1-flash-lite", "gemini-4-hydrogen"].includes(item.id));
    if (!model) return reply.code(503).send({error:"Cloud AI is unavailable."});
    if (!input || Object.keys(input).some(key => !["threadId","runId","messages","state","tools","context","forwardedProps"].includes(key)) ||
        !uuid.test(input.threadId) || !uuid.test(input.runId) || !Array.isArray(input.messages) ||
        input.messages.length < 1 || input.messages.length > 5 || !Array.isArray(input.state?.facts) ||
        Object.keys(input.state).some(key => key !== "facts") || input.state.facts.length > 6 ||
        !Array.isArray(input.tools) || input.tools.length || !Array.isArray(input.context) || input.context.length ||
        !input.forwardedProps || Object.keys(input.forwardedProps).length ||
        input.messages.some(message => !message || !["user", "assistant"].includes(message.role) || typeof message.content !== "string") ||
        input.messages.at(-1).role !== "user") return reply.code(400).send({error:"Invalid agent run."});
    const payload = {id:input.runId, model:model.id, reasoning:model.fallback, question:input.messages.at(-1).content,
      context:input.state.facts, history:input.messages.slice(0,-1).map(message => ({role:message.role,text:message.content}))};
    const authorization = request.headers.authorization;
    async function* events() {
      const emit = event => "data: " + JSON.stringify(event) + "\n\n";
      yield emit({type:"RUN_STARTED",threadId:input.threadId,runId:input.runId});
      const response = await app.inject({method:"POST",url:"/v1/ai/chat",headers:{authorization},payload});
      if (response.statusCode !== 200) {
        yield emit({type:"RUN_ERROR",message:response.json().error || "Agent run failed.",code:String(response.statusCode)});
        return;
      }
      const result = response.json(), messageId = input.runId + "-answer";
      yield emit({type:"TEXT_MESSAGE_START",messageId,role:"assistant"});
      // The worker returns one final response; do not simulate token streaming.
      yield emit({type:"TEXT_MESSAGE_CONTENT",messageId,delta:result.answer});
      yield emit({type:"TEXT_MESSAGE_END",messageId});
      yield emit({type:"STATE_SNAPSHOT",snapshot:{threadId:input.threadId,references:result.references,usage:result.usage}});
      yield emit({type:"RUN_FINISHED",threadId:input.threadId,runId:input.runId});
    }
    return reply.header("Content-Type","text/event-stream").header("X-Accel-Buffering","no").send(Readable.from(events()));
  });
}
