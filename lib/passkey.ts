import { base64, unbase64 } from "./files.ts";
import { decryptVault, preference, verifyVaultPassphrase, type Envelope } from "./vault.ts";

export type PasskeySlot = {
  version: 1;
  credentialId: string;
  wrappedKey: string;
  iv: string;
  salt: string;
  createdAt: string;
  label: string;
};

const prfDomainInfo = new TextEncoder().encode("finance-atlas-passkey-wrap-v1");
const passkeyPrefix = "passkey/";

type PrfResults = {
  prf?: {
    enabled?: boolean;
    results?: { first?: ArrayBuffer | ArrayBufferView };
  };
};

function prfInputForSalt(salt: Uint8Array<ArrayBuffer>): ArrayBuffer {
  const input = new Uint8Array(prfDomainInfo.length + salt.length);
  input.set(prfDomainInfo, 0);
  input.set(salt, prfDomainInfo.length);
  return input.buffer;
}

function toArrayBuffer(value: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (value instanceof ArrayBuffer) return value;
  const copy = new Uint8Array(value.byteLength);
  copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  return copy.buffer;
}

async function derivePrfWrappingKey(prfOutput: ArrayBuffer | ArrayBufferView, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const raw = toArrayBuffer(prfOutput);
  const material = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  try {
    return await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: prfDomainInfo },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["wrapKey", "unwrapKey"]
    );
  } finally {
    new Uint8Array(raw).fill(0);
  }
}

export function passkeySupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function"
  );
}

export async function getEnrolledPasskeys(scope: string): Promise<PasskeySlot[]> {
  if (!scope) return [];
  const raw = await preference<PasskeySlot | PasskeySlot[]>(passkeyPrefix + scope);
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.filter(slot => Boolean(slot && slot.version === 1 && slot.salt === scope && typeof slot.credentialId === "string"));
}

export async function getEnrolledPasskey(scope: string): Promise<PasskeySlot | undefined> {
  return (await getEnrolledPasskeys(scope))[0];
}

export async function removePasskey(scope: string, credentialId?: string): Promise<void> {
  if (!credentialId) {
    await preference<PasskeySlot[] | null>(passkeyPrefix + scope, null);
    return;
  }
  const remaining = (await getEnrolledPasskeys(scope)).filter(slot => slot.credentialId !== credentialId);
  await preference<PasskeySlot[] | null>(passkeyPrefix + scope, remaining.length ? remaining : null);
}

/**
 * Enroll a device passkey (WebAuthn PRF) that can unwrap the local vault key
 * after verifying ownership with the current vault passphrase or unlocked key.
 */
export async function enrollPasskey(
  envelope: Envelope,
  credential: string | CryptoKey,
  accountHint = "Finance Atlas Vault",
  label = "Device biometric passkey"
): Promise<PasskeySlot> {
  if (!passkeySupported()) throw new Error("Passkeys require a modern browser on HTTPS or localhost.");
  const scope = base64(envelope.salt);
  let vaultKey: CryptoKey;
  if (typeof credential === "string") {
    vaultKey = await verifyVaultPassphrase(envelope, credential, true);
  } else {
    await decryptVault(envelope, credential);
    vaultKey = credential;
  }
  const existing = await getEnrolledPasskeys(scope);
  if (existing.length >= 5) throw new Error("Up to 5 passkeys can be enrolled for this vault.");

  const userId = crypto.getRandomValues(new Uint8Array(16));
  const createChallenge = crypto.getRandomValues(new Uint8Array(32));
  const prfEvalInput = prfInputForSalt(envelope.salt);

  const created = (await navigator.credentials.create({
    publicKey: {
      challenge: createChallenge,
      rp: { name: "Finance Atlas", id: window.location.hostname },
      user: {
        id: userId,
        name: accountHint,
        displayName: accountHint,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      excludeCredentials: existing.map(slot => ({ id: unbase64(slot.credentialId), type: "public-key" as const })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      timeout: 60_000,
      extensions: { prf: { eval: { first: prfEvalInput } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;

  if (!created) throw new Error("Passkey setup was cancelled.");

  const createExt = created.getClientExtensionResults() as PrfResults;
  let prfSecret = createExt.prf?.results?.first;

  // Some authenticators expose prf.enabled during create() and only emit results.first on get().
  if (!prfSecret && createExt.prf?.enabled !== false) {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rpId: window.location.hostname,
        allowCredentials: [{ id: created.rawId, type: "public-key" }],
        userVerification: "required",
        timeout: 60_000,
        extensions: { prf: { eval: { first: prfEvalInput } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!assertion) throw new Error("Passkey verification was cancelled.");
    prfSecret = (assertion.getClientExtensionResults() as PrfResults).prf?.results?.first;
  }

  if (!prfSecret) {
    throw new Error("This authenticator does not support encrypted vault unlock (WebAuthn PRF). Use your passphrase or recovery key instead.");
  }

  const wrapKey = await derivePrfWrappingKey(prfSecret, envelope.salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("raw", vaultKey, wrapKey, {
    name: "AES-GCM",
    iv,
    additionalData: envelope.salt,
  });

  const credentialId = base64(new Uint8Array(created.rawId));
  const slot: PasskeySlot = {
    version: 1,
    credentialId,
    wrappedKey: base64(new Uint8Array(wrapped)),
    iv: base64(iv),
    salt: scope,
    createdAt: new Date().toISOString(),
    label: label.trim() || "Device biometric passkey",
  };
  const nextSlots = [...existing.filter(item => item.credentialId !== credentialId), slot];
  await preference(passkeyPrefix + scope, nextSlots);
  return slot;
}

/**
 * Unwrap the local AES-256-GCM vault key using an enrolled WebAuthn PRF passkey.
 */
export async function unlockWithPasskey(envelope: Envelope, extractable = false, credentialId?: string): Promise<CryptoKey> {
  if (!passkeySupported()) throw new Error("Passkey unlock is unavailable on this browser.");
  const scope = base64(envelope.salt);
  const slots = await getEnrolledPasskeys(scope);
  const candidates = credentialId ? slots.filter(slot => slot.credentialId === credentialId) : slots;
  if (!candidates.length) throw new Error("No passkey is registered for this workspace.");

  const prfEvalInput = prfInputForSalt(envelope.salt);
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: window.location.hostname,
      allowCredentials: candidates.map(slot => ({ id: unbase64(slot.credentialId), type: "public-key" as const })),
      userVerification: "required",
      timeout: 60_000,
      extensions: { prf: { eval: { first: prfEvalInput } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;

  if (!assertion) throw new Error("Passkey sign-in was cancelled.");
  const usedId = base64(new Uint8Array(assertion.rawId));
  const slot = candidates.find(item => item.credentialId === usedId) ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!slot) throw new Error("Presented passkey is not enrolled for this vault.");
  const prfSecret = (assertion.getClientExtensionResults() as PrfResults).prf?.results?.first;
  if (!prfSecret) throw new Error("Could not read encrypted key material from this passkey.");

  const wrapKey = await derivePrfWrappingKey(prfSecret, envelope.salt);
  return crypto.subtle.unwrapKey(
    "raw",
    unbase64(slot.wrappedKey),
    wrapKey,
    { name: "AES-GCM", iv: unbase64(slot.iv), additionalData: envelope.salt },
    "AES-GCM",
    extractable,
    ["encrypt", "decrypt"]
  );
}
