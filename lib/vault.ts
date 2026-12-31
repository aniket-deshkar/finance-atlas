import { importLedger, type Ledger } from "./ledger.ts";
import { base64, unbase64 } from "./files.ts";

export type Envelope = {
  version: 1;
  revision: string;
  salt: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};

const aad = new TextEncoder().encode("finance-atlas-web-vault-v1");
const storeName = "workspace";
const resumeToken = "atlas-tab-session";

// The tab holds the wrapping secret. IndexedDB contains only the wrapped vault key.
export async function rememberSessionKey(key: CryptoKey, salt: Uint8Array<ArrayBuffer>, idleMinutes = 30) {
  await forgetSession();
  const token = crypto.randomUUID();
  const secret = crypto.getRandomValues(new Uint8Array(32));
  try {
    const wrappingKey = await crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["wrapKey"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.wrapKey("raw", key, wrappingKey, {name: "AES-GCM", iv, additionalData: salt});
    const minutes = [5, 15, 30, 60].includes(idleMinutes) ? idleMinutes : 30;
    await preference("session/" + token, {wrapped, iv, salt: base64(salt), expires: Date.now() + minutes * 60_000});
    sessionStorage.setItem(resumeToken, JSON.stringify({token, secret: base64(secret)}));
  } finally {
    secret.fill(0);
  }
}

export async function rememberSession(passphrase: string, salt: Uint8Array<ArrayBuffer>, idleMinutes = 30) {
  const key = await deriveKey(passphrase, salt, true);
  await rememberSessionKey(key, salt, idleMinutes);
}

export async function resumeSession(envelope: Envelope): Promise<CryptoKey | undefined> {
  const stored = sessionStorage.getItem(resumeToken);
  if (!stored) return;
  const {token, secret} = JSON.parse(stored);
  const saved = await preference<{wrapped: ArrayBuffer; iv: Uint8Array<ArrayBuffer>; salt: string; expires: number}>("session/" + token);
  if (saved?.salt === base64(envelope.salt) && saved.expires > Date.now()) {
    const wrappingKey = await crypto.subtle.importKey("raw", unbase64(secret), "AES-GCM", false, ["unwrapKey"]);
    return crypto.subtle.unwrapKey("raw", saved.wrapped, wrappingKey, {name: "AES-GCM", iv: saved.iv, additionalData: envelope.salt}, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  await forgetSession();
}

export async function forgetSession() {
  const stored = sessionStorage.getItem(resumeToken);
  sessionStorage.removeItem(resumeToken);
  if (!stored) return;
  const {token} = JSON.parse(stored);
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("preferences", "readwrite");
      tx.objectStore("preferences").delete("session/" + token);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {db.close();}
}
const recordsStore = "deviceRecords";
const deviceBackupFormat = "finance-atlas-device-backup-v1";
const deviceBackupAad = new TextEncoder().encode(deviceBackupFormat);
export const deviceBackupLimit = 42_000_000;
const devicePayloadLimit = 30_000_000;
const deviceRecordLimit = 256;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal: true});
type SealedRecord = {iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer};
type BackupRecord = {id: string; json: string};

function deviceAad(recordId: string) {return encoder.encode("finance-atlas-device-v1/" + recordId);}
function scopeRange(scope: string) {return IDBKeyRange.bound(scope + "/", scope + "0", false, true);}
function validDeviceId(id: string) {
  return /^(?:document-index|assistant-history|policy-research|original-[a-f0-9]{64})$/.test(id);
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("finance-atlas-web-v1", 3);
    request.onupgradeneeded = () => {
      for (const name of [storeName, "preferences", "snapshots", "deviceRecords"])
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
    };
    request.onerror = () => reject(request.error ?? new Error("Local storage is unavailable."));
    request.onsuccess = () => resolve(request.result);
  });
}

// Report only whether this vault has local device records; never read their contents.
export async function hasDeviceRecords(salt: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const db = await database();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(recordsStore, "readonly");
      const request = tx.objectStore(recordsStore).count(scopeRange(base64(salt)));
      tx.oncomplete = () => resolve(request.result > 0);
      tx.onabort = tx.onerror = () => reject(tx.error ?? Error("The device library status could not be checked."));
    });
  } finally { db.close(); }
}

// The IV changes on each write, including for pre-existing records without version fields.
const deviceVersion = (record?: SealedRecord) => record ? base64(record.iv) : null;

