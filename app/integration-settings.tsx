"use client";

import { useEffect, useState } from "react";
import { Switch } from "@chakra-ui/react";
import { StatusBadge } from "./components-21st";
import { Panel, type FeatureProps } from "./feature-ui";
import { row } from "../lib/ledger";
import { fetchRemoteFeatureFlags, type RemoteFeatureFlags } from "../lib/firebase-enhancements";
import { gmailReviewQueue } from "../lib/gmail-autopilot";
import { syncGmailAutopilot } from "../lib/gmail-sync-runner";
import { serializeEnvelope, type Envelope } from "../lib/vault";
import {
  authorizeGoogleWorkspace, calendarScope, contactsReadonlyScope, disconnectGoogleWorkspace, driveAppDataScope,
  exportLedgerToGoogleSheet, exportReportToGoogleDoc, fetchGoogleContacts,
  googleWorkspaceAvailable, googleWorkspaceStatus, preferredWorkspaceEmail,
  sheetsScope, syncFollowupsToGoogleTasks, syncLedgerToGoogleCalendar, tasksScope, uploadDriveBackup,
  type DriveBackupLocation
} from "../lib/google-workspace";
import {defaultMapsApiKey, mapsRegionHint, resolveMapsApiKey} from "../lib/google-maps";
import { Icon } from "./icons";

const offsetChoices = [
  {days: 0, label: "Same day"},
  {days: 3, label: "3 days before"},
  {days: 7, label: "7 days before"},
] as const;

