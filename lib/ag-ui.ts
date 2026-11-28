import {cloudFetch, json} from "./cloud";
import type {Fact, Usage} from "./assistant";

export async function runAgent(threadId: string, question: string, facts: Fact[], history: {role:string; text:string}[], signal: AbortSignal,
  onStatus: (status:string) => void): Promise<{answer:string; references:string[]; usage?:Usage}> {
  const runId = crypto.randomUUID();
  const response = await cloudFetch("/v1/ai/ag-ui", json({threadId,runId,state:{facts},tools:[],context:[],forwardedProps:{},
    messages:[...history.map(turn => ({id:crypto.randomUUID(),role:turn.role,content:turn.text})),{id:crypto.randomUUID(),role:"user",content:question}]},signal));
  if (!response.ok) throw Error("The agent service is unavailable. Check your cloud connection.");
  const reader = response.body?.getReader();
  if (!reader) throw Error("The agent did not return an event stream.");
  const decoder = new TextDecoder();
  let pending = "", answer = "", references: string[] = [], usage: Usage | undefined, finished = false, size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 100000) throw Error("The agent response exceeded its limit.");
      pending += decoder.decode(chunk.value,{stream:true});
      const frames = pending.split("\n\n");pending = frames.pop() || "";
      for (const frame of frames) {
        if (!frame.startsWith("data: ")) continue;
        const event = JSON.parse(frame.slice(6));
        if (event.type === "RUN_ERROR") throw Error(event.message || "Agent run failed.");
        if (event.type === "RUN_STARTED") onStatus("Reviewing approved context…");
        if (event.type === "TEXT_MESSAGE_CONTENT") answer += event.delta;
        if (event.type === "STATE_SNAPSHOT") {references = event.snapshot.references;usage = event.snapshot.usage;}
        if (event.type === "RUN_FINISHED") finished = true;
      }
    }
    if (!finished || !answer.trim()) throw Error("The agent run ended before a complete answer arrived.");
    return {answer,references,usage};
  } finally {await reader.cancel().catch(() => {});reader.releaseLock();}
}