export async function readDeviceState<T>(scope: string, id: string, key: CryptoKey) {
  const db = await database();
  const recordId = scope + "/" + id;
  try {
    const result = await new Promise<SealedRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(recordsStore, "readonly");
      const request = tx.objectStore(recordsStore).get(recordId);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? Error("Local storage could not be read."));
    });
    if (!result) return {version:null, value:undefined};
    const clear = await crypto.subtle.decrypt({name:"AES-GCM", iv:result.iv, additionalData:deviceAad(recordId)}, key, result.data);
    try {return {version:deviceVersion(result), value: JSON.parse(decoder.decode(clear)) as T};}
    finally {new Uint8Array(clear).fill(0);}
  } finally {db.close();}
}

export type DeviceUpdate = {
  scope: string;
  id: string;
  expected: string | null;
  records: {name:string; sealed:SealedRecord}[];
};

export async function prepareDeviceUpdate(scope: string, key: CryptoKey, id: string, expected: string | null,
  value: unknown, original?: {id:string; data:string}): Promise<DeviceUpdate> {
  async function seal(record: string, content: unknown) {
    const name = scope + "/" + record;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = encoder.encode(JSON.stringify(content));
    try {
      const data = await crypto.subtle.encrypt({name:"AES-GCM", iv, additionalData:deviceAad(name)}, key, bytes);
      return {name, sealed:{iv, data}};
    } finally {bytes.fill(0);}
  }
  const records = [await seal(id, value)];
  if (original) records.push(await seal("original-" + original.id, original.data));
  return {scope,id,expected,records};
}

export async function commitDeviceUpdate(update: DeviceUpdate) {
  await commitWorkspace(undefined, update);
  return deviceVersion(update.records[0].sealed);
}

export async function deviceRecord<T>(scope: string, id: string, key: CryptoKey, value?: T): Promise<T | undefined> {
  const state = await readDeviceState<T>(scope, id, key);
  if (value === undefined) return state.value;
  await commitDeviceUpdate(await prepareDeviceUpdate(scope, key, id, state.version, value));
  return value;
}

export async function exportDeviceRecords(salt: Uint8Array<ArrayBuffer>, key: CryptoKey) {
  const db = await database(), scope = base64(salt);
  let sealed: {id: string; value: SealedRecord}[];
  try {
    sealed = await new Promise((resolve, reject) => {
      const tx = db.transaction(recordsStore, "readonly");
      const request = tx.objectStore(recordsStore).openCursor(scopeRange(scope));
      const records: {id: string; value: SealedRecord}[] = [];
      let total = 0;
      let overflow = false;
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const id = String(cursor.key).slice(scope.length + 1), value = cursor.value as SealedRecord;
        total += value.data.byteLength;
        if (!validDeviceId(id) || total > devicePayloadLimit || records.length === deviceRecordLimit) {
          overflow = true;tx.abort();return;
        }
        records.push({id, value});
        cursor.continue();
      };
      tx.oncomplete = () => resolve(records);
      tx.onabort = () => reject(overflow ? Error("This device library exceeds the supported backup size or format.") : tx.error);
    });
  } finally {db.close();}
  if (!sealed.length) throw Error("This vault has no documents or Assistant history on this device.");
  const records: BackupRecord[] = [];
  for (const {id, value} of sealed) {
    const clear = await crypto.subtle.decrypt({name:"AES-GCM", iv:value.iv, additionalData:deviceAad(scope + "/" + id)}, key, value.data);
    try {records.push({id, json:decoder.decode(clear)});}
    finally {new Uint8Array(clear).fill(0);}
  }
  const payload = encoder.encode(JSON.stringify(records)), iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    if (payload.byteLength > devicePayloadLimit) throw Error("This device library exceeds the supported backup size.");
    const ciphertext = await crypto.subtle.encrypt({name:"AES-GCM", iv, additionalData:deviceBackupAad}, key, payload);
    return JSON.stringify({format:deviceBackupFormat, salt:scope, iv:base64(iv), ciphertext:base64(new Uint8Array(ciphertext))});
  } finally {payload.fill(0);}
}

