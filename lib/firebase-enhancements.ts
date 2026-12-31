import {cloudConfigured, getCloudFirebaseApp} from "./cloud.ts";

export type RemoteFeatureFlags = {
  workspaceEnabled: boolean;
  gmailEnabled: boolean;
  pushEnabled: boolean;
  assistantWorkspaceEnabled: boolean;
};

const defaultFlags: RemoteFeatureFlags = {
  workspaceEnabled: true,
  gmailEnabled: true,
  pushEnabled: true,
  assistantWorkspaceEnabled: true,
};

let cachedFlags: {fetched: boolean; flags: RemoteFeatureFlags} | null = null;
let performanceInitialized = false;

export async function fetchRemoteFeatureFlags(): Promise<{fetched: boolean; flags: RemoteFeatureFlags}> {
  if (cachedFlags) return cachedFlags;
  if (!cloudConfigured || typeof window === "undefined") {
    return {fetched: false, flags: {...defaultFlags}};
  }
  try {
    const app = await getCloudFirebaseApp();
    const {getRemoteConfig, fetchAndActivate, getBoolean} = await import("firebase/remote-config");
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = 3_600_000;
    rc.defaultConfig = {
      workspace_enabled: true,
      gmail_enabled: true,
      push_enabled: true,
      assistant_workspace_enabled: true,
    };
    await fetchAndActivate(rc);
    cachedFlags = {
      fetched: true,
      flags: {
        workspaceEnabled: getBoolean(rc, "workspace_enabled"),
        gmailEnabled: getBoolean(rc, "gmail_enabled"),
        pushEnabled: getBoolean(rc, "push_enabled"),
        assistantWorkspaceEnabled: getBoolean(rc, "assistant_workspace_enabled"),
      },
    };
    return cachedFlags;
  } catch {
    return {fetched: false, flags: {...defaultFlags}};
  }
}

export async function initFirebasePerformance(): Promise<boolean> {
  if (performanceInitialized || !cloudConfigured || typeof window === "undefined") return false;
  performanceInitialized = true;
  try {
    const app = await getCloudFirebaseApp();
    const {getPerformance} = await import("firebase/performance");
    getPerformance(app);
    return true;
  } catch {
    return false;
  }
}