export function IntegrationSettings({
  ledger, month, asOf, save, busy, envelope, scope, vaultKey, onOpenSecurity, onOpenDocuments, onOpenReconciliation
}: FeatureProps & {
  envelope?: Envelope | null;
  scope?: string;
  vaultKey?: CryptoKey;
  onOpenSecurity?: () => void;
  onOpenDocuments?: () => void;
  onOpenReconciliation?: () => void;
}) {
  const [statusTick, setStatusTick] = useState(0);
  const [working, setWorking] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [docUrl, setDocUrl] = useState("");
  const [sheetUrl, setSheetUrl] = useState("");
  const [remoteFlags, setRemoteFlags] = useState<{fetched: boolean; flags: RemoteFeatureFlags} | null>(null);

  useEffect(() => {
    let active = true;
    void fetchRemoteFeatureFlags().then(res => {if (active) setRemoteFlags(res);});
    return () => {active = false;};
  }, []);

  const available = googleWorkspaceAvailable();
  const status = available ? googleWorkspaceStatus() : null;
  void statusTick;

  const cfg = row(ledger.settings.integrations);
  const dailyCfg = row(ledger.settings.dailyV6);
  const calendarEnabled = cfg.calendarSync !== false;
  const tasksEnabled = cfg.tasksSync !== false;
  const gmailEnabled = cfg.gmailSync !== false;
  const autoGmailSync = cfg.autoGmailSync !== false;
  const autoPostGmail = cfg.autoPostGmail !== false;
  const aiMailFallback = cfg.aiMailFallback === true;
  const clarifyCount = gmailReviewQueue(ledger).filter(i => i.status === "clarify").length;
  const reportsEnabled = cfg.workspaceReports !== false;
  const assistantActions = cfg.assistantActions !== false;
  const mapsEnabled = cfg.mapsEnabled !== false;
  const mapsRegion = mapsRegionHint(ledger);
  const customMapsKey = typeof cfg.mapsApiKey === "string" ? cfg.mapsApiKey : "";
  const hasResolvedMapsKey = Boolean(resolveMapsApiKey(ledger));
  const cachedPlaceCount = Array.isArray(cfg.placeCache) ? cfg.placeCache.length : 0;
  const peopleCount = Array.isArray(cfg.peopleNames) ? cfg.peopleNames.length : 0;
  const driveLocation: DriveBackupLocation = cfg.driveLocation === "folder" ? "folder" : "appdata";
  const hideAmounts = Boolean(dailyCfg.hideIcsAmounts);

  const offsets = Array.isArray(cfg.calendarReminderOffsets)
    ? [...new Set((cfg.calendarReminderOffsets as unknown[]).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 30))]
    : [0, 3];

  const updateIntegrations = (patch: Record<string, unknown>) =>
    save(s => ({...s, settings: {...s.settings, integrations: {...row(s.settings.integrations), ...patch}}}));

  const runAction = async (label: string, task: () => Promise<string>) => {
    setWorking(label);
    setNotice("");
    setError("");
    try {
      const msg = await task();
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete Google Workspace action.");
    } finally {
      setWorking("");
      setStatusTick(t => t + 1);
    }
  };

  return <div className="stack">
    <Panel
      title="Google Workspace Integrations"
      subtitle="Opt-in client-side interoperability. Vault encryption and GCP sync stay separate from your Workspace Google account."
      action={<StatusBadge dot tone={status ? "success" : available ? "neutral" : "warning"}>
        {status ? `Connected · ${status.email || "Google Workspace"}` : available ? "Ready to connect" : "Cloud build required"}
      </StatusBadge>}
    >
      <p className="muted">
        Finance Atlas requests only narrow service scopes (`calendar.app.created`, `tasks`, `drive.appdata` / `drive.file`, `gmail.readonly`, `spreadsheets`, `documents`) in an in-memory popup session. OAuth tokens never leave your device.
        {preferredWorkspaceEmail ? ` Preferred Workspace hint: ${preferredWorkspaceEmail}.` : ""}
        {remoteFlags ? ` · Remote Config (${remoteFlags.fetched ? "live" : "defaults"}): Workspace ${remoteFlags.flags.workspaceEnabled ? "on" : "off"}, Push ${remoteFlags.flags.pushEnabled ? "on" : "off"}.` : ""}
      </p>
      <div className="button-row">
        <button
          type="button"
          className="primary"
          disabled={!available || busy || Boolean(working)}
          onClick={() => void runAction("connect", async () => {
            const session = await authorizeGoogleWorkspace([calendarScope, tasksScope, driveAppDataScope, sheetsScope], AbortSignal.timeout(45_000));
            return `Connected Workspace session as ${session.email || "your Google account"}.`;
          })}
        >
          <Icon name="globe" /><span>{status ? "Switch or refresh Google account" : "Connect Google Workspace"}</span>
        </button>
        {status && <button
          type="button"
          disabled={Boolean(working)}
          onClick={() => {
            disconnectGoogleWorkspace();
            setStatusTick(t => t + 1);
            setNotice("Disconnected Google Workspace OAuth session from this browser tab.");
            setError("");
          }}
        >
          <Icon name="logout" /><span>Disconnect Workspace</span>
        </button>}
      </div>
      {notice && <p role="status" className="notice">{notice}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {(sheetUrl || docUrl) && <div className="button-row">
        {sheetUrl && <a className="button" href={sheetUrl} target="_blank" rel="noreferrer noopener">Open exported Google Sheet</a>}
        {docUrl && <a className="button" href={docUrl} target="_blank" rel="noreferrer noopener">Open exported Google Doc</a>}
      </div>}
    </Panel>

    <Panel title="Calendar & Tasks reminders" subtitle="Synchronize EMI due dates, bills, policy renewals, and personal reminders into Google Calendar and Google Tasks.">
      <Switch.Root unstyled className="atlas-setting-switch" checked={calendarEnabled} disabled={busy}
        onCheckedChange={({checked}) => void updateIntegrations({calendarSync: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="sky"><Icon name="calendar" /></span><span>Google Calendar (`calendar.app.created`)</span></span></Switch.Label>
          <small className="muted">Creates and updates events in a dedicated Finance Atlas calendar without accessing personal calendars.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <div className="filter-row">
        {offsetChoices.map(choice => {
          const active = offsets.includes(choice.days);
          return <label key={choice.days} className="checkbox">
            <input
              type="checkbox"
              checked={active}
              disabled={busy || !calendarEnabled}
              onChange={event => {
                const next = event.target.checked
                  ? [...offsets, choice.days].sort((a, b) => a - b)
                  : offsets.filter(d => d !== choice.days);
                void updateIntegrations({calendarReminderOffsets: next.length ? next : [0]});
              }}
            />
            {choice.label}
          </label>;
        })}
      </div>

      <Switch.Root unstyled className="atlas-setting-switch" checked={tasksEnabled} disabled={busy}
        onCheckedChange={({checked}) => void updateIntegrations({tasksSync: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="emerald"><Icon name="check" /></span><span>Google Tasks (`tasks`)</span></span></Switch.Label>
          <small className="muted">Creates follow-up checklist items for 30-day dues, reminders, and high-priority Ledger Doctor warnings.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <div className="button-row">
        <button type="button" disabled={!available || busy || !calendarEnabled || Boolean(working)}
          onClick={() => void runAction("calendar", async () => {
            const res = await syncLedgerToGoogleCalendar(ledger, asOf, {hideAmounts, reminderOffsetsDays: offsets}, AbortSignal.timeout(45_000));
            return `Synced ${res.created} new and ${res.updated} existing event(s) to Finance Atlas Calendar (${res.email || "Google"}).`;
          })}>
          <Icon name="calendar" /><span>{working === "calendar" ? "Syncing Calendar…" : "Sync Google Calendar now"}</span>
        </button>
        <button type="button" disabled={!available || busy || !tasksEnabled || Boolean(working)}
          onClick={() => void runAction("tasks", async () => {
            const res = await syncFollowupsToGoogleTasks(ledger, asOf, {hideAmounts}, AbortSignal.timeout(45_000));
            return `Synced ${res.created} new and ${res.updated} updated task(s) to Google Tasks (${res.email || "Google"}).`;
          })}>
          <Icon name="check" /><span>{working === "tasks" ? "Syncing Tasks…" : "Sync Google Tasks now"}</span>
        </button>
      </div>
    </Panel>

    <Panel title="Encrypted Drive backup & Gmail inbox" subtitle="Only AES-256-GCM ciphertext reaches Google Drive; Gmail alerts and statements are parsed locally before approval.">
      <div className="filter-row">
        <label>Default Google Drive backup folder
          <select value={driveLocation} disabled={busy} onChange={event => void updateIntegrations({driveLocation: event.target.value})}>
            <option value="appdata">Hidden app data folder (drive.appdata)</option>
            <option value="folder">Visible &quot;Finance Atlas Backups&quot; folder (drive.file)</option>
          </select>
        </label>
      </div>

      <Switch.Root unstyled className="atlas-setting-switch" checked={gmailEnabled} disabled={busy}
        onCheckedChange={({checked}) => void updateIntegrations({gmailSync: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="amber"><Icon name="mail" /></span><span>Gmail read-only bank alerts &amp; statements (`gmail.readonly`)</span></span></Switch.Label>
          <small className="muted">Finds recent debit/credit alerts and CSV/PDF statement attachments. Zero writes to Gmail.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <Switch.Root unstyled className="atlas-setting-switch" checked={autoGmailSync} disabled={busy || !gmailEnabled}
        onCheckedChange={({checked}) => void updateIntegrations({autoGmailSync: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="sky"><Icon name="clock" /></span><span>Hourly automatic Gmail sync (while connected)</span></span></Switch.Label>
          <small className="muted">Checks Gmail at most once per hour when the workspace is open and Workspace auth is active.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <Switch.Root unstyled className="atlas-setting-switch" checked={autoPostGmail} disabled={busy || !gmailEnabled}
        onCheckedChange={({checked}) => void updateIntegrations({autoPostGmail: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="emerald"><Icon name="check" /></span><span>Auto-post confident alerts &amp; statements</span></span></Switch.Label>
          <small className="muted">Records clear transactions with Transaction ID automatically; queues ambiguous items for clarification and flags irrelevant notices.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <Switch.Root unstyled className="atlas-setting-switch" checked={aiMailFallback} disabled={busy || !gmailEnabled}
        onCheckedChange={({checked}) => void updateIntegrations({aiMailFallback: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="violet"><Icon name="sparkle" /></span><span>AI fallback for ambiguous Gmail alerts (scrubbed)</span></span></Switch.Label>
          <small className="muted">Local rules and history run first. When unclear, sends only a scrubbed snippet (no URLs, OTPs, balances, or full account numbers) to Vertex AI to map categories or filter irrelevant mail.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <div className="button-row">
        {envelope && <button type="button" disabled={!available || busy || Boolean(working)}
          onClick={() => void runAction("drive", async () => {
            const res = await uploadDriveBackup("Atlas-ledger-" + asOf + ".atlasenc", serializeEnvelope(envelope), {location: driveLocation}, AbortSignal.timeout(45_000));
            return `Uploaded encrypted backup ${res.name} to Google Drive (${res.location === "folder" ? "Finance Atlas Backups" : "appDataFolder"}).`;
          })}>
          <Icon name="vault" /><span>{working === "drive" ? "Backing up…" : "Back up encrypted vault to Drive"}</span>
        </button>}
        {onOpenSecurity && <button type="button" onClick={onOpenSecurity}><Icon name="shield" /><span>Manage Drive restores &amp; Picker</span></button>}
        <button type="button" disabled={!available || busy || !gmailEnabled || !scope || !vaultKey || Boolean(working)}
          onClick={() => void runAction("gmail", async () => {
            const res = await syncGmailAutopilot({
              ledger, asOf, scope: scope!, vaultKey: vaultKey!, save, force: true, signal: AbortSignal.timeout(60_000),
            });
            return res
              ? `Synced ${res.email || "Gmail"}: ${res.autoPosted} auto-posted, ${res.queuedClarify} clarification(s), ${res.flaggedIrrelevant} flagged irrelevant.`
              : "Gmail sync is disabled.";
          })}>
          <Icon name="mail" /><span>{working === "gmail" ? "Syncing Gmail…" : "Sync Gmail now"}</span>
        </button>
        {onOpenReconciliation && <button type="button" onClick={onOpenReconciliation}>
          <Icon name="bell" /><span>Open Clarification Queue{clarifyCount ? ` (${clarifyCount})` : ""}</span>
        </button>}
        {onOpenDocuments && <button type="button" onClick={onOpenDocuments}><Icon name="file" /><span>Documents &amp; PDF passwords</span></button>}
      </div>
    </Panel>

    <Panel title="Workspace reports & Ask Atlas actions" subtitle="Generate spreadsheets and formatted summaries on demand, and control assistant Workspace drafts.">
      <Switch.Root unstyled className="atlas-setting-switch" checked={reportsEnabled} disabled={busy}
        onCheckedChange={({checked}) => void updateIntegrations({workspaceReports: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="violet"><Icon name="chart" /></span><span>Google Sheets &amp; Docs exports (`spreadsheets`, `documents`)</span></span></Switch.Label>
          <small className="muted">Exports readable spreadsheets (including GOOGLEFINANCE, EMIs, and Card utilization) or formatted Docs only when you click export.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <Switch.Root unstyled className="atlas-setting-switch" checked={assistantActions} disabled={busy}
        onCheckedChange={({checked}) => void updateIntegrations({assistantActions: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="rose"><Icon name="sparkle" /></span><span>Approval-gated Workspace actions in Ask Atlas</span></span></Switch.Label>
          <small className="muted">Lets Ask Atlas draft Calendar, Tasks, Drive, Gmail, Sheets, or Docs actions for your explicit click-to-approve confirmation.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <div className="button-row">
        <button type="button" disabled={!available || busy || !reportsEnabled || Boolean(working)}
          onClick={() => void runAction("sheets", async () => {
            const res = await exportLedgerToGoogleSheet(ledger, month, asOf, AbortSignal.timeout(45_000));
            setSheetUrl(res.spreadsheetUrl);
            return `Exported monthly workbook to Google Sheets (${res.email || "Google"}).`;
          })}>
          <Icon name="chart" /><span>{working === "sheets" ? "Exporting Sheet…" : "Export Google Sheet"}</span>
        </button>
        <button type="button" disabled={!available || busy || !reportsEnabled || Boolean(working)}
          onClick={() => void runAction("docs", async () => {
            const res = await exportReportToGoogleDoc(ledger, month, asOf, AbortSignal.timeout(45_000));
            setDocUrl(res.documentUrl);
            return `Exported formatted summary to Google Docs (${res.email || "Google"}).`;
          })}>
          <Icon name="file" /><span>{working === "docs" ? "Exporting Doc…" : "Export Google Doc"}</span>
        </button>
      </div>
    </Panel>

    <Panel
      title="Maps, Places, Routes, People & Free-Tier AI APIs"
      subtitle="Free-tier Maps JS (Essentials), Places Text Search (Pro field-masked), Routes API (Essentials), Google People contacts, plus Cloud Vision (900/mo cap) & Natural Language (4,500/mo cap)."
      action={<StatusBadge dot tone={hasResolvedMapsKey && mapsEnabled ? "success" : "neutral"}>
        {hasResolvedMapsKey && mapsEnabled ? "Maps active" : mapsEnabled ? "Set Maps key" : "Maps paused"}
      </StatusBadge>}
    >
      <Switch.Root unstyled className="atlas-setting-switch" checked={mapsEnabled} disabled={busy}
        onCheckedChange={({checked}) => void updateIntegrations({mapsEnabled: checked})}>
        <Switch.HiddenInput />
        <div>
          <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="sky"><Icon name="compass" /></span><span>Google Maps JS + Places Text Search + Routes API</span></span></Switch.Label>
          <small className="muted">Pins cafes/merchants as you add transactions, caches repeat places locally (₹0), and draws chronological trip routes.</small>
        </div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>

      <div className="filter-row">
        <label>Default city / region bias (for local places)
          <input
            type="text"
            defaultValue={mapsRegion}
            maxLength={80}
            placeholder="e.g. Nagpur, Maharashtra"
            disabled={busy}
            onBlur={e => {
              const nextVal = e.target.value.trim().slice(0, 80);
              if (nextVal !== mapsRegion) void updateIntegrations({mapsRegion: nextVal});
            }}
          />
        </label>
        <label>Custom Google Maps browser key {defaultMapsApiKey ? "(built-in key active)" : "(optional)"}
          <input
            type="password"
            defaultValue={customMapsKey}
            maxLength={120}
            placeholder={defaultMapsApiKey ? "Using deployment browser key" : "AIza..."}
            disabled={busy}
            onBlur={e => {
              const nextVal = e.target.value.trim().slice(0, 120);
              if (nextVal !== customMapsKey) void updateIntegrations({mapsApiKey: nextVal});
            }}
          />
        </label>
      </div>

      <p className="muted">
        Cached local places: <strong>{cachedPlaceCount}</strong> · Synced People contacts: <strong>{peopleCount}</strong> · Cloud Vision free-tier cap: <strong>900 receipts/mo</strong> · Natural Language cap: <strong>4,500 units/mo</strong>.
      </p>

      <div className="button-row">
        <button type="button" disabled={!available || busy || Boolean(working)}
          onClick={() => void runAction("people", async () => {
            const res = await fetchGoogleContacts({pageSize: 80}, AbortSignal.timeout(30_000));
            const names = res.contacts.map(c => c.name);
            await save(s => ({...s, settings: {...s.settings, integrations: {...row(s.settings.integrations), peopleNames: names, peopleSyncedAt: new Date().toISOString()}}}));
            return `Loaded ${names.length} contact name(s) from Google People (${res.email || "Google"}) for split & person autocomplete.`;
          })}>
          <Icon name="globe" /><span>{working === "people" ? "Loading Contacts…" : `Sync Google Contacts (${contactsReadonlyScope.split("/").pop()})`}</span>
        </button>
        {cachedPlaceCount > 0 && <button type="button" disabled={busy || Boolean(working)}
          onClick={() => void updateIntegrations({placeCache: []})}>
          <Icon name="refresh" /><span>Clear cached places ({cachedPlaceCount})</span>
        </button>}
      </div>
    </Panel>
  </div>;
}