export async function restoreDeviceRecords(text: string, passphrase: string, target: Envelope, key: CryptoKey, signal: AbortSignal) {
  if (text.length > deviceBackupLimit) throw Error("The device backup exceeds 42 MB.");
  const backup = JSON.parse(text);
  if (backup?.format !== deviceBackupFormat || [backup.salt, backup.iv, backup.ciphertext].some(value => typeof value !== "string"))
    throw Error("Choose a Finance Atlas device backup.");
  const salt = unbase64(backup.salt), iv = unbase64(backup.iv), ciphertext = unbase64(backup.ciphertext);
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 17 || ciphertext.length > devicePayloadLimit + 16)
    throw Error("The device backup header is invalid.");
  const sourceKey = await deriveKey(passphrase, salt);
  signal.throwIfAborted();
  let clear: ArrayBuffer;
  try {clear = await crypto.subtle.decrypt({name:"AES-GCM", iv, additionalData:deviceBackupAad}, sourceKey, ciphertext);}
  catch {throw Error("The backup passphrase is incorrect or the file was damaged.");}
  let records: BackupRecord[];
  try {records = JSON.parse(decoder.decode(clear));}
  finally {new Uint8Array(clear).fill(0);}
  if (!Array.isArray(records) || !records.length || records.length > deviceRecordLimit ||
    records.some(record => !record || typeof record.id !== "string" || !validDeviceId(record.id) || typeof record.json !== "string") ||
    new Set(records.map(record => record.id)).size !== records.length) throw Error("The device backup contains unsupported records.");
  for (const record of records) {
    const value = JSON.parse(record.json);
    if (record.id === "document-index" && !Array.isArray(value)) throw Error("Invalid document index.");
    if (record.id.startsWith("original-") && typeof value !== "string") throw Error("Invalid document data.");
  }
  const scope = base64(target.salt), sealed: {id: string; value: SealedRecord}[] = [];
  for (const record of records) {
    signal.throwIfAborted();
    const id = scope + "/" + record.id, iv = crypto.getRandomValues(new Uint8Array(12)), bytes = encoder.encode(record.json);
    try {
      const data = await crypto.subtle.encrypt({name:"AES-GCM", iv, additionalData:deviceAad(id)}, key, bytes);
      sealed.push({id, value:{iv, data}});
    } finally {bytes.fill(0);}
  }
  const db = await database();
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([storeName, recordsStore], "readwrite");
      const store = tx.objectStore(recordsStore);
      let problem: Error | undefined;
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(problem ?? tx.error ?? Error("The device library could not be restored."));
      const current = tx.objectStore(storeName).get("ledger"), count = store.count(scopeRange(scope));
      count.onsuccess = () => {
        if (signal.aborted || current.result?.revision !== target.revision) {
          problem = Error("The vault changed during restore. Open the backup again.");tx.abort();return;
        }
        if (count.result) {
          problem = Error("Restore into a vault with an empty device library so existing records stay intact.");tx.abort();return;
        }
        for (const item of sealed) store.add(item.value, item.id);
      };
    });
  } finally {db.close();}
  return records.length;
}

export async function readVault(): Promise<Envelope | null> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const request = tx.objectStore(storeName).get("ledger");
      request.onsuccess = () => resolve((request.result as Envelope | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, extractable = false): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) throw new Error("Open Finance Atlas on HTTPS or localhost to use the local vault.");
  const bytes = new TextEncoder().encode(passphrase);
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      {name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256"},
      material, {name: "AES-GCM", length: 256}, extractable, ["encrypt", "decrypt"]
    );
  } finally { bytes.fill(0); }
}

export async function decryptVault(envelope: Envelope, key: CryptoKey): Promise<Ledger> {
  if (envelope.version !== 1 || envelope.salt.length !== 16 || envelope.iv.length !== 12)
    throw new Error("This local vault version is unsupported.");
  const bytes = await crypto.subtle.decrypt({name: "AES-GCM", iv: envelope.iv, additionalData: aad}, key, envelope.ciphertext);
  try { return importLedger(JSON.parse(new TextDecoder().decode(bytes))); }
  finally { new Uint8Array(bytes).fill(0); }
}

export async function saveVault(ledger: Ledger, key: CryptoKey, salt: Uint8Array<ArrayBuffer>, expected: string | null, update?: DeviceUpdate): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(JSON.stringify(ledger));
  if (bytes.length > 30_000_000) throw new Error("The workspace exceeds 30 MB. Export an archive and remove older receipt files before saving.");
  let ciphertext: ArrayBuffer;
  try {
    ciphertext = await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: aad}, key, bytes);
  } finally { bytes.fill(0); }
  const next: Envelope = { version: 1, revision: crypto.randomUUID(), salt, iv, ciphertext };
  await commitWorkspace({next, expected}, update);
  return next;
}

// Callers changing the vault from a cloud snapshot must decrypt and validate it first.
export async function installVault(next: Envelope, expected: string | null): Promise<void> {
  await commitWorkspace({next, expected});
}

