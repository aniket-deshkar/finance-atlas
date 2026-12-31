"use client";

import {useEffect, useRef, useState} from "react";
import {download, readLegacyArchive} from "../lib/files";
import {validateFinance} from "../lib/finance";
import {importLedger, type Ledger} from "../lib/ledger";
import {
  deviceBackupLimit, exportDeviceRecords, openEncryptedBackup, restoreDeviceRecords,
  serializeEnvelope, snapshots, type Envelope
} from "../lib/vault";
import {
  downloadDriveBackup, googleWorkspaceAvailable, listDriveBackups, openGoogleDrivePicker, uploadDriveBackup,
  type DriveBackupFile, type DriveBackupLocation
} from "../lib/google-workspace";
import {Icon} from "./icons";

type Props = {
  envelope: Envelope;
  vaultKey: CryptoKey;
  busy: boolean;
  asOf: string;
  focusRestore: (element: HTMLDetailsElement | null) => void;
  replace: (ledger: Ledger) => Promise<boolean>;
};

export function BackupPanel({envelope, vaultKey, busy, asOf, replace, focusRestore}: Props) {
  const [preview, setPreview] = useState<{ledger: Ledger; revision: string} | null>(null);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof snapshots>>>([]);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const [working, setWorking] = useState(false);
  const [library, setLibrary] = useState(false);
  const [driveFiles, setDriveFiles] = useState<DriveBackupFile[]>([]);
  const request = useRef<AbortController | null>(null);
  const restoreForm = useRef<HTMLFormElement>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  const disabled = busy || working;

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (request.current || disabled) return;
    const task = new AbortController();
    request.current = task;
    setProblem(""); setStatus(""); setWorking(true);
    try { await action(task.signal); }
    catch (error) {
      if (!task.signal.aborted) setProblem(error instanceof DOMException || error instanceof SyntaxError
        ? "Cannot open this backup. Check the file and its original passphrase."
        : error instanceof Error ? error.message : "Backup operation failed.");
    } finally {
      request.current = null;
      setWorking(false);
    }
  }

  return <section className="panel atlas-backups">
    <h2>Back up and restore</h2>
    <p className="muted">Keep both encrypted files outside this browser. The ledger includes receipts. Documents and chat live in a separate device library, even when sync is on.</p>
    <div className="button-row">
      <button disabled={disabled} onClick={() => download("Atlas-ledger-" + asOf + ".atlasenc", serializeEnvelope(envelope))}>
        <Icon name="download" />Save encrypted ledger
      </button>
      <button disabled={disabled} onClick={() => void run(async signal => {
        const data = await exportDeviceRecords(envelope.salt, vaultKey);
        signal.throwIfAborted();
        download("Atlas-library-" + asOf + ".atlasdevice", data);
      })}><Icon name="download" />Save device library</button>
    </div>
    <details className="settings-disclosure" ref={focusRestore}>
      <summary>Restore a backup <Icon name="down" /></summary>
      <label>Backup type
        <select disabled={disabled} value={library ? "library" : "ledger"} onChange={e => {
          if (restoreForm.current?.dataset.dirty && !window.confirm("Discard the selected backup and passphrase?")) return;
          setLibrary(e.target.value === "library");setPreview(null);setProblem("");setStatus("");
        }}>
          <option value="ledger">Ledger and receipts</option>
          <option value="library">Documents and chat</option>
        </select>
      </label>
      <form ref={restoreForm} key={String(library)} data-draft="backup" onChange={event => {
        event.currentTarget.dataset.dirty = "true";
        setPreview(null);
      }} onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const file = data.get("backup");
        const passphrase = String(data.get("backupPassword") ?? "");
        form.reset();
        delete form.dataset.dirty;
        setPreview(null);
        void run(async signal => {
          if (!(file instanceof File) || !file.size || file.size > deviceBackupLimit) throw Error("Choose a backup up to 42 MB.");
          if (library) {
            if (!passphrase) throw Error("Enter the passphrase used when saving the library.");
            const count = await restoreDeviceRecords(await file.text(), passphrase, envelope, vaultKey, signal);
            window.dispatchEvent(new Event("atlas-device-library-restored"));
            window.dispatchEvent(new Event("atlas-documents-changed"));
            setStatus(count + " device records restored.");
            return;
          }
          const ledger = /\.zip$/i.test(file.name) ? await readLegacyArchive(file)
            : /\.json$/i.test(file.name) && !passphrase ? importLedger(JSON.parse(await file.text()))
            : await openEncryptedBackup(await file.text(), passphrase);
          signal.throwIfAborted();
          setPreview({ledger:validateFinance(ledger,asOf), revision:envelope.revision});
        });
      }}>
        <fieldset disabled={disabled}>
          <label>Backup file<input name="backup" type="file" required accept={library ? ".atlasdevice" : ".atlasenc,.json,.zip"} /></label>
          <label>Original backup passphrase<input name="backupPassword" type="password" autoComplete="off" required={library} /></label>
          <small>{library ? "Only an empty device library can be restored. Your ledger stays unchanged." : "Leave blank for an unencrypted JSON or ZIP archive."}</small>
          <button type="submit">{library ? "Restore into empty library" : "Preview ledger"}</button>
        </fieldset>
      </form>
      {preview && <div className="atlas-restore-preview">
        <strong>{preview.ledger.accounts.length} accounts · {preview.ledger.transactions.length} transactions</strong>
        <p>Replacing your ledger also updates connected devices on sync. A local checkpoint is saved first. Your current passphrase and device library stay in place.</p>
        {preview.revision !== envelope.revision ? <p role="alert">The ledger changed. Preview again.</p> :
          <button disabled={disabled} onClick={() => void run(async () => {
            if (await replace(preview.ledger)) { setPreview(null);setStatus("Ledger restored. Check balances and restore the device library separately."); }
          })}>Replace local ledger</button>}
        <button disabled={disabled} onClick={() => setPreview(null)}>Cancel</button>
      </div>}
    </details>
    <details className="settings-disclosure" onToggle={e => {
      if (e.currentTarget.open) void run(async () => { setHistory(await snapshots()); });
      else setHistory([]);
    }}>
      <summary>Local recovery history <Icon name="down" /></summary>
      <p className="muted">Download a checkpoint and preview it above with its original passphrase. Clearing browser storage removes local copies.</p>
      {!working && !history.length && <p>No checkpoints yet.</p>}
      {history.map(({day,envelope:copy}) => <button key={day} disabled={disabled} onClick={() =>
        download("Atlas-checkpoint-" + copy.revision + ".atlasenc", serializeEnvelope(copy))}>
        <Icon name="download" />{day}
      </button>)}
    </details>
    {googleWorkspaceAvailable() && <DriveBackupSection
      envelope={envelope}
      vaultKey={vaultKey}
      asOf={asOf}
      disabled={disabled}
      driveFiles={driveFiles}
      setDriveFiles={setDriveFiles}
      run={run}
      setStatus={setStatus}
      onPreviewLedger={ledger => setPreview({ledger, revision: envelope.revision})}
    />}
    {problem && <p className="error" role="alert">{problem}</p>}
    {(status || working) && <p role="status">{working ? "Working…" : status}</p>}
  </section>;
}

