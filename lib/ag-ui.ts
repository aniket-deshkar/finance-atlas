import {cloudFetch, json} from "./cloud";
import type {Fact, Usage} from "./assistant";

export async function runAgent(threadId: string, question: string, facts: Fact[], history: {role:string; text:string}[], signal: AbortSignal,
  onStatus: (status:string) => void, options?: {model?: string; reasoning?: string}): Promise<{answer:string; references:string[]; usage?:Usage}> {
  const runId = crypto.randomUUID();
  const forwardedProps = options?.model ? {model: options.model, ...(options.reasoning ? {reasoning: options.reasoning} : {})} : {};
  const response = await cloudFetch("/v1/ai/ag-ui", json({threadId,runId,state:{facts},tools:[],context:[],forwardedProps,
    messages:[...history.map(turn => ({id:crypto.randomUUID(),role:turn.role,content:turn.text})),{id:crypto.randomUUID(),role:"user",content:question}]},signal));
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    const reason = typeof details?.error === "string" && details.error.trim() ? details.error : `Cloud AI returned HTTP ${response.status}.`;
    throw Error(reason);
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error("The agent did not return an event stream.");
  const decoder = new TextDecoder();
  let pending = "", answer = "", references: string[] = [], usage: Usage | undefined, finished = false, size = 0;
  const consumeFrames = (frames: string[]) => {
    for (const frame of frames) {
      const dataLine = frame.split(/\r?\n/).find(line => line.startsWith("data: "));
      if (!dataLine) continue;
      const event = JSON.parse(dataLine.slice(6));
      if (event.type === "RUN_ERROR") throw Error(event.message || "Agent run failed.");
      if (event.type === "RUN_STARTED") onStatus("Preparing your reply…");
      if (event.type === "TEXT_MESSAGE_CONTENT") answer += event.delta;
      if (event.type === "STATE_SNAPSHOT") {references = event.snapshot?.references ?? [];usage = event.snapshot?.usage;}
      if (event.type === "RUN_FINISHED") finished = true;
    }
  };
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 100000) throw Error("The agent response exceeded its limit.");
      pending += decoder.decode(chunk.value,{stream:true});
      const frames = pending.split(/\r?\n\r?\n/);pending = frames.pop() || "";
      consumeFrames(frames);
    }
    if (pending.trim()) consumeFrames([pending]);
    if (!finished || !answer.trim()) throw Error("The agent run ended before a complete answer arrived.");
    return {answer,references,usage};
  } finally {await reader.cancel().catch(() => {});reader.releaseLock();}
}
