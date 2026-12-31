import {preference, type RecoverySharePayload} from "./vault";

export type AppsScriptRecoveryConfig = {
  scriptUrl: string;
  emailHint: string;
  scope: string;
  createdAt: string;
};

const prefPrefix = "apps-script-recovery/";
const latestPref = "apps-script-recovery-latest";

export function validAppsScriptUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === "https:" &&
      url.hostname === "script.google.com" &&
      /^\/macros\/s\/[A-Za-z0-9_-]{10,}\/exec$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export async function readAppsScriptConfig(scope?: string): Promise<AppsScriptRecoveryConfig | undefined> {
  if (scope) {
    const scoped = await preference<AppsScriptRecoveryConfig | null>(prefPrefix + scope);
    if (scoped?.scriptUrl && scoped.scope === scope) return scoped;
  }
  const latest = await preference<AppsScriptRecoveryConfig | null>(latestPref);
  if (!latest?.scriptUrl) return undefined;
  if (scope && latest.scope !== scope) return undefined;
  return latest;
}

export async function readLatestAppsScriptConfig(): Promise<AppsScriptRecoveryConfig | undefined> {
  const latest = await preference<AppsScriptRecoveryConfig | null>(latestPref);
  return latest?.scriptUrl ? latest : undefined;
}

export async function saveAppsScriptConfig(config: AppsScriptRecoveryConfig): Promise<void> {
  await preference(prefPrefix + config.scope, config);
  await preference(latestPref, config);
}

export async function removeAppsScriptConfig(scope: string): Promise<void> {
  await preference<AppsScriptRecoveryConfig | null>(prefPrefix + scope, null);
  const latest = await preference<AppsScriptRecoveryConfig | null>(latestPref);
  if (latest?.scope === scope) {
    await preference<AppsScriptRecoveryConfig | null>(latestPref, null);
  }
}

async function callAppsScript<T extends {ok?: boolean; error?: string}>(
  scriptUrl: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const url = scriptUrl.trim();
  if (!validAppsScriptUrl(url)) {
    throw new Error("Enter a valid Google Apps Script Web App URL (https://script.google.com/macros/s/.../exec).");
  }
  // Use text/plain to keep CORS a simple request because Apps Script Web Apps do not serve OPTIONS preflight.
  const response = await fetch(url, {
    method: "POST",
    mode: "cors",
    redirect: "follow",
    cache: "no-store",
    credentials: "omit",
    signal: signal ?? AbortSignal.timeout(30_000),
    headers: {"Content-Type": "text/plain;charset=UTF-8"},
    body: JSON.stringify(payload),
  });
  let data: T | null = null;
  try {
    data = (await response.json()) as T;
  } catch {
    throw new Error("Apps Script returned an unexpected response. Confirm the Web App is deployed with 'Anyone' access.");
  }
  if (!response.ok || data?.ok === false) {
    throw new Error(data?.error || `Apps Script error (HTTP ${response.status}).`);
  }
  return data;
}

export async function enrollAppsScriptRecovery(
  scriptUrl: string,
  email: string,
  share: RecoverySharePayload,
  signal?: AbortSignal
): Promise<{maskedEmail: string}> {
  const result = await callAppsScript<{ok: boolean; maskedEmail?: string}>(
    scriptUrl,
    {action: "enroll", scope: share.salt, email: email.trim(), slot: share},
    signal
  );
  const maskedEmail = result.maskedEmail || email.trim();
  await saveAppsScriptConfig({
    scriptUrl: scriptUrl.trim(),
    emailHint: maskedEmail,
    scope: share.salt,
    createdAt: share.createdAt,
  });
  return {maskedEmail};
}

export async function requestAppsScriptOtp(
  scriptUrl: string,
  scope?: string,
  signal?: AbortSignal
): Promise<{maskedEmail: string}> {
  const result = await callAppsScript<{ok: boolean; maskedEmail?: string}>(
    scriptUrl,
    {action: "sendOtp", ...(scope ? {scope} : {})},
    signal
  );
  return {maskedEmail: result.maskedEmail || "your recovery email"};
}

export async function verifyAppsScriptOtp(
  scriptUrl: string,
  otp: string,
  scope?: string,
  signal?: AbortSignal
): Promise<{slot: RecoverySharePayload; maskedEmail?: string}> {
  const cleanOtp = otp.replace(/\D/g, "");
  if (!/^\d{6}$/.test(cleanOtp)) throw new Error("Enter the 6-digit OTP code from your email.");
  const result = await callAppsScript<{ok: boolean; slot?: RecoverySharePayload; maskedEmail?: string}>(
    scriptUrl,
    {action: "verifyOtp", otp: cleanOtp, ...(scope ? {scope} : {})},
    signal
  );
  if (!result.slot || result.slot.version !== 1) {
    throw new Error("Apps Script did not return a valid recovery share.");
  }
  return {slot: result.slot, maskedEmail: result.maskedEmail};
}

export async function revokeAppsScriptRecovery(
  scriptUrl: string,
  scope?: string,
  signal?: AbortSignal
): Promise<void> {
  await callAppsScript<{ok: boolean}>(
    scriptUrl,
    {action: "revoke", ...(scope ? {scope} : {})},
    signal
  );
}

