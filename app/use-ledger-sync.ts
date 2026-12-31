import {useEffect, useEffectEvent, useRef, useState} from "react";
import {cloudConfigured, cloudConnected, connectCloud, disconnectCloud, getCloudUser, watchCloudConnection, type CloudIdentity} from "../lib/cloud";
import {syncDecision, syncStatus} from "../lib/sync-decision";
import {fetchSnapshot, publishSnapshot, readHead, type CloudHead} from "../lib/cloud-sync";
import {preference, saveSnapshot, type Envelope} from "../lib/vault";

export type SyncOptions = {
  envelope: Envelope;
  busy: boolean;
  restore: (remote: Envelope, localRevision: string, passphrase: string, signal: AbortSignal) => Promise<void>;
  reissue: (localRevision: string) => Promise<Envelope>;
};

type Conflict = {head: CloudHead; localRevision: string};
const syncPrefBase = "cloud-sync-base:" + process.env.NEXT_PUBLIC_ATLAS_FIREBASE_PROJECT + ":" + process.env.NEXT_PUBLIC_ATLAS_ORIGIN;
const syncPrefKey = (uid?: string | null) => uid ? `${syncPrefBase}:${uid}` : syncPrefBase;
export const message = (problem: unknown) => problem instanceof Error ? problem.message : typeof problem === "string" ? problem : "The operation could not be completed.";