// Prepare all encrypted bytes before starting IndexedDB. Posting rows, their review
// outcomes and the original must all commit together or all remain unchanged.
async function commitWorkspace(ledger?: {next: Envelope; expected: string | null}, update?: DeviceUpdate) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(update ? [storeName, recordsStore] : storeName, "readwrite");
      const workspace = tx.objectStore(storeName);
      const request = workspace.get("ledger");
      let conflict = "";
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(conflict ? new Error(conflict) : tx.error ?? Error("The encrypted workspace could not be saved."));
      request.onsuccess = () => {
        const current = request.result as Envelope | undefined;
        if ((ledger && (current?.revision ?? null) !== ledger.expected) ||
            (update && (!current || base64(current.salt) !== update.scope))) {
          conflict = "The workspace changed in another tab. Lock and reopen it before saving.";
          tx.abort();
          return;
        }
        if (!update) {
          if (ledger) workspace.put(ledger.next, "ledger");
          return;
        }
        const records = tx.objectStore(recordsStore);
        const check = records.get(update.scope + "/" + update.id);
        check.onsuccess = () => {
          if (deviceVersion(check.result) !== update.expected) {
            conflict = "This device record changed in another tab. Lock and reopen before trying again.";
            tx.abort();
            return;
          }
          for (const item of update.records) records.put(item.sealed, item.name);
          if (ledger) workspace.put(ledger.next, "ledger");
        };
      };
    });
    if (update && typeof window !== "undefined") {
      window.dispatchEvent(new Event("atlas-device-records-changed"));
      if (update.id === "document-index") window.dispatchEvent(new Event("atlas-documents-changed"));
    }
  } finally { db.close(); }
}

export function serializeEnvelope(envelope: Envelope) {
  return JSON.stringify({format: "finance-atlas-web-enc-v1", version: envelope.version, revision: envelope.revision,
    salt: base64(envelope.salt), iv: base64(envelope.iv), ciphertext: base64(new Uint8Array(envelope.ciphertext))});
}

export async function openEncryptedBackup(text: string, passphrase: string): Promise<Ledger> {
  if (text.length > 42_000_000) throw new Error("The encrypted backup exceeds the supported size.");
  const value = JSON.parse(text);
  if (value.format === "finance-atlas-enc-v1" && value.iterations === 250000 && value.cipher === "AES-256-GCM") {
    const salt = unbase64(value.salt), iv = unbase64(value.iv);
    if (salt.length !== 16 || iv.length !== 12) throw new Error("Invalid legacy encrypted backup.");
    const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256"}, material, {name: "AES-GCM", length: 256}, false, ["decrypt"]);
    const bytes = await crypto.subtle.decrypt({name: "AES-GCM", iv}, key, unbase64(value.data));
    try {return importLedger(JSON.parse(new TextDecoder().decode(bytes)));}
    finally {new Uint8Array(bytes).fill(0);}
  }
  if (value.format !== "finance-atlas-web-enc-v1" || value.version !== 1) throw new Error("Choose a supported encrypted Finance Atlas backup.");
  const salt = unbase64(value.salt), iv = unbase64(value.iv);
  const envelope: Envelope = {version: 1, revision: value.revision, salt, iv, ciphertext: unbase64(value.ciphertext).buffer};
  return decryptVault(envelope, await deriveKey(passphrase, salt));
}

export async function preference<T>(name: string, update?: T): Promise<T | undefined> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("preferences", update === undefined ? "readonly" : "readwrite"), store = tx.objectStore("preferences");
      const request = update === undefined ? store.get(name) : update === null ? store.delete(name) : store.put(update, name);
      let result: T | undefined;
      request.onsuccess = () => {result = update === undefined ? request.result as T : update;};
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally {db.close();}
}

export async function saveSnapshot(envelope: Envelope, day: string, currentOnly = false) {
  const db = await database();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(currentOnly ? ["snapshots", storeName] : "snapshots", "readwrite");
      const store = tx.objectStore("snapshots");
      let saved = false;
      const write = () => {
        store.put(envelope, day);
        saved = true;
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result.sort().slice(0, -25)) store.delete(key);
        };
      };
      if (currentOnly) {
        const active = tx.objectStore(storeName).get("ledger");
        active.onsuccess = () => {if (active.result?.revision === envelope.revision) write();};
      } else write();
      tx.oncomplete = () => resolve(saved);
      tx.onabort = () => reject(tx.error);
    });
  } finally {db.close();}
}

export async function snapshots(): Promise<{day: string; envelope: Envelope}[]> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("snapshots", "readonly"), store = tx.objectStore("snapshots");
      const keys = store.getAllKeys(), values = store.getAll();
      tx.oncomplete = () => resolve(keys.result.map((key, i) => ({day: String(key), envelope: values.result[i] as Envelope})).reverse());
      tx.onabort = () => reject(tx.error);
    });
  } finally {db.close();}
}

