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
export async function rememberSession(passphrase: string, salt: Uint8Array<ArrayBuffer>, idleMinutes = 30) {
  await forgetSession();
  const token = crypto.randomUUID();
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const wrappingKey = await crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["wrapKey"]);
  const key = await deriveKey(passphrase, salt, true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("raw", key, wrappingKey, {name: "AES-GCM", iv, additionalData: salt});
  const minutes = [5, 15, 30].includes(idleMinutes) ? idleMinutes : 30;
  await preference("session/" + token, {wrapped, iv, salt: base64(salt), expires: Date.now() + minutes * 60_000});
  sessionStorage.setItem(resumeToken, JSON.stringify({token, secret: base64(secret)}));
  secret.fill(0);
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

export async function deviceRecord<T>(scope: string, id: string, key: CryptoKey, value?: T): Promise<T | undefined> {
  const db = await database();
  const recordId = scope + "/" + id;
  const additionalData = deviceAad(recordId);
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = value === undefined ? undefined : {
      iv, data: await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData}, key, new TextEncoder().encode(JSON.stringify(value)))
    };
    const result = await new Promise<SealedRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(recordsStore, sealed ? "readwrite" : "readonly");
      const collection = tx.objectStore(recordsStore);
      const request = sealed ? collection.put(sealed, recordId) : collection.get(recordId);
      tx.oncomplete = () => resolve(sealed ? undefined : request.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? Error("Local storage could not be updated."));
    });
    if (sealed && typeof window !== "undefined") window.dispatchEvent(new Event("atlas-device-records-changed"));
    if (!result) return value;
    const clear = await crypto.subtle.decrypt({name: "AES-GCM", iv: result.iv, additionalData}, key, result.data);
    try {return JSON.parse(decoder.decode(clear)) as T;}
    finally {new Uint8Array(clear).fill(0);}
  } finally {db.close();}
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

export async function saveVault(ledger: Ledger, key: CryptoKey, salt: Uint8Array<ArrayBuffer>, expected: string | null): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(JSON.stringify(ledger));
  if (bytes.length > 30_000_000) throw new Error("The workspace exceeds 30 MB. Export an archive and remove older receipt files before saving.");
  let ciphertext: ArrayBuffer;
  try {
    ciphertext = await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: aad}, key, bytes);
  } finally { bytes.fill(0); }
  const next: Envelope = { version: 1, revision: crypto.randomUUID(), salt, iv, ciphertext };
  await installVault(next, expected);
  return next;
}

// Callers changing the vault from a cloud snapshot must decrypt and validate it first.
export async function installVault(next: Envelope, expected: string | null): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const objectStore = tx.objectStore(storeName);
      const request = objectStore.get("ledger");
      let conflict = false;
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(conflict
        ? new Error("The workspace changed in another tab. Lock and reopen it before saving.")
        : tx.error ?? new Error("The encrypted workspace could not be saved."));
      request.onsuccess = () => {
        const existing = request.result as Envelope | undefined;
        if ((existing?.revision ?? null) !== expected) {
          conflict = true;
          tx.abort();
          return;
        }
        objectStore.put(next, "ledger");
      };
    });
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
      const request = update === undefined ? store.get(name) : store.put(update, name);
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
