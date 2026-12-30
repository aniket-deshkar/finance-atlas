import {useEffect, useMemo, useState} from "react";
import {base64, type Staged} from "../lib/files";
import {rowKey, statementCsvFromText, type ExtractedDocument} from "../lib/documents";
import {field, type Ledger} from "../lib/ledger";
import {deviceRecord, prepareDeviceUpdate, readDeviceState} from "../lib/vault";
import {Icon} from "./icons";

export type Batch = ExtractedDocument & {staged?: Staged[]; outcomes?: Record<string, string>; at?: string};
export const statementText = (item: ExtractedDocument) => item.kind !== "Statement" ? "" :
  /\.(csv|tsv)$/i.test(item.name) ? item.pages[0] : /\.pdf$/i.test(item.name) ? statementCsvFromText(item.pages) : "";

export async function prepareDocument(scope: string, key: CryptoKey, batch: Batch, original?: ArrayBuffer, isUpload = false) {
  const {value:saved = [], version} = await readDeviceState<Batch[]>(scope, "document-index", key);
  const previous = saved.find(item => item.id === batch.id);
  if (isUpload && previous) throw Error("This file is already in Documents.");
  if (saved.length >= 100 && !previous) throw Error("This device library supports up to 100 documents.");
  if (previous?.accountId && previous.accountId !== batch.accountId) throw Error("This statement is assigned to another account.");
  const outcomes = {...previous?.outcomes, ...batch.outcomes};
  const merged = {...batch, outcomes, staged:batch.staged?.filter(line => !outcomes[rowKey(line)])};
  const next = [merged,...saved.filter(item => item.id !== batch.id)];
  const update = await prepareDeviceUpdate(scope,key,"document-index",version,next,
    original ? {id:batch.id, data:base64(new Uint8Array(original))} : undefined);
  return {next, update};
}

export function documentDigest(bytes: ArrayBuffer) {
  return crypto.subtle.digest("SHA-256",bytes).then(hash => Array.from(new Uint8Array(hash),
    byte => byte.toString(16).padStart(2,"0")).join(""));
}

export function useDocumentIndex(scope: string, key: CryptoKey) {
  const [entries, setEntries] = useState<Batch[]>([]);
  useEffect(() => {
    let active = true, revision = 0;
    const refresh = () => {
      const request = ++revision;
      void deviceRecord<Batch[]>(scope, "document-index", key).then(items => {
        if (active && revision === request) setEntries(items ?? []);
      }).catch(() => {if (active && revision === request) setEntries([]);});
    };
    refresh();
    window.addEventListener("atlas-documents-changed", refresh);
    return () => {active = false;window.removeEventListener("atlas-documents-changed", refresh);};
  }, [scope,key]);
  return entries;
}

export function pendingRows(batch: Batch, posted: Set<string>) {
  return batch.staged?.filter(line => !batch.outcomes?.[rowKey(line)] && !posted.has(rowKey(line))) ?? [];
}

export function StatementQueue({scope, vaultKey, ledger, onOpen}: {
  scope: string;
  vaultKey: CryptoKey;
  ledger: Ledger;
  onOpen: (id: string) => void;
}) {
  const documents = useDocumentIndex(scope, vaultKey);
  const queue = useMemo(() => {
    const posted = new Set(ledger.transactions.map(entry => field(entry, "importRowKey")));
    return documents.filter(batch => batch.kind === "Statement").map(batch => ({
      batch,
      remaining: pendingRows(batch, posted).length
    })).filter(({batch, remaining}) => remaining > 0 || (!batch.staged && statementText(batch)));
  }, [documents, ledger.transactions]);
  if (!queue.length) return null;
  return <section className="panel atlas-statement-queue">
    <h2>Statements to review</h2>
    {queue.map(({batch, remaining}) => <button key={batch.id} type="button" onClick={() => onOpen(batch.id)}>
      <span>{batch.name}<small>{remaining ? remaining + (remaining === 1 ? " row" : " rows") : "Choose an account"}</small></span>
      <span>Resume review <Icon name="right" /></span>
    </button>)}
  </section>;
}