const recoveryPrefix = "recovery/";
const pinPrefix = "pin/";
const unlockGuardKey = "unlock-guard";
const passphraseChars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#%";
const recoveryChars = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export type RecoverySlot = {
  version: 1;
  wrappedKey: string;
  iv: string;
  salt: string;
  createdAt: string;
};

export type PinSlot = {
  version: 1;
  salt: string;
  pinSalt: string;
  wrappedKey: string;
  iv: string;
  failures: number;
  maxAttempts: number;
  createdAt: string;
};

export type RecoverySharePayload = {
  version: 1;
  salt: string;
  iv: string;
  wrappedKey: string;
  serverSecret: string;
  createdAt: string;
};

export type RekeyCredential =
  | string
  | {recoveryKey: string}
  | {unlockedKey: CryptoKey};

export type UnlockGuard = {
  failures: number;
  lockedUntil: number;
};

function randomString(alphabet: string, length: number): string {
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  let out = "";
  const buf = new Uint8Array(length * 2);
  while (out.length < length) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < limit) {
        out += alphabet[byte % alphabet.length];
        if (out.length === length) break;
      }
    }
  }
  buf.fill(0);
  return out;
}

/**
 * Generates a high-entropy passphrase (>= 22 chars) guaranteeing uppercase, lowercase, digit, and symbol.
 */
export function generateStrongPassphrase(): string {
  const core = randomString(passphraseChars, 18);
  const guarantee =
    randomString("ABCDEFGHJKMNPQRSTUVWXYZ", 1) +
    randomString("abcdefghjkmnpqrstuvwxyz", 1) +
    randomString("23456789", 1) +
    randomString("!@#%", 1);
  const raw = core + guarantee;
  return [raw.slice(0, 5), raw.slice(5, 10), raw.slice(10, 15), raw.slice(15)].join("-");
}

export async function readUnlockGuard(): Promise<UnlockGuard> {
  const state = await preference<UnlockGuard>(unlockGuardKey);
  if (!state || typeof state.failures !== "number") return {failures: 0, lockedUntil: 0};
  return {failures: state.failures, lockedUntil: Number(state.lockedUntil) || 0};
}

export async function recordUnlockFailure(): Promise<UnlockGuard> {
  const current = await readUnlockGuard();
  const failures = current.failures + 1;
  const cooldownMs = failures >= 5 ? Math.min(300_000, 15_000 * 2 ** (failures - 5)) : 0;
  const next = {failures, lockedUntil: cooldownMs ? Date.now() + cooldownMs : 0};
  await preference(unlockGuardKey, next);
  return next;
}

export async function clearUnlockGuard(): Promise<void> {
  await preference(unlockGuardKey, {failures: 0, lockedUntil: 0});
}

async function deriveRecoveryWrapKey(recoveryInput: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const normalized = recoveryInput.trim().toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^ATLAS/, "");
  if (normalized.length < 20) throw new Error("Enter the full recovery key (for example ATLAS-XXXX-...).");
  const recoverySalt = new Uint8Array(salt.length + 12);
  recoverySalt.set(encoder.encode("atlas-rec-1:"), 0);
  recoverySalt.set(salt, 12);
  const bytes = encoder.encode(normalized);
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      {name: "PBKDF2", salt: recoverySalt, iterations: 250000, hash: "SHA-256"},
      material, {name: "AES-GCM", length: 256}, false, ["wrapKey", "unwrapKey"]
    );
  } finally {
    bytes.fill(0);
    recoverySalt.fill(0);
  }
}

export async function hasRecoverySlot(scope: string): Promise<string | undefined> {
  if (!scope) return undefined;
  const slot = await preference<RecoverySlot>(recoveryPrefix + scope);
  return slot?.version === 1 && slot.salt === scope ? slot.createdAt : undefined;
}

export async function removeRecoverySlot(scope: string): Promise<void> {
  await preference<RecoverySlot | null>(recoveryPrefix + scope, null);
}

export async function verifyVaultPassphrase(envelope: Envelope, passphrase: string, extractable = false): Promise<CryptoKey> {
  const vaultKey = await deriveKey(passphrase, envelope.salt, extractable);
  try {
    await decryptVault(envelope, vaultKey);
    return vaultKey;
  } catch (error) {
    if (error instanceof DOMException && error.name === "OperationError") {
      throw new Error("Could not verify your vault passphrase.");
    }
    throw error;
  }
}