function DriveBackupSection({envelope, vaultKey, asOf, disabled, driveFiles, setDriveFiles, run, setStatus, onPreviewLedger}: {
  envelope: Envelope;
  vaultKey: CryptoKey;
  asOf: string;
  disabled: boolean;
  driveFiles: DriveBackupFile[];
  setDriveFiles: (files: DriveBackupFile[]) => void;
  run: (task: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  setStatus: (status: string) => void;
  onPreviewLedger: (ledger: Ledger) => void;
}) {
  const [location, setLocation] = useState<DriveBackupLocation>("appdata");
  const [staged, setStaged] = useState<{name: string; content: string} | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreProblem, setRestoreProblem] = useState("");

  async function applyDriveRestore() {
    if (!staged) return;
    setRestoreBusy(true);
    setRestoreProblem("");
    try {
      if (/\.atlasdevice$/i.test(staged.name)) {
        if (!passphrase) throw Error("Enter the passphrase used when saving the library.");
        const count = await restoreDeviceRecords(staged.content, passphrase, envelope, vaultKey, AbortSignal.timeout(45_000));
        window.dispatchEvent(new Event("atlas-device-library-restored"));
        window.dispatchEvent(new Event("atlas-documents-changed"));
        setStatus(count + " device records restored from Drive.");
        setStaged(null);
        setPassphrase("");
        return;
      }
      const parsed = /\.json$/i.test(staged.name) && !passphrase
        ? importLedger(JSON.parse(staged.content))
        : await openEncryptedBackup(staged.content, passphrase);
      onPreviewLedger(validateFinance(parsed, asOf));
      setStatus(`Loaded ${staged.name} into the restore preview above. Review and confirm replacement.`);
      setStaged(null);
      setPassphrase("");
    } catch (err) {
      setRestoreProblem(err instanceof Error ? err.message : "Could not unlock Drive backup.");
    } finally {
      setRestoreBusy(false);
    }
  }

  return <details className="settings-disclosure">
    <summary>Google Drive encrypted backup (appDataFolder &amp; Picker) <Icon name="down" /></summary>
    <p className="muted">Stores AES-256-GCM encrypted snapshots inside your hidden Google Drive app folder (`drive.appdata`) or visible &ldquo;Finance Atlas Backups&rdquo; folder (`drive.file`). You still need your vault passphrase to restore them.</p>
    <div className="filter-row">
      <label>Drive storage location
        <select value={location} disabled={disabled || restoreBusy} onChange={e => {
          setLocation(e.target.value as DriveBackupLocation);
          setDriveFiles([]);
        }}>
          <option value="appdata">Hidden app data folder (drive.appdata)</option>
          <option value="folder">Visible &quot;Finance Atlas Backups&quot; folder (drive.file)</option>
        </select>
      </label>
    </div>
    <div className="button-row">
      <button type="button" disabled={disabled || restoreBusy} onClick={() => void run(async signal => {
        const uploaded = await uploadDriveBackup("Atlas-ledger-" + asOf + ".atlasenc", serializeEnvelope(envelope), {location}, signal);
        let libraryUploaded = false;
        try {
          const devData = await exportDeviceRecords(envelope.salt, vaultKey);
          await uploadDriveBackup("Atlas-library-" + asOf + ".atlasdevice", devData, {location}, signal);
          libraryUploaded = true;
        } catch { /* Empty device library is expected when no documents/chat exist yet. */ }
        const listed = await listDriveBackups({location}, signal);
        setDriveFiles(listed.files);
        setStatus(`Saved encrypted ledger${libraryUploaded ? " + device library" : ""} to Google Drive (${location === "folder" ? "Finance Atlas Backups" : "appDataFolder"}, ${uploaded.email || "Google"}).`);
      })}><Icon name="shield" /><span>Back up to Google Drive</span></button>
      <button type="button" disabled={disabled || restoreBusy} onClick={() => void run(async signal => {
        const listed = await listDriveBackups({location}, signal);
        setDriveFiles(listed.files);
        setStatus(listed.files.length ? `Found ${listed.files.length} Drive backup(s) (${listed.email || "Google"}).` : `No backups in ${location === "folder" ? "Finance Atlas Backups" : "appDataFolder"} yet.`);
      })}><Icon name="refresh" /><span>List Drive backups</span></button>
      <button type="button" disabled={disabled || restoreBusy} onClick={() => void run(async signal => {
        const picked = await openGoogleDrivePicker(signal);
        if (!picked) {
          setStatus("Google Drive Picker cancelled.");
          return;
        }
        setStaged({name: picked.name, content: picked.content});
        setPassphrase("");
        setRestoreProblem("");
        setStatus(`Loaded ${picked.name} from Google Drive Picker (${picked.email || "Google"}). Enter passphrase below to preview.`);
      })}><Icon name="file" /><span>Pick from Drive</span></button>
    </div>
    {driveFiles.length > 0 && <div className="atlas-security-list">
      {driveFiles.map(file => <div className="atlas-security-subitem" key={file.id}>
        <span><strong>{file.name}</strong> · {new Date(file.modifiedTime).toLocaleDateString("en-IN")}</span>
        <div className="button-row">
          <button type="button" disabled={disabled || restoreBusy} onClick={() => void run(async signal => {
            const text = await downloadDriveBackup(file.id, {location}, signal);
            setStaged({name: file.name, content: text});
            setPassphrase("");
            setRestoreProblem("");
            setStatus(`Loaded ${file.name} from Google Drive. Enter passphrase below to preview.`);
          })}><Icon name="unlock" /><span>Load into restore</span></button>
          <button type="button" disabled={disabled || restoreBusy} onClick={() => void run(async signal => {
            const text = await downloadDriveBackup(file.id, {location}, signal);
            download(file.name, text);
          })}><Icon name="download" /><span>Download</span></button>
        </div>
      </div>)}
    </div>}
    {staged && <div className="atlas-restore-preview">
      <strong>Restore Drive snapshot: {staged.name}</strong>
      <label>Original backup passphrase
        <input type="password" autoComplete="off" value={passphrase} disabled={restoreBusy} onChange={e => setPassphrase(e.target.value)} />
      </label>
      <div className="button-row">
        <button type="button" className="primary" disabled={restoreBusy} onClick={() => void applyDriveRestore()}>
          {/\.atlasdevice$/i.test(staged.name) ? "Restore into empty library" : "Decrypt & preview ledger"}
        </button>
        <button type="button" disabled={restoreBusy} onClick={() => {setStaged(null);setPassphrase("");setRestoreProblem("");}}>Cancel</button>
      </div>
      {restoreProblem && <p className="error" role="alert">{restoreProblem}</p>}
    </div>}
  </details>;
}
