import {checkedJson, cloudConfigured, cloudConnected, cloudFetch, getCloudFirebaseApp, json} from "./cloud.ts";
import {collectCalendarEvents} from "./ics.ts";
import {row, type Ledger} from "./ledger.ts";

export const webPushVapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || "";

export type PushReminderSchedule = {
  id: string;
  title: string;
  dueDate: string;
  kind: string;
  offsets: number[];
};

export type PushStatusResponse = {
  pushEnabled: boolean;
  registeredDevices: number;
  schedulesCount: number;
  updatedAt: string | null;
  lastDispatchedAt: string | null;
};

export type PushDispatchResponse = {
  sent: number;
  failed: number;
  registeredDevices: number;
  dueCount: number;
  skippedReason?: string;
  lastDispatchedAt?: string;
};

export function collectPushReminderSchedules(
  ledger: Ledger,
  asOf: string,
  options: {hideAmounts?: boolean; offsets?: number[]} = {}
): PushReminderSchedule[] {
  const integrations = row(ledger.settings.integrations);
  const rawOffsets = options.offsets ?? (Array.isArray(integrations.calendarReminderOffsets)
    ? (integrations.calendarReminderOffsets as unknown[]).map(Number)
    : [0, 3]);
  const offsets = [...new Set(rawOffsets.filter(n => Number.isInteger(n) && n >= 0 && n <= 30))].sort((a, b) => a - b).slice(0, 5);
  const finalOffsets = offsets.length ? offsets : [0];
  const hideAmounts = options.hideAmounts ?? Boolean(row(ledger.settings.dailyV6).hideIcsAmounts);

  return collectCalendarEvents(ledger, asOf, {days: 30, hideAmounts}).slice(0, 80).map(item => {
    const cleanTitle = hideAmounts
      ? item.summary.replace(/(?:₹|\bINR\b|\bRs\.?)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?/gi, "").replace(/\s{2,}/g, " ").trim()
      : item.summary;
    return {
      id: item.uid.slice(0, 120),
      title: (cleanTitle || "Payment or reminder").slice(0, 120),
      dueDate: item.date,
      kind: (item.uid.startsWith("rem-") ? "personal" : item.uid.startsWith("veh-") ? "vehicle" : "obligation").slice(0, 40),
      offsets: finalOffsets,
    };
  });
}

export function selectDuePushSchedules(schedules: PushReminderSchedule[], asOf: string): PushReminderSchedule[] {
  const targetMs = Date.parse(asOf + "T00:00:00Z");
  if (!Number.isFinite(targetMs)) return [];
  return schedules.filter(item => {
    const dueMs = Date.parse(item.dueDate + "T00:00:00Z");
    if (!Number.isFinite(dueMs)) return false;
    const diffDays = Math.round((dueMs - targetMs) / 86_400_000);
    return (diffDays <= 0 && diffDays >= -30) || item.offsets.includes(diffDays);
  });
}

let activePushToken: string | null = null;
let foregroundSubscribed = false;

export async function readRemotePushStatus(signal?: AbortSignal): Promise<PushStatusResponse | null> {
  if (!cloudConfigured || !cloudConnected()) return null;
  const response = await cloudFetch("/v1/notifications/status", {signal});
  return checkedJson<PushStatusResponse>(response);
}

export async function syncRemotePushSchedules(
  ledger: Ledger,
  asOf: string,
  signal?: AbortSignal
): Promise<{schedulesCount: number; updatedAt: string}> {
  if (!cloudConfigured || !cloudConnected()) {
    throw new Error("Sign in to Google Cloud Sync before syncing Web Push reminder schedules.");
  }
  const items = collectPushReminderSchedules(ledger, asOf);
  const response = await cloudFetch("/v1/notifications/schedules", {
    method: "PUT",
    signal,
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({items}),
  });
  return checkedJson<{schedulesCount: number; updatedAt: string}>(response);
}

export async function enableWebPushNotifications(
  ledger: Ledger,
  asOf: string,
  signal?: AbortSignal
): Promise<{mode: "fcm" | "browser"; registeredDevices: number; schedulesCount: number}> {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    throw new Error("System notifications are unavailable in this environment.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted.");
  }

  let registeredDevices = 0;
  let schedulesCount = 0;
  let mode: "fcm" | "browser" = "browser";

  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", {scope: "/"});
    if (cloudConfigured && cloudConnected()) {
      if (webPushVapidKey) {
        const app = await getCloudFirebaseApp();
        const {getMessaging, getToken, isSupported, onMessage} = await import("firebase/messaging");
        if (await isSupported()) {
          const messaging = getMessaging(app);
          const token = await getToken(messaging, {vapidKey: webPushVapidKey, serviceWorkerRegistration: registration});
          if (token) {
            activePushToken = token;
            const regRes = await checkedJson<{registeredDevices: number}>(await cloudFetch("/v1/notifications/token", {
              method: "PUT",
              signal,
              headers: {"Content-Type": "application/json"},
              body: JSON.stringify({token, userAgent: navigator.userAgent.slice(0, 180)}),
            }));
            registeredDevices = regRes.registeredDevices;
            mode = "fcm";
          }
          if (!foregroundSubscribed) {
            foregroundSubscribed = true;
            onMessage(messaging, payload => {
              if (Notification.permission === "granted") {
                const title = payload.notification?.title || "Finance Atlas reminder";
                const body = payload.notification?.body || "Open Atlas Brief to review upcoming payments and reminders.";
                new Notification(title, {body, tag: "finance-atlas-fcm"});
              }
            });
          }
        }
      }
      const synced = await syncRemotePushSchedules(ledger, asOf, signal);
      schedulesCount = synced.schedulesCount;
    }
  }

  return {mode, registeredDevices, schedulesCount};
}

export async function disableWebPushNotifications(signal?: AbortSignal): Promise<void> {
  if (cloudConfigured && cloudConnected()) {
    await checkedJson(await cloudFetch("/v1/notifications/token", {
      method: "DELETE",
      signal,
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({token: activePushToken || "*"}),
    }));
  }
  if (activePushToken && cloudConfigured && webPushVapidKey && typeof window !== "undefined") {
    try {
      const app = await getCloudFirebaseApp();
      const {deleteToken, getMessaging, isSupported} = await import("firebase/messaging");
      if (await isSupported()) await deleteToken(getMessaging(app));
    } catch { /* Ignore cleanup failure if messaging token already invalidated. */ }
  }
  activePushToken = null;
}

export async function dispatchWebPushReminders(
  options: {test?: boolean; asOf?: string} = {},
  signal?: AbortSignal
): Promise<PushDispatchResponse> {
  if (!cloudConfigured || !cloudConnected()) {
    throw new Error("Sign in with Google Cloud Sync to dispatch remote Web Push notifications.");
  }
  const response = await cloudFetch("/v1/notifications/dispatch", json(options, signal));
  return checkedJson<PushDispatchResponse>(response);
}
