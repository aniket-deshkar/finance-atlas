import type {Auth} from "firebase/auth";
import {desktopInvoke, isDesktop} from "./desktop.ts";
import {base64} from "./files.ts";

export type CloudIdentity = {
  uid: string;
  email: string | null;
  name: string | null;
};

const apiKey = process.env.NEXT_PUBLIC_ATLAS_FIREBASE_API_KEY;
const projectId = process.env.NEXT_PUBLIC_ATLAS_FIREBASE_PROJECT;
const origin = process.env.NEXT_PUBLIC_ATLAS_ORIGIN;
const siteName = origin && /^https:\/\/([a-z0-9-]+)\.(?:web\.app|firebaseapp\.com)$/.exec(origin)?.[1];
const altOrigin = siteName ? `https://${siteName}.firebaseapp.com` : undefined;
const authDomain = origin && siteName ? new URL(origin).hostname : undefined;
const matchesCloudOrigin = () => typeof window !== "undefined" && Boolean(origin && (window.location.origin === origin || window.location.origin === altOrigin));
const apiOrigin = () => !isDesktop() && matchesCloudOrigin() ? window.location.origin : (origin ?? "");
export const cloudConfigured = process.env.NEXT_PUBLIC_ATLAS_DEMO !== "true" && Boolean(apiKey && projectId && authDomain);
let auth: Auth | undefined;
let sdk: Promise<{client: Auth; firebase: typeof import("firebase/auth")}> | undefined;
const redirectKey = "atlas-google-sign-in";
let redirectResult: Promise<boolean> | undefined;

export function getCloudUser(): CloudIdentity | null {
  const user = auth?.currentUser;
  return user ? {uid: user.uid, email: user.email, name: user.displayName} : null;
}

async function getCloudAuth() {
  if (!cloudConfigured) throw Error("Cloud access has not been configured for this build.");
  sdk ??= Promise.all([import("firebase/app"), import("firebase/auth")]).then(([app, firebase]) => {
    const client = firebase.initializeAuth(app.initializeApp({apiKey, authDomain, projectId}, "finance-atlas-cloud"), {
      persistence: isDesktop() ? firebase.inMemoryPersistence : firebase.browserSessionPersistence,
      ...(isDesktop() ? {} : {popupRedirectResolver: firebase.browserPopupRedirectResolver})
    });
    auth = client;
    return {client, firebase};
  }).catch(error => {
    sdk = undefined;
    throw error;
  });
  return sdk;
}

export async function getCloudFirebaseApp() {
  const {client} = await getCloudAuth();
  return client.app;
}

function toUrlBase64(bytes: Uint8Array) {
  return base64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function requireWebCloudOrigin() {
  if (!matchesCloudOrigin()) throw Error("Open the configured Finance Atlas cloud site in your browser to sign in.");
}

export async function startWebCloudSignIn(signal: AbortSignal): Promise<void> {
  requireWebCloudOrigin();
  const {client, firebase} = await getCloudAuth();
  signal.throwIfAborted();
  const provider = new firebase.GoogleAuthProvider();
  provider.setCustomParameters({prompt: "select_account"});
  try {
    await firebase.signInWithPopup(client, provider);
    signal.throwIfAborted();
    try {
      await checkedJson(await cloudFetch("/v1/sync/head", {signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)])}));
      return;
    } catch (error) {
      await firebase.signOut(client).catch(() => {});
      throw error;
    }
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      throw Error("Google sign-in was cancelled.");
    }
    if (code !== "auth/popup-blocked" && code !== "auth/operation-not-supported-in-this-environment") {
      throw error;
    }
    sessionStorage.setItem(redirectKey, location.pathname);
    const returnFromHistory = (event: PageTransitionEvent) => {if (event.persisted) location.reload();};
    window.addEventListener("pageshow", returnFromHistory);
    try {
      await firebase.signInWithRedirect(client, provider);
    } catch (redirectError) {
      sessionStorage.removeItem(redirectKey);
      window.removeEventListener("pageshow", returnFromHistory);
      throw redirectError;
    }
  }
}

export function resumeWebCloudSignIn(): Promise<boolean> {
  if (!cloudConfigured || isDesktop() || !matchesCloudOrigin()) return Promise.resolve(false);
  if (redirectResult) return redirectResult;
  if (sessionStorage.getItem(redirectKey) !== location.pathname) return Promise.resolve(false);
  sessionStorage.removeItem(redirectKey);
  redirectResult = (async () => {
    requireWebCloudOrigin();
    const {client, firebase} = await getCloudAuth();
    try {
      const result = await firebase.getRedirectResult(client);
      if (!result) throw Error("Google sign-in did not finish. Try again in Chrome or Safari.");
      await checkedJson(await cloudFetch("/v1/sync/head", {signal: AbortSignal.timeout(20_000)}));
      return true;
    } catch (error) {
      await firebase.signOut(client).catch(() => {});
      throw error;
    }
  })();
  return redirectResult;
}

