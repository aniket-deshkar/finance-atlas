import type {Turn} from "./assistant";

/** Client-owned agent state, persisted through the vault's authenticated encryption. */
export type ChatConversationMemory = {version:1; threadId:string; turns:Turn[]};

export function conversationMemory(saved: Turn[] | ChatConversationMemory | undefined): ChatConversationMemory {
  const turns = Array.isArray(saved) ? saved : saved?.turns;
  return {version:1,threadId: !Array.isArray(saved) && /^[a-f0-9-]{36}$/i.test(saved?.threadId || "") ? saved!.threadId : crypto.randomUUID(),
    turns: Array.isArray(turns) ? turns.filter(turn => turn && ["user","assistant"].includes(turn.role) && typeof turn.text === "string").slice(-50) : []};
}