export function useLedgerSync({envelope, busy, restore, reissue}: SyncOptions) {
  const [connected, setConnected] = useState<boolean | null>(() => cloudConnected() || (cloudConfigured ? null : false));
  const [cloudUser, setCloudUser] = useState<CloudIdentity | null>(getCloudUser);
  const [working, setWorking] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const operation = useRef<AbortController | null>(null);
  const autoAttempted = useRef("");
  const [confirmedRevision, setConfirmedRevision] = useState("");
  const [syncFailure, setSyncFailure] = useState("");
  const attempts = useRef(0);
  const mounted = useRef(true);
  const localRevision = envelope.revision;
  useEffect(() => {
    mounted.current = true;
    const stopWatch = watchCloudConnection((isConnected, identity) => {
      if (!mounted.current) return;
      if (!isConnected) {
        operation.current?.abort();
        autoAttempted.current = "";
        setConfirmedRevision("");setSyncFailure("");setConflict(null);
      }
      setConnected(isConnected);
      setCloudUser(identity);
    });
    return () => {mounted.current = false;operation.current?.abort();stopWatch();};
  }, []);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const request = new AbortController();
    operation.current = request;
    setWorking(true);setError("");setNotice("");
    try {await work(AbortSignal.any([request.signal, AbortSignal.timeout(125_000)]));}
    catch (problem) {if (!request.signal.aborted && mounted.current) setError(message(problem));}
    finally {operation.current = null;if (mounted.current) setWorking(false);}
  }

  async function sync(local: Envelope, signal: AbortSignal) {
    try {
      await reconcile(local, signal);
      attempts.current = 0;
      setSyncFailure("");
    } catch (problem) {
      if (mounted.current && (!signal.aborted || signal.reason?.name === "TimeoutError")) {
        attempts.current++;
        setSyncFailure(message(problem));
      }
      throw problem;
    }
  }

  async function reconcile(local: Envelope, signal: AbortSignal) {
    let acknowledged = local.revision;
    const head = await readHead(signal);
    signal.throwIfAborted();
    const syncPref = syncPrefKey(cloudUser?.uid);
    const base = await preference<string>(syncPref) || null;
    signal.throwIfAborted();
    const decision = syncDecision(local.revision, base, head?.revision ?? null);
    if (decision === "current") {
      await preference(syncPref, local.revision);
    } else if (head && decision === "download") {
      const remote = await fetchSnapshot(head, signal);
      signal.throwIfAborted();
      await saveSnapshot(local, new Date().toISOString() + " · Before cloud update");
      try {await restore(remote, local.revision, "", signal);}
      catch (problem) {
        if (!signal.aborted) setConflict({head, localRevision: local.revision});
        throw problem;
      }
      await preference(syncPref, head.revision);
      acknowledged = head.revision;
    } else if (head && decision === "conflict") {
      setConflict({head, localRevision: local.revision});
      return;
    } else {
      if (decision === "missing") throw Error("The cloud workspace is missing. Your local vault remains available.");
      if (!await publishSnapshot(local, head?.revision ?? null, signal)) {
        const newer = await readHead(signal);
        if (!newer) throw Error("Cloud sync changed. Try again.");
        setConflict({head: newer, localRevision: local.revision});
        return;
      }
      await preference(syncPref, local.revision);
    }
    signal.throwIfAborted();
    setConflict(null);
    setConfirmedRevision(acknowledged);
  }

  const autoSync = useEffectEvent(() => {
    if (busy || working || conflict) return;
    autoAttempted.current = envelope.revision;
    void run(signal => sync(envelope, signal));
  });
  useEffect(() => {
    if (!connected || busy || working || conflict) return;
    const retry = autoAttempted.current === localRevision;
    if (retry && (!syncFailure || attempts.current > 4)) return;
    const timeout = setTimeout(() => autoSync(), retry ? 2500 * 2 ** attempts.current : 650);
    return () => clearTimeout(timeout);
  }, [localRevision, connected, busy, working, conflict, syncFailure]);

  const refreshOnFocus = useEffectEvent(() => {
    if (!connected || busy || working || conflict || operation.current) return;
    void run(signal => sync(envelope, signal));
  });
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") refreshOnFocus(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {window.removeEventListener("online", refresh);window.removeEventListener("focus", refresh);document.removeEventListener("visibilitychange", refresh);};
  }, []);

  async function resolveConflict(passphrase: string, useRemote: boolean, signal: AbortSignal) {
    if (!conflict || conflict.localRevision !== envelope.revision) {
      await sync(envelope, signal);
      throw Error("Review the refreshed conflict before choosing a version.");
    }
    const latest = await readHead(signal);
    if (!latest || latest.revision !== conflict.head.revision) {
      await sync(envelope, signal);
      throw Error("The cloud revision changed. Review the current copies.");
    }
    const remote = await fetchSnapshot(latest, signal);
    const now = new Date().toISOString();
    await saveSnapshot(envelope, now + " · Local conflict copy");
    await saveSnapshot(remote, now + " · Cloud conflict copy");
    signal.throwIfAborted();
    if (useRemote) {
      await restore(remote, localRevision, passphrase, signal);
      await preference(syncPrefKey(cloudUser?.uid), remote.revision);
    } else {
      const updated = await reissue(localRevision);
      if (!await publishSnapshot(updated, remote.revision, signal)) {
        const head = await readHead(signal);
        if (head) setConflict({head, localRevision: updated.revision});
        throw Error("The cloud changed again. Both copies remain recoverable.");
      }
      await preference(syncPrefKey(cloudUser?.uid), updated.revision);
    }
    setConflict(null);setSyncFailure("");autoAttempted.current = "";setNotice("Vault version selected. Earlier copies are in recovery history.");
  }

  const status = syncStatus(connected, Boolean(conflict), working, Boolean(syncFailure), localRevision, confirmedRevision);

  function connect() {
    void run(async signal => {
      await connectCloud(signal);
      signal.throwIfAborted();
      setConnected(true);
      setNotice("Connected. Checking your ledger…");
    });
  }

  function disconnect() {
    void run(async () => {
      await disconnectCloud();
      setConnected(false);
      setConflict(null);
      setConfirmedRevision("");
    });
  }

  return {
    connected, cloudUser, working, conflict, notice, error, syncFailure, status,
    run, setNotice, connect, disconnect, resolveConflict,
    retry: () => void run(signal => sync(envelope, signal))
  };
}