export const appsScriptOtpTemplate = `// Finance Atlas — Email OTP Vault Recovery Web App (Google Apps Script)
// 1. Open https://script.google.com and create a new project.
// 2. Paste this file into Code.gs and save.
// 3. Click Deploy -> New deployment -> Web app:
//    Execute as: Me | Who has access: Anyone
// 4. Copy the /exec Web App URL into Finance Atlas -> Settings -> Security & data.

const SLOT_KEY = "ATLAS_RECOVERY_SLOT";
const EMAIL_KEY = "ATLAS_RECOVERY_EMAIL";
const OTP_KEY = "ATLAS_OTP_CHALLENGE";
const OTP_TTL_SECONDS = 600;
const MAX_OTP_ATTEMPTS = 5;

function jsonReply(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function maskEmail(email) {
  const parts = String(email || "").split("@");
  if (parts.length !== 2) return "your recovery email";
  const local = parts[0];
  return (local.slice(0, 2) || "*") + "***@" + parts[1];
}

function sha256Hex(value) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value);
  return raw.map(b => ((b < 0 ? b + 256 : b).toString(16).padStart(2, "0"))).join("");
}

function generateOtp() {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + ":" + Date.now() + ":" + Math.random()
  );
  const num = ((digest[0] & 0xff) << 24 | (digest[1] & 0xff) << 16 | (digest[2] & 0xff) << 8 | (digest[3] & 0xff)) >>> 0;
  return String(num % 1000000).padStart(6, "0");
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    const props = PropertiesService.getScriptProperties();
    const cache = CacheService.getScriptCache();

    if (body.action === "enroll") {
      if (!body.slot || body.slot.version !== 1 || !body.slot.salt || !body.slot.wrappedKey || !body.slot.serverSecret) {
        return jsonReply({ok: false, error: "Invalid recovery share payload."});
      }
      const targetEmail = String(body.email || Session.getActiveUser().getEmail() || "").trim();
      if (!targetEmail || targetEmail.indexOf("@") === -1) {
        return jsonReply({ok: false, error: "Provide a valid recovery email address."});
      }
      props.setProperty(SLOT_KEY, JSON.stringify(body.slot));
      props.setProperty(EMAIL_KEY, targetEmail);
      cache.remove(OTP_KEY);
      return jsonReply({ok: true, maskedEmail: maskEmail(targetEmail)});
    }

    if (body.action === "sendOtp") {
      const slotRaw = props.getProperty(SLOT_KEY);
      const email = props.getProperty(EMAIL_KEY) || Session.getActiveUser().getEmail();
      if (!slotRaw || !email) {
        return jsonReply({ok: false, error: "No recovery share is enrolled in this Apps Script."});
      }
      const slot = JSON.parse(slotRaw);
      if (body.scope && slot.salt !== body.scope) {
        return jsonReply({ok: false, error: "This Apps Script recovery share belongs to a different vault."});
      }
      const otp = generateOtp();
      const challenge = {hash: sha256Hex(otp + ":" + slot.salt), attempts: 0};
      cache.put(OTP_KEY, JSON.stringify(challenge), OTP_TTL_SECONDS);
      MailApp.sendEmail({
        to: email,
        subject: "Finance Atlas Vault Recovery Code: " + otp,
        body: "Your Finance Atlas vault recovery code is: " + otp + "\\n\\n"
          + "This code expires in 10 minutes. You will also need your Recovery PIN to unlock the vault.\\n"
          + "If you did not request this, you can safely ignore this email."
      });
      return jsonReply({ok: true, maskedEmail: maskEmail(email)});
    }

    if (body.action === "verifyOtp") {
      const slotRaw = props.getProperty(SLOT_KEY);
      const challengeRaw = cache.get(OTP_KEY);
      if (!slotRaw) return jsonReply({ok: false, error: "No recovery share is enrolled."});
      if (!challengeRaw) return jsonReply({ok: false, error: "OTP expired or not requested. Request a new code."});
      const slot = JSON.parse(slotRaw);
      if (body.scope && slot.salt !== body.scope) {
        return jsonReply({ok: false, error: "This Apps Script recovery share belongs to a different vault."});
      }
      const challenge = JSON.parse(challengeRaw);
      const candidateHash = sha256Hex(String(body.otp || "").trim() + ":" + slot.salt);
      if (candidateHash !== challenge.hash) {
        challenge.attempts = (challenge.attempts || 0) + 1;
        if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
          cache.remove(OTP_KEY);
          return jsonReply({ok: false, error: "Too many wrong OTP attempts. Request a new code."});
        }
        cache.put(OTP_KEY, JSON.stringify(challenge), OTP_TTL_SECONDS);
        return jsonReply({ok: false, error: "Incorrect OTP (" + (MAX_OTP_ATTEMPTS - challenge.attempts) + " attempts left)."});
      }
      cache.remove(OTP_KEY);
      return jsonReply({ok: true, slot: slot, maskedEmail: maskEmail(props.getProperty(EMAIL_KEY))});
    }

    if (body.action === "revoke") {
      props.deleteProperty(SLOT_KEY);
      props.deleteProperty(EMAIL_KEY);
      cache.remove(OTP_KEY);
      return jsonReply({ok: true});
    }

    return jsonReply({ok: false, error: "Unsupported action."});
  } catch (err) {
    return jsonReply({ok: false, error: String(err && err.message ? err.message : err)});
  }
}
`;
