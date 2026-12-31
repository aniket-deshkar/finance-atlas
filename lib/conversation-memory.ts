import type {Turn} from "./assistant";

export type ChatThread = {
  id: string;
  title: string;
  updatedAt: string;
  turns: Turn[];
};

/** Client-owned agent state, persisted through the vault's authenticated encryption. */
export type ChatConversationMemory = {
  version: 1;
  threadId: string;
  turns: Turn[];
  threads?: ChatThread[];
};

const uuidPattern = /^[a-f0-9-]{36}$/i;
const maxThreads = 12;
const maxTurns = 50;

function sanitizeTurns(turns: unknown): Turn[] {
  if (!Array.isArray(turns)) return [];
  return turns.filter(
    (turn): turn is Turn =>
      Boolean(turn) &&
      typeof turn === "object" &&
      ["user", "assistant"].includes((turn as Turn).role) &&
      typeof (turn as Turn).text === "string"
  ).slice(-maxTurns);
}

export function deriveThreadTitle(turns: Turn[], fallback = "New chat"): string {
  const firstUser = turns.find(turn => turn.role === "user" && turn.text.trim());
  if (!firstUser) return fallback;
  const clean = firstUser.text.trim().replace(/\s+/g, " ");
  return clean.length > 42 ? clean.slice(0, 41) + "…" : clean;
}

export function conversationMemory(saved: Turn[] | ChatConversationMemory | undefined): ChatConversationMemory {
  const legacyTurns = sanitizeTurns(Array.isArray(saved) ? saved : saved?.turns);
  const legacyId = !Array.isArray(saved) && uuidPattern.test(saved?.threadId || "") ? saved!.threadId : crypto.randomUUID();
  const rawThreads = !Array.isArray(saved) && Array.isArray(saved?.threads) ? saved!.threads : [];
  const threads: ChatThread[] = rawThreads
    .filter(item => item && uuidPattern.test(item.id || ""))
    .map(item => {
      const cleanTurns = sanitizeTurns(item.turns);
      return {
        id: item.id,
        title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : deriveThreadTitle(cleanTurns),
        updatedAt: typeof item.updatedAt === "string" && item.updatedAt ? item.updatedAt : new Date().toISOString(),
        turns: cleanTurns,
      };
    })
    .slice(0, maxThreads);

  if (!threads.length) {
    threads.push({
      id: legacyId,
      title: deriveThreadTitle(legacyTurns),
      updatedAt: new Date().toISOString(),
      turns: legacyTurns,
    });
  }
  const active = threads.find(thread => thread.id === legacyId) ?? threads[0];
  return {
    version: 1,
    threadId: active.id,
    turns: active.turns,
    threads,
  };
}

export function withActiveTurns(memory: ChatConversationMemory, nextTurns: Turn[]): ChatConversationMemory {
  const clean = sanitizeTurns(nextTurns);
  const now = new Date().toISOString();
  const existing = memory.threads ?? [];
  const updatedThread: ChatThread = {
    id: memory.threadId,
    title: deriveThreadTitle(clean),
    updatedAt: now,
    turns: clean,
  };
  const rest = existing.filter(thread => thread.id !== memory.threadId);
  const threads = [updatedThread, ...rest].slice(0, maxThreads);
  return {
    version: 1,
    threadId: updatedThread.id,
    turns: clean,
    threads,
  };
}

export function startNewThread(memory: ChatConversationMemory): ChatConversationMemory {
  const existing = memory.threads ?? [];
  const current = existing.find(t => t.id === memory.threadId);
  if (current && current.turns.length === 0) return memory;
  const fresh: ChatThread = {
    id: crypto.randomUUID(),
    title: "New chat",
    updatedAt: new Date().toISOString(),
    turns: [],
  };
  const threads = [fresh, ...existing.filter(t => t.turns.length > 0)].slice(0, maxThreads);
  return {
    version: 1,
    threadId: fresh.id,
    turns: [],
    threads,
  };
}

export function selectThread(memory: ChatConversationMemory, targetId: string): ChatConversationMemory {
  const threads = memory.threads ?? [];
  const target = threads.find(thread => thread.id === targetId);
  if (!target) return memory;
  return {
    version: 1,
    threadId: target.id,
    turns: target.turns,
    threads,
  };
}

export function removeThread(memory: ChatConversationMemory, targetId: string): ChatConversationMemory {
  const remaining = (memory.threads ?? []).filter(thread => thread.id !== targetId);
  if (!remaining.length) {
    const fresh: ChatThread = {
      id: crypto.randomUUID(),
      title: "New chat",
      updatedAt: new Date().toISOString(),
      turns: [],
    };
    return {version: 1, threadId: fresh.id, turns: [], threads: [fresh]};
  }
  const active = remaining.find(thread => thread.id === memory.threadId) ?? remaining[0];
  return {
    version: 1,
    threadId: active.id,
    turns: active.turns,
    threads: remaining,
  };
}
