import type {ReceivedMessage} from "./message-import.ts";

export type AndroidMessages = {inbox: boolean; messages: ReceivedMessage[]; status?: string};
export const isAndroid = () => typeof window !== "undefined" && location.origin === "https://appassets.androidplatform.net";
let port: MessagePort | undefined;
const pending = new Map<number, (value?: unknown, error?: string) => void>();
const connected = new Promise<void>(resolve => {
  if (!isAndroid()) return;
  const native = (window as Window & {AtlasNative?: {post: (value: string) => void}}).AtlasNative;
  if (native) {
    window.addEventListener("atlas-native-response", event => {
      const {id, value, error} = (event as CustomEvent).detail;
      pending.get(id)?.(value, error);
    });
    port = {postMessage: (value: string) => native.post(value)} as MessagePort;
    resolve();
    return;
  }
  window.addEventListener("message", event => {
    if (port || event.data !== "atlas-android-v1" || !event.ports[0]) return;
    port = event.ports[0];
    port.onmessage = envelope => {
      try {
        const {id, value, error} = JSON.parse(envelope.data);
        pending.get(id)?.(value, error);
      } catch { /* Ignore invalid protocol frames. */ }
    };
    port.postMessage(JSON.stringify({action: "ready"}));
    resolve();
  });
});
let sequence = 0;

async function request<T>(action: string, fields: Record<string, unknown> = {}): Promise<T> {
  await Promise.race([connected, new Promise((_, reject) => setTimeout(() => reject(Error("The Android connection is unavailable.")), 30_000))]);
  return new Promise((resolve, reject) => {
    if (!port) return reject(Error("The Android connection is loading. Try again."));
    const id = ++sequence;
    const timer = setTimeout(() => {pending.delete(id);reject(Error("Android did not complete the request."));}, 180_000);
    pending.set(id, (value, error) => {
      clearTimeout(timer);pending.delete(id);
      if (error) reject(Error(error)); else resolve(value as T);
    });
    port.postMessage(JSON.stringify({id, action, ...fields}));
  });
}

export function readAndroidMessages(action: "messageInfo" | "sharedMessage" | "scanInbox") {
  return request<AndroidMessages>(action);
}

export async function downloadOnAndroid(name: string, blob: Blob) {
  if (blob.size > 42_000_000) throw Error("Android exports support up to 42 MB.");
  await request("startExport", {name, size:blob.size});
  try {
    for (let offset = 0; offset < blob.size; offset += 24_576) {
      const bytes = new Uint8Array(await blob.slice(offset, offset + 24_576).arrayBuffer());
      await request("exportChunk", {data:btoa(String.fromCharCode(...bytes))});
    }
    await request("finishExport");
  } catch (error) { await request("abortExport").catch(() => {});throw error; }
}