export async function connectCloud(signal: AbortSignal) {
  if (!isDesktop()) return startWebCloudSignIn(signal);
  const {client, firebase} = await getCloudAuth();
  try {
    signal.throwIfAborted();
    const verifier = toUrlBase64(crypto.getRandomValues(new Uint8Array(32)));
    const state = toUrlBase64(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = toUrlBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    signal.throwIfAborted();
    const code = await desktopInvoke<string>("desktop_pair", {challenge, state});
    signal.throwIfAborted();
    const response = await cloudFetch("/v1/auth/desktop/exchange", json({code, verifier}, signal), false);
    const {token} = await checkedJson<{token: string}>(response);
    signal.throwIfAborted();
    await firebase.signInWithCustomToken(client, token);
    signal.throwIfAborted();
    await checkedJson(await cloudFetch("/v1/sync/head", {signal}));
  } catch (error) {
    await firebase.signOut(client);
    throw error;
  }
}

export async function disconnectCloud() {
  if (sdk) {
    const {client, firebase} = await getCloudAuth();
    await firebase.signOut(client);
  }
}

export const cloudConnected = () => Boolean(auth?.currentUser);

export async function restoreCloudConnection() {
  if (!cloudConfigured || (!isDesktop() && !matchesCloudOrigin())) return false;
  const {client} = await getCloudAuth();
  await client.authStateReady();
  return Boolean(client.currentUser);
}

export function watchCloudConnection(listener: (connected: boolean, user: CloudIdentity | null) => void) {
  if (!cloudConfigured || (!isDesktop() && !matchesCloudOrigin())) {
    listener(false, null);
    return () => {};
  }
  let closed = false;
  let stop: (() => void) | undefined;
  void getCloudAuth().then(({client, firebase}) => {
    if (!closed) stop = firebase.onAuthStateChanged(client, user => {
      if (!closed) listener(Boolean(user), user ? {uid: user.uid, email: user.email, name: user.displayName} : null);
    });
  }).catch(() => {if (!closed) listener(false, null);});
  return () => {closed = true;stop?.();};
}

const appCheckSiteKey = process.env.NEXT_PUBLIC_FIREBASE_APP_CHECK_KEY || "";
let appCheckPromise: Promise<string | null> | null = null;

async function resolveOptionalAppCheckToken(app: Parameters<typeof import("firebase/app-check").initializeAppCheck>[0]): Promise<string | null> {
  if (!appCheckSiteKey || typeof window === "undefined") return null;
  if (!appCheckPromise) {
    appCheckPromise = (async () => {
      const {initializeAppCheck, ReCaptchaV3Provider, getToken} = await import("firebase/app-check");
      const instance = initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(appCheckSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
      const result = await getToken(instance, false);
      return result.token || null;
    })().catch(() => null);
  }
  const token = await appCheckPromise;
  if (!token) appCheckPromise = null;
  return token;
}

export function json(body: unknown, signal?: AbortSignal): RequestInit {
  return {method: "POST", signal, headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)};
}

export async function cloudFetch(path: string, init: RequestInit = {}, authorized = true) {
  if (!cloudConfigured || !path.startsWith("/v1/") || (!isDesktop() && !matchesCloudOrigin()))
    throw Error("Open the configured Finance Atlas cloud site to use this feature.");
  const headers = new Headers(init.headers);
  if (authorized) {
    const {client} = await getCloudAuth();
    await client.authStateReady();
    init.signal?.throwIfAborted();
    const user = client.currentUser;
    if (!user) throw Error("Sign in with Google first.");
    headers.set("Authorization", "Bearer " + await user.getIdToken());
    const appCheckToken = await resolveOptionalAppCheckToken(client.app);
    if (appCheckToken) headers.set("X-Firebase-AppCheck", appCheckToken);
    init.signal?.throwIfAborted();
  }
  return fetch(apiOrigin() + path, {...init, headers, cache: "no-store", credentials: "omit", redirect: "error"});
}

export async function checkedJson<T = unknown>(response: Response): Promise<T> {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    if (response.status === 403 && data?.code === "owner_not_configured") {
      throw Error("Google sign-in succeeded. Copy your User UID from Firebase Authentication → Users, set ATLAS_OWNER_UID on the Finance Atlas API, then connect again.");
    }
    if (response.status === 401 || response.status === 403) throw Error("Cloud access denied. Sign in with the configured owner account.");
    if (response.status === 429) {
      const retry = Number(response.headers.get("Retry-After"));
      const wait = Number.isFinite(retry) && retry > 0 ? ` Retry after ${Math.ceil(retry)}s.` : " Wait a moment before trying again.";
      throw Error((typeof data?.error === "string" && data.error !== "Too Many Requests" ? data.error : "Too many cloud requests.") + wait);
    }
    if (response.status === 503) throw Error(typeof data?.error === "string" ? data.error : "Finance Atlas Cloud is temporarily busy. Your local vault remains available.");
    throw Error(typeof data?.error === "string" ? data.error : "Finance Atlas Cloud is unavailable.");
  }
  return response.json() as Promise<T>;
}
