export type SyncDecision = "current" | "download" | "upload" | "conflict" | "missing";

// The last acknowledged revision is the common ancestor of both copies.
export function syncDecision(local: string, base: string | null, head: string | null): SyncDecision {
  if (head === local) return "current";
  if (head === null) return base === null ? "upload" : "missing";
  if (base === local) return "download";
  if (base === head) return "upload";
  return "conflict";
}

export function syncStatus(connected: boolean | null, conflict: boolean, checking: boolean, failed: boolean,
  local: string, confirmed: string) {
  if (connected === null) return "Checking";
  if (!connected) return "On this device";
  if (conflict) return "Needs review";
  if (checking) return "Checking…";
  if (failed) return "Sync failed";
  return confirmed === local ? "Synced" : "Pending";
}