async function derivePinWrapKey(pin: string, pinSalt: Uint8Array<ArrayBuffer>, vaultSalt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (!/^\d{4,8}$/.test(pin)) throw new Error("Enter a 4 to 8 digit numeric PIN.");
  const fullSalt = new Uint8Array(12 + pinSalt.length + vaultSalt.length);
  fullSalt.set(encoder.encode("atlas-pin-1:"), 0);
  fullSalt.set(pinSalt, 12);
  fullSalt.set(vaultSalt, 12 + pinSalt.length);
  const bytes = encoder.encode(pin);
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      {name: "PBKDF2", salt: fullSalt, iterations: 250000, hash: "SHA-256"},
      material, {name: "AES-GCM", length: 256}, false, ["wrapKey", "unwrapKey"]
    );
  } finally {
    bytes.fill(0);
    fullSalt.fill(0);
  }
}

export async function hasPinSlot(scope: string): Promise<{createdAt: string; remainingAttempts: number} | undefined> {
  if (!scope) return undefined;
  const slot = await preference<PinSlot>(pinPrefix + scope);
  if (!slot || slot.version !== 1 || slot.salt !== scope) return undefined;
  const maxAttempts = Number(slot.maxAttempts) || 5;
  const remainingAttempts = Math.max(0, maxAttempts - (Number(slot.failures) || 0));
  if (!remainingAttempts) return undefined;
  return {createdAt: slot.createdAt, remainingAttempts};
}

export async function removePinSlot(scope: string): Promise<void> {
  await preference<PinSlot | null>(pinPrefix + scope, null);
}

/**
 * Enrolls a 4-8 digit quick-unlock PIN that wraps the local vault key and auto-wipes after 5 wrong guesses.
 */
export async function enrollPinSlot(envelope: Envelope, passphrase: string, pin: string): Promise<{createdAt: string; remainingAttempts: number}> {
  const scope = base64(envelope.salt);
  const vaultKey = await verifyVaultPassphrase(envelope, passphrase, true);
  const pinSalt = crypto.getRandomValues(new Uint8Array(16));
  const wrapKey = await derivePinWrapKey(pin, pinSalt, envelope.salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("raw", vaultKey, wrapKey, {name: "AES-GCM", iv, additionalData: envelope.salt});
  const createdAt = new Date().toISOString();
  const slot: PinSlot = {
    version: 1,
    salt: scope,
    pinSalt: base64(pinSalt),
    wrappedKey: base64(new Uint8Array(wrapped)),
    iv: base64(iv),
    failures: 0,
    maxAttempts: 5,
    createdAt,
  };
  await preference(pinPrefix + scope, slot);
  return {createdAt, remainingAttempts: 5};
}

export async function unlockWithPin(envelope: Envelope, pin: string, extractable = false): Promise<CryptoKey> {
  const scope = base64(envelope.salt);
  const slot = await preference<PinSlot>(pinPrefix + scope);
  if (!slot || slot.version !== 1 || slot.salt !== scope) {
    throw new Error("No quick PIN is set for this vault on this device.");
  }
  const maxAttempts = Number(slot.maxAttempts) || 5;
  if ((Number(slot.failures) || 0) >= maxAttempts) {
    await removePinSlot(scope);
    throw new Error("Quick PIN was removed after too many failed attempts. Use your passphrase or recovery option.");
  }
  const nextFailures = (Number(slot.failures) || 0) + 1;
  await preference(pinPrefix + scope, {...slot, failures: nextFailures});
  let wrapKey: CryptoKey;
  try {
    wrapKey = await derivePinWrapKey(pin, unbase64(slot.pinSalt), envelope.salt);
  } catch (error) {
    if (nextFailures >= maxAttempts) {
      await removePinSlot(scope);
      throw new Error("Quick PIN was removed after 5 failed attempts. Use your passphrase or recovery option.");
    }
    throw error;
  }
  try {
    const key = await crypto.subtle.unwrapKey(
      "raw", unbase64(slot.wrappedKey), wrapKey,
      {name: "AES-GCM", iv: unbase64(slot.iv), additionalData: envelope.salt},
      "AES-GCM", extractable, ["encrypt", "decrypt"]
    );
    await preference(pinPrefix + scope, {...slot, failures: 0});
    return key;
  } catch {
    if (nextFailures >= maxAttempts) {
      await removePinSlot(scope);
      throw new Error("Incorrect PIN. Quick PIN removed after 5 failed attempts.");
    }
    const left = maxAttempts - nextFailures;
    throw new Error(`Incorrect PIN (${left} attempt${left === 1 ? "" : "s"} left before quick PIN resets).`);
  }
}

async function deriveShareWrapKey(serverSecret: string, recoveryPin: string, vaultSalt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (!serverSecret || serverSecret.length < 16) throw new Error("Recovery share data is incomplete.");
  if (!/^\d{4,8}$/.test(recoveryPin)) throw new Error("Enter your 4 to 8 digit recovery PIN.");
  const shareSalt = new Uint8Array(14 + vaultSalt.length);
  shareSalt.set(encoder.encode("atlas-share-1:"), 0);
  shareSalt.set(vaultSalt, 14);
  const bytes = encoder.encode(serverSecret + ":" + recoveryPin);
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      {name: "PBKDF2", salt: shareSalt, iterations: 250000, hash: "SHA-256"},
      material, {name: "AES-GCM", length: 256}, false, ["wrapKey", "unwrapKey"]
    );
  } finally {
    bytes.fill(0);
    shareSalt.fill(0);
  }
}

/**
 * Wraps the vault key using a server/script-held secret combined with a user recovery PIN.
 */
export async function createRecoveryShare(envelope: Envelope, passphrase: string, recoveryPin: string): Promise<RecoverySharePayload> {
  if (!/^\d{4,8}$/.test(recoveryPin)) throw new Error("Choose a 4 to 8 digit recovery PIN.");
  const vaultKey = await verifyVaultPassphrase(envelope, passphrase, true);
  const serverSecret = base64(crypto.getRandomValues(new Uint8Array(32)));
  const wrapKey = await deriveShareWrapKey(serverSecret, recoveryPin, envelope.salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("raw", vaultKey, wrapKey, {name: "AES-GCM", iv, additionalData: envelope.salt});
  return {
    version: 1,
    salt: base64(envelope.salt),
    iv: base64(iv),
    wrappedKey: base64(new Uint8Array(wrapped)),
    serverSecret,
    createdAt: new Date().toISOString(),
  };
}

export async function unwrapRecoveryShare(envelope: Envelope, share: RecoverySharePayload, recoveryPin: string, extractable = false): Promise<CryptoKey> {
  const scope = base64(envelope.salt);
  if (!share || share.version !== 1 || share.salt !== scope) {
    throw new Error("The recovery slot does not match this vault.");
  }
  const wrapKey = await deriveShareWrapKey(share.serverSecret, recoveryPin, envelope.salt);
  try {
    return await crypto.subtle.unwrapKey(
      "raw", unbase64(share.wrappedKey), wrapKey,
      {name: "AES-GCM", iv: unbase64(share.iv), additionalData: envelope.salt},
      "AES-GCM", extractable, ["encrypt", "decrypt"]
    );
  } catch {
    throw new Error("Recovery PIN did not match this vault.");
  }
}

/**
 * Generates a one-time Recovery Key Kit wrapping the current vault key after verifying ownership.
 */
export async function createRecoverySlot(envelope: Envelope, passphrase: string): Promise<{recoveryKey: string; createdAt: string}> {
  const scope = base64(envelope.salt);
  const vaultKey = await verifyVaultPassphrase(envelope, passphrase, true);
  const secret = randomString(recoveryChars, 24);
  const formatted = "ATLAS-" + [0, 4, 8, 12, 16, 20].map(i => secret.slice(i, i + 4)).join("-");
  const wrapKey = await deriveRecoveryWrapKey(formatted, envelope.salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("raw", vaultKey, wrapKey, {name: "AES-GCM", iv, additionalData: envelope.salt});
  const createdAt = new Date().toISOString();
  const slot: RecoverySlot = {
    version: 1,
    wrappedKey: base64(new Uint8Array(wrapped)),
    iv: base64(iv),
    salt: scope,
    createdAt
  };
  await preference(recoveryPrefix + scope, slot);
  return {recoveryKey: formatted, createdAt};
}

export async function unlockWithRecoveryKey(envelope: Envelope, recoveryInput: string, extractable = false): Promise<CryptoKey> {
  const scope = base64(envelope.salt);
  const slot = await preference<RecoverySlot>(recoveryPrefix + scope);
  if (!slot || slot.salt !== scope) throw new Error("No recovery key is configured for this vault on this device.");
  const wrapKey = await deriveRecoveryWrapKey(recoveryInput, envelope.salt);
  return crypto.subtle.unwrapKey(
    "raw", unbase64(slot.wrappedKey), wrapKey,
    {name: "AES-GCM", iv: unbase64(slot.iv), additionalData: envelope.salt},
    "AES-GCM", extractable, ["encrypt", "decrypt"]
  );
}

/**
 * Atomically rotates the vault passphrase, salt, ledger envelope, and all local encrypted deviceRecords.
 */
export async function rekeyVaultPassphrase(
  envelope: Envelope,
  credential: RekeyCredential,
  nextPassphrase: string,
  extractable = false
): Promise<{envelope: Envelope; key: CryptoKey; ledger: Ledger}> {
  if (nextPassphrase.length < 12) throw new Error("Choose a new passphrase of at least 12 characters.");
  const oldKey = typeof credential === "string"
    ? await deriveKey(credential, envelope.salt, false)
    : "recoveryKey" in credential
      ? await unlockWithRecoveryKey(envelope, credential.recoveryKey)
      : credential.unlockedKey;
  let ledger: Ledger;
  try {
    ledger = await decryptVault(envelope, oldKey);
  } catch (error) {
    if (error instanceof DOMException && error.name === "OperationError") {
      throw new Error("Current passphrase is incorrect.");
    }
    throw error;
  }

  const newSalt = crypto.getRandomValues(new Uint8Array(16));
  const newKey = await deriveKey(nextPassphrase, newSalt, extractable);
  const ledgerBytes = encoder.encode(JSON.stringify(ledger));
  const newIv = crypto.getRandomValues(new Uint8Array(12));
  let newCiphertext: ArrayBuffer;
  try {
    newCiphertext = await crypto.subtle.encrypt({name: "AES-GCM", iv: newIv, additionalData: aad}, newKey, ledgerBytes);
  } finally {
    ledgerBytes.fill(0);
  }
  const nextEnvelope: Envelope = {
    version: 1,
    revision: crypto.randomUUID(),
    salt: newSalt,
    iv: newIv,
    ciphertext: newCiphertext
  };

  await decryptVault(nextEnvelope, newKey);
  const oldScope = base64(envelope.salt);
  const newScope = base64(newSalt);
  const db = await database();
  try {
    const oldRecords = await new Promise<{oldKeyName: string; id: string; value: SealedRecord}[]>((resolve, reject) => {
      const tx = db.transaction(recordsStore, "readonly");
      const req = tx.objectStore(recordsStore).openCursor(scopeRange(oldScope));
      const items: {oldKeyName: string; id: string; value: SealedRecord}[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const fullKey = String(cursor.key);
        items.push({oldKeyName: fullKey, id: fullKey.slice(oldScope.length + 1), value: cursor.value as SealedRecord});
        cursor.continue();
      };
      tx.oncomplete = () => resolve(items);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });

    const migratedRecords: {oldKeyName: string; newKeyName: string; value: SealedRecord}[] = [];
    for (const entry of oldRecords) {
      const clear = await crypto.subtle.decrypt(
        {name: "AES-GCM", iv: entry.value.iv, additionalData: deviceAad(entry.oldKeyName)},
        oldKey, entry.value.data
      );
      try {
        const newKeyName = newScope + "/" + entry.id;
        const recordIv = crypto.getRandomValues(new Uint8Array(12));
        const sealedData = await crypto.subtle.encrypt(
          {name: "AES-GCM", iv: recordIv, additionalData: deviceAad(newKeyName)},
          newKey, clear
        );
        migratedRecords.push({oldKeyName: entry.oldKeyName, newKeyName, value: {iv: recordIv, data: sealedData}});
      } finally {
        new Uint8Array(clear).fill(0);
      }
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([storeName, recordsStore, "preferences"], "readwrite");
      const ledgerStore = tx.objectStore(storeName);
      const devStore = tx.objectStore(recordsStore);
      const prefStore = tx.objectStore("preferences");
      let conflict = false;
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(conflict ? new Error("The workspace changed in another tab. Try again.") : tx.error);
      const existingReq = ledgerStore.get("ledger");
      existingReq.onsuccess = () => {
        const current = existingReq.result as Envelope | undefined;
        if (current?.revision !== envelope.revision) {
          conflict = true;
          tx.abort();
          return;
        }
        const versions = new Map(oldRecords.map(item => [item.oldKeyName, deviceVersion(item.value)]));
        const check = devStore.openCursor(scopeRange(oldScope));
        check.onsuccess = () => {
          const cursor = check.result;
          if (cursor) {
            const name = String(cursor.key);
            if (versions.get(name) !== deviceVersion(cursor.value)) {conflict = true;tx.abort();return;}
            versions.delete(name);
            cursor.continue();
            return;
          }
          if (versions.size) {conflict = true;tx.abort();return;}
          ledgerStore.put(nextEnvelope, "ledger");
          for (const item of migratedRecords) {
            devStore.delete(item.oldKeyName);
            devStore.put(item.value, item.newKeyName);
          }
          prefStore.delete("passkey/" + oldScope);
          prefStore.delete(recoveryPrefix + oldScope);
          prefStore.delete(pinPrefix + oldScope);
        };
      };
    });
  } finally {
    db.close();
  }
  await forgetSession().catch(() => {});
  return {envelope: nextEnvelope, key: newKey, ledger};
}
