import {useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode} from "react";
import {createPortal} from "react-dom";
import {AnimatePresence, motion, useReducedMotion} from "motion/react";
import {Button, Dialog, Portal, Textarea} from "@chakra-ui/react";
import {assistantFact, localAnswer, usd, type Fact, type Model, type Turn, type Usage, type WebSource} from "../lib/assistant";
import {detectWebResearchRequest, planAssistantWidget, type AssistantWidget} from "../lib/assistant-widgets";
import {parseAssistantAction, type AssistantDraft} from "../lib/assistant-actions";
import {AgUiWidgetRenderer} from "./ag-ui-widgets";
import {attributedAnswer, publicTopic, publicTopicLabels, savingsAnswer} from "../lib/finance-answers";
import {cashMetrics, netWorthMetrics, paymentCoverage} from "../lib/finance";
import {checkedJson, cloudConfigured, cloudFetch, connectCloud, disconnectCloud, getCloudUser, json, watchCloudConnection, type CloudIdentity} from "../lib/cloud";
import {displayPeriod, field, minor, money, row, rows} from "../lib/ledger";
import {viewIcons, viewIds, views, viewTones, type View} from "../lib/navigation";
import {commitDeviceUpdate, prepareDeviceUpdate, readDeviceState} from "../lib/vault";
import {documentHints, type ExtractedDocument} from "../lib/documents";
import type {Staged} from "../lib/files";
import {Editor, type FeatureProps} from "./feature-ui";
import {AtlasEditionsLogo, EditionsAssistantStageCanvas, EditionsOrbCanvas} from "./editions-scene";
import {GoogleMark, Icon, type IconName} from "./icons";
import {AnimatedBar} from "./motion-primitives";
import {StatusBadge} from "./components-21st";
import {runAgent} from "../lib/ag-ui";
import {
  conversationMemory, removeThread, selectThread, startNewThread, withActiveTurns,
  type ChatConversationMemory
} from "../lib/conversation-memory";

type Catalog = {enabled?: boolean; models: Model[]; research: boolean; publicSearch?: boolean; webResearch?: boolean};
type Result = {answer: string; references: string[]; usage?: Usage};
type WebResult = {answer: string; sources: WebSource[]; usage?: Usage};
type Source = {view: View; id?: string};
type AttachedDocument = ExtractedDocument & {staged?: Staged[]};
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const label = (view: View) => view === "Overview" ? "Dashboard" : view;
const sourceViews = views.filter(view => !["Assistant", "Data & settings", "Documents", "Receipts", "Cashback", "Reconciliation"].includes(view));

function renderInlineRich(line: string): ReactNode {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`|₹[\d,]+(?:\.\d{1,2})?)/g);
  return tokens.map((token, index) => {
    if (!token) return null;
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return <strong key={index}>{renderInlineRich(token.slice(2, -2))}</strong>;
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return <code className="atlas-inline-code" key={index}>{token.slice(1, -1)}</code>;
    }
    if (/^₹[\d,]+(?:\.\d{1,2})?$/.test(token)) {
      return <span className="atlas-msg-num" key={index}>{token}</span>;
    }
    return token;
  });
}

function parseTableBlock(lines: string[]): {headers: string[]; rows: string[][]} | null {
  if (lines.length < 2) return null;
  if (!lines.every(line => line.includes("|"))) return null;
  const splitCells = (line: string) =>
    line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
  const headers = splitCells(lines[0]);
  const sep = splitCells(lines[1]);
  if (headers.length < 2 || sep.length !== headers.length || !sep.every(cell => /^:?-{2,}:?$/.test(cell))) {
    return null;
  }
  const bodyRows = lines.slice(2).map(splitCells).filter(cells => cells.length === headers.length);
  return {headers, rows: bodyRows};
}

function FormattedAnswer({text}: {text: string}) {
  const blocks: {type: "code" | "block"; content: string}[] = [];
  const codePattern = /```(?:\w+)?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  for (const match of text.matchAll(codePattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      for (const part of text.slice(lastIndex, idx).split(/\n{2,}/).filter(Boolean)) {
        blocks.push({type: "block", content: part});
      }
    }
    blocks.push({type: "code", content: match[1].trimEnd()});
    lastIndex = idx + match[0].length;
  }
  if (lastIndex < text.length) {
    for (const part of text.slice(lastIndex).split(/\n{2,}/).filter(Boolean)) {
      blocks.push({type: "block", content: part});
    }
  }

  return <div className="atlas-message-body">{blocks.map((entry, index) => {
    if (entry.type === "code") {
      return <pre className="atlas-md-code" key={index}><code>{entry.content}</code></pre>;
    }
    const lines = entry.content.split("\n").map(line => line.trimEnd()).filter(Boolean);
    const table = parseTableBlock(lines);
    if (table) {
      return <div className="table-scroll atlas-md-table-wrap" key={index}>
        <table className="atlas-md-table">
          <thead><tr>{table.headers.map((h, i) => <th key={i}>{renderInlineRich(h)}</th>)}</tr></thead>
          <tbody>{table.rows.map((cells, r) => <tr key={r}>{cells.map((c, cIdx) => <td key={cIdx}>{renderInlineRich(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>;
    }
    const hasMetric = lines.some(line => /·\s*[−-]?₹[\d,]+/.test(line));
    if (hasMetric && lines.length >= 1 && lines.length <= 8) {
      const rangeLine = lines.find(line => /^\d{4}-\d{2}-\d{2}\s+to\s+\d{4}-\d{2}-\d{2}$/.test(line));
      const metricLines = lines.filter(line => line !== rangeLine);
      return <div className="atlas-gen-card" key={index}>
        {rangeLine && <div className="atlas-gen-card-head"><Icon name="calendar" /><span>{rangeLine}</span></div>}
        <div className="atlas-gen-metrics">{metricLines.map((line, i) => {
          const splitIdx = line.indexOf(" · ");
          const hasPair = splitIdx > 0 && /₹[\d,]+/.test(line.slice(splitIdx));
          return hasPair
            ? <div className="atlas-gen-metric-row" key={i}><span className="atlas-gen-key">{renderInlineRich(line.slice(0, splitIdx))}<span className="sr-only"> · </span></span><strong className="atlas-gen-val">{renderInlineRich(line.slice(splitIdx + 3))}</strong></div>
            : <p className="atlas-gen-note" key={i}>{renderInlineRich(line)}</p>;
        })}</div>
      </div>;
    }
    if (lines.length === 1 && /^#{1,3}\s+/.test(lines[0])) {
      const heading = lines[0].replace(/^#{1,3}\s+/, "");
      return <h3 className="atlas-md-heading" key={index}>{renderInlineRich(heading)}</h3>;
    }
    if (lines.length >= 1 && lines.every(line => /^[-•*]\s+/.test(line))) {
      return <ul key={index}>{lines.map((line, i) => <li key={i}>{renderInlineRich(line.replace(/^[-•*]\s+/, ""))}</li>)}</ul>;
    }
    if (lines.length >= 1 && lines.every(line => /^\d+\.\s+/.test(line))) {
      return <ol key={index}>{lines.map((line, i) => <li key={i}>{renderInlineRich(line.replace(/^\d+\.\s+/, ""))}</li>)}</ol>;
    }
    return <p key={index}>{lines.map((line, i) => <span key={i}>{i > 0 && <br />}{renderInlineRich(line)}</span>)}</p>;
  })}</div>;
}

const starters: {label: string; text: string; view: View; icon: IconName}[] = [
  {label: "Plan a trip", text: "Can I save ₹20,000 monthly for an international trip?", view: "Goals", icon: "goals"},
  {label: "Europe spend timeline", text: "Create a dynamic timeline of my expenses in Europe", view: "Transactions", icon: "compass"},
  {label: "Review my spending", text: "Am I within my budget?", view: "Monthly budget", icon: "wallet"},
  {label: "See upcoming bills", text: "What payments are coming up?", view: "Payment calendar", icon: "calendar"},
  {label: "Build an emergency fund", text: "How can I build an emergency fund?", view: "Goals", icon: "shield"},
];
const quickFollowups: {label: string; prompt: string; view: View}[] = [
  {label: "Net savings", prompt: "What are my savings?", view: "Overview"},
  {label: "Budget check", prompt: "Am I within my budget?", view: "Monthly budget"},
  {label: "Upcoming dues", prompt: "What payments are coming up?", view: "Payment calendar"},
  {label: "Quick expense", prompt: "Spent ₹500 on groceries today", view: "Transactions"}
];
const preferredModelOrder = ["gemini-3.1-flash-lite", "gemini-4-hydrogen", "gemini-4-carbon", "gpt-oss-120b-maas", "gpt-6-luna", "gpt-6.1-terra"];
const defaultModel = (catalog: Catalog | null) => {
  if (!catalog?.models?.length) return "local";
  for (const id of preferredModelOrder) {
    if (catalog.models.some(model => model.id === id && model.enabled)) return id;
  }
  return catalog.models.find(model => model.enabled)?.id ?? "local";
};

function greetingLine(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

async function readCatalog(signal?: AbortSignal) {
  return checkedJson<Catalog>(await cloudFetch("/v1/ai/models", {signal}));
}

export function AssistantSettings({ledger}: FeatureProps) {
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [cloudUser, setCloudUser] = useState<CloudIdentity | null>(getCloudUser);
  const [cloudConnected, setCloudConnected] = useState<boolean | null>(() => cloudConfigured ? (getCloudUser() ? true : null) : false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [usage, setUsage] = useState<{month: string; used: number; limit: number; runs: Usage[]} | null>(null);
  const [message, setMessage] = useState("");
  async function refresh(signal?: AbortSignal) {
    setMessage("");
    try {
      const models = await readCatalog(signal);
      signal?.throwIfAborted();
      setCatalog(models);
      if (models.enabled === false) {
        setUsage(null);
        return;
      }
      setUsage(await cloudFetch("/v1/ai/usage", {signal}).then(checkedJson<NonNullable<typeof usage>>));
    } catch (error) {if (!signal?.aborted) setMessage(error instanceof Error ? error.message : "Cloud AI is unavailable.");}
  }
  const load = useEffectEvent(refresh);
  useEffect(() => {
    let request: AbortController | undefined;
    const unsubscribe = watchCloudConnection((connected, identity) => {
      request?.abort();
      setCloudConnected(connected);
      setCloudUser(identity);
      setAuthError("");
      if (!connected) {setCatalog(null);setUsage(null);setMessage("");return;}
      request = new AbortController();
      void load(request.signal);
    });
    return () => {unsubscribe();request?.abort();};
  }, []);
  async function signIn() {
    if (authBusy) return;
    setAuthBusy(true);setAuthError("");
    try {await connectCloud(AbortSignal.timeout(90_000));}
    catch (error) {setAuthError(error instanceof Error ? error.message : "Google sign-in could not finish.");}
    finally {setAuthBusy(false);}
  }
  async function signOut() {
    if (authBusy) return;
    setAuthBusy(true);setAuthError("");
    try {await disconnectCloud();}
    catch (error) {setAuthError(error instanceof Error ? error.message : "Could not sign out.");}
    finally {setAuthBusy(false);}
  }
  const activeModels = catalog?.models.filter(model => model.enabled) ?? [];
  return <div className="stack atlas-ai-settings"><section className="panel stack" aria-label="Google account for Assistant">
    <div className="panel-head"><div><div className="atlas-cloud-head"><GoogleMark /><h2>Google account</h2>
      <StatusBadge tone={cloudConnected ? "success" : cloudConfigured ? "info" : "neutral"} dot>
        {cloudConnected ? "Signed in" : cloudConfigured ? "Sign in required" : "Unconfigured"}
      </StatusBadge></div>
      <p className="muted">{cloudConnected && cloudUser?.email
        ? <>Signed in as <strong>{cloudUser.email}</strong>. Cloud Gemini &amp; Model Garden requests use this owner account.</>
        : cloudConfigured
          ? "Sign in with Google to unlock live cloud LLM answers in Assistant and sync encrypted backups."
          : "Google sign-in and Cloud AI require Firebase configuration in this build."}</p></div>
      <div className="button-row">{cloudConfigured ? (cloudConnected === null
        ? <span className="muted" role="status">Checking Google account…</span>
        : cloudConnected
          ? <button type="button" disabled={authBusy} onClick={() => void signOut()}><Icon name="logout" /><span>Sign out</span></button>
          : <button type="button" className="primary atlas-google-signin" disabled={authBusy} onClick={() => void signIn()}><GoogleMark /><span>Sign in with Google</span></button>)
        : <button type="button" className="atlas-google-signin" disabled><GoogleMark /><span>Sign in with Google (Cloud unconfigured)</span></button>}</div>
    </div>
    {authError && <p role="alert" className="error">{authError}</p>}
  </section><section className="panel stack">
    <div className="panel-head"><div><h2>Conversation privacy</h2>
      <p className="muted">{cloudConfigured ? "When signed in with Google, Assistant uses live cloud models with your selected context chips. Recent chat and public search remain opt-in." :
        "Answers use the pages you attach. Conversation history stays encrypted on this device. Use Clear chat in Assistant to remove it."}</p></div>
      <StatusBadge tone={catalog?.enabled === false ? "warning" : cloudConfigured ? "info" : "neutral"} dot>
        {catalog?.enabled === false ? "Cloud AI paused" : activeModels.length ? `${activeModels.length} model${activeModels.length === 1 ? "" : "s"} active` : cloudConfigured ? "Cloud configured" : "On-device only"}
      </StatusBadge>
    </div>
    {catalog?.enabled === false && <p role="status">Cloud AI is disabled on this deployment. Check ATLAS_ENABLE_AI and ATLAS_AGENT_URL.</p>}
    {cloudConnected && activeModels.length > 0 && <p className="muted">Active models: {activeModels.map(m => m.label).join(" · ")}</p>}
    {cloudConfigured && <div className="button-row"><button type="button" onClick={() => void refresh()}><Icon name="refresh" /><span>Refresh AI usage</span></button></div>}
    {message && <p role="status">{message}</p>}
  </section>{cloudConfigured && <section className="panel stack"><h2>AI usage</h2>
    {usage ? <><div className="atlas-usage-meter"><div className="atlas-21-goal-row"><span>{usage.month}</span><strong>{usd(usage.used)} / {usd(usage.limit)}</strong></div>
      <AnimatedBar value={usage.used} max={Math.max(1, usage.limit)} label="Monthly AI budget usage" reduced={reduced} /></div>
      <p className="muted">Monthly usage includes confirmed costs and estimates for runs with unknown costs. Failed runs release their estimate. The daily analysis limit counts attempts.</p>
      {usage.runs.length ? <div className="table-scroll"><table><thead><tr>{["Time", "Model", "Reasoning", "Run", "Tokens in / out", "Calls", "Searches", "Estimate", "Usage cost"].map(name => <th key={name}>{name}</th>)}</tr></thead>
      <tbody>{usage.runs.map(run => <tr key={run.id}><td>{run.at ? new Date(run.at).toLocaleString("en-IN") : "—"}</td><td>{run.model}</td>
        <td>{run.reasoning}</td><td>{run.kind} · {run.status}</td><td>{run.input ?? "—"} / {run.output ?? "—"}</td><td>{run.calls ?? "—"}</td>
        <td>{run.search ?? "—"}</td><td data-sensitive>{usd(run.estimate)}</td><td data-sensitive>{run.cost == null ? "Unknown" : usd(run.cost)}</td></tr>)}</tbody></table></div>
       : <p className="muted">No cloud prompts logged this month.</p>}</> : <p className="muted">Usage appears here after signing in with Google.</p>}
  </section>}</div>;
}

export function Assistant({ledger, save, month, asOf, view, target, vaultKey, scope, privacy, navigate, renderDocuments, onDraft, launcher}: FeatureProps & {
  launcher: HTMLElement | null; view: View; target: string; vaultKey: CryptoKey; scope: string; privacy: boolean; navigate: (view: View, id?: string) => void;
  renderDocuments: (onReference: (document: AttachedDocument) => void) => ReactNode;
  onDraft: (draft: AssistantDraft) => boolean;
}) {
  const full = view === "Assistant";
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [floating, setFloating] = useState(false);
  const [question, setQuestion] = useState("");
  const [memory, setMemory] = useState<ChatConversationMemory>(() => ({version: 1, threadId: "", turns: [], threads: []}));
  const [includeHistory, setIncludeHistory] = useState(false);
  const [useCloud, setUseCloud] = useState(false);
  const [manualDevice, setManualDevice] = useState(false);
  const [selectedModelId, setSelectedModelId] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [memoryReady, setMemoryReady] = useState(false);
  const [memoryScope, setMemoryScope] = useState("");
  const [usePublicSearch, setUsePublicSearch] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [sources, setSources] = useState<Source[]>([]);
  const [attachment, setAttachment] = useState(false);
  const [linkedDocument, setLinkedDocument] = useState<{label: string; id: string; fact: Fact} | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState("");
  const [message, setMessage] = useState("");
  const [threadRailOpen, setThreadRailOpen] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const memoryVersion = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const fab = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const [cloudStatus, setCloudStatus] = useState<"disconnected" | "loading" | "ready" | "error">("disconnected");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const alive = useRef(true);
  const displayed = full || floating;
  const turns = memory.turns;
  const threadId = memory.threadId;
  const threads = memory.threads ?? [];

  useEffect(() => {
    if (typeof window === "undefined") return;
    const ctor = (window as unknown as {SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike}).SpeechRecognition
      || (window as unknown as {webkitSpeechRecognition?: new () => SpeechRecognitionLike}).webkitSpeechRecognition;
    setSpeechSupported(Boolean(ctor));
    if (typeof window.matchMedia === "function") {
      const mq = window.matchMedia("(max-width: 900px)");
      const sync = () => {
        setIsMobile(mq.matches);
        if (!mq.matches) setThreadRailOpen(true);
      };
      sync();
      mq.addEventListener("change", sync);
      return () => mq.removeEventListener("change", sync);
    }
  }, []);

  useEffect(() => () => {
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    recognitionRef.current?.stop();
  }, []);

  function toggleVoice() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const ctor = (window as unknown as {SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike}).SpeechRecognition
      || (window as unknown as {webkitSpeechRecognition?: new () => SpeechRecognitionLike}).webkitSpeechRecognition;
    if (!ctor) return;
    const rec = new ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = event => {
      const spoken = Array.from(event.results).map(r => r[0]?.transcript || "").join(" ").trim();
      if (spoken) {
        setQuestion(prev => prev ? `${prev.trimEnd()} ${spoken}` : spoken);
        requestAnimationFrame(() => composer.current?.focus());
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  function copyReply(text: string, index: number) {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(text).then(() => {
      if (!alive.current) return;
      setCopiedIndex(index);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => {if (alive.current) setCopiedIndex(null);}, 1600);
    }).catch(() => {});
  }

  useEffect(() => {
    const ask = (event: Event) => {
      if (privacy || loading) return;
      const detail = (event as CustomEvent<{view:View;prompt:string;id?:string}>).detail;
      if (!detail || !views.includes(detail.view)) return;
      setSources([{view:detail.view,id:detail.id}]);setQuestion(detail.prompt);
      if (!full) setFloating(true);
      requestAnimationFrame(() => composer.current?.focus());
    };
    window.addEventListener("atlas-ask-page",ask);
    return () => window.removeEventListener("atlas-ask-page",ask);
  },[privacy,loading,full]);

  useEffect(() => {if (privacy) controller.current?.abort();}, [privacy]);

  useEffect(() => {
    alive.current = true;
    setMemory({version: 1, threadId: "", turns: [], threads: []});
    setSources([]);setLinkedDocument(null);setQuestion("");setIncludeHistory(false);
    let generation = 0;
    const read = () => {
      const request = ++generation;
      setMemoryReady(false);
      void readDeviceState<Turn[] | ChatConversationMemory>(scope, "assistant-history", vaultKey).then(({value:history,version}) => {
        if (alive.current && request === generation) {
          memoryVersion.current = version;
          setMemory(conversationMemory(history));
          setMemoryReady(true);setMemoryScope(scope);
        }
      }).catch(() => {if (alive.current && request === generation) setMessage("Local conversation history could not be read.");});
    };
    read();
    window.addEventListener("atlas-device-library-restored", read);
    return () => {
      generation++;alive.current = false;controller.current?.abort();
      window.removeEventListener("atlas-device-library-restored", read);
    };
  }, [scope, vaultKey]);

  useEffect(() => {
    if (!displayed || !cloudConfigured) return;
    const read = new AbortController();
    let generation = 0;
    const unsubscribe = watchCloudConnection(connected => {
      const request = ++generation;
      if (connected) {
        setCloudStatus("loading");
        setCatalogError("");
        void readCatalog(read.signal).then(result => {
          if (!read.signal.aborted && request === generation) {
            setCatalog(result);
            setCloudStatus("ready");
            const hasEnabled = result.enabled !== false && result.models.some(item => item.enabled);
            if (hasEnabled && !manualDevice) setUseCloud(true);
          }
        }).catch(error => {
          if (!read.signal.aborted && request === generation) {
            setCatalog(null);
            setCloudStatus("error");
            setCatalogError(error instanceof Error ? error.message : "Could not load cloud AI models.");
          }
        });
      } else {setCatalog(null);setCatalogError("");setCloudStatus("disconnected");setUseCloud(false);setIncludeHistory(false);setUsePublicSearch(false);}
    });
    return () => {unsubscribe();read.abort();};
  }, [displayed, manualDevice]);

  useEffect(() => {
    if (full && !sources.length && !linkedDocument && assistantFact(ledger, "Overview", "overview", month, asOf)) {
      setSources([{view: "Overview"}]);
    }
  }, [full, sources.length, linkedDocument, ledger, month, asOf]);

  useEffect(() => {
    const log = conversation.current;
    if (displayed && log) log.scrollTop = turns.length || loading ? log.scrollHeight : 0;
  }, [displayed, turns, loading]);

  const enabledModels = useMemo(() => catalog?.enabled === false ? [] : (catalog?.models.filter(item => item.enabled) ?? []), [catalog]);
  const modelId = enabledModels.some(item => item.id === selectedModelId) ? selectedModelId : defaultModel(catalog);
  const cloudModel = enabledModels.find(item => item.id === modelId);
  const model = useCloud ? cloudModel : undefined;
  const attachments: {fact:Fact; link:{ref:string; view:View; id?:string; label:string}}[] = sources.flatMap(item => {
    const ref = viewIds[item.view];
    const fact = assistantFact(ledger, item.view, ref, month, asOf, item.id);
    return fact ? [{fact, link: {ref, view:item.view, id:item.id, label:label(item.view)}}] : [];
  });
  if (linkedDocument) attachments.splice(5, attachments.length - 5);
  if (linkedDocument) attachments.push({fact:linkedDocument.fact,link:{ref:linkedDocument.fact.ref,view:"Documents",id:linkedDocument.id,label:linkedDocument.label}});
  const context = attachments.map(item => item.fact);
  const history = includeHistory && memoryReady && memoryScope === scope ? turns.slice(-4).map(turn => ({role:turn.role, text:turn.text.slice(0,1000)})) : [];
  const rawQuestion = question.trim();
  const topic = publicTopic(rawQuestion);
  const previousQuestion = turns.findLast(turn => turn.role === "user")?.text;
  const canSearch = Boolean(topic && usePublicSearch && catalog?.publicSearch);
  const memoryVisible = memoryReady && memoryScope === scope;
  const canSend = Boolean(rawQuestion && !privacy && !loading && memoryVisible);

  async function persistMemory(nextMemory: ChatConversationMemory) {
    const update = await prepareDeviceUpdate(scope, vaultKey, "assistant-history", memoryVersion.current, nextMemory);
    memoryVersion.current = await commitDeviceUpdate(update);
    setMemory(nextMemory);
  }

  async function send(promptOverride?: string, onDevice?: string) {
    const activeQuestion = (promptOverride ?? rawQuestion).trim();
    if (!activeQuestion || privacy || loading || !memoryVisible || !alive.current || controller.current) return;
    const signal = new AbortController();
    const expectedVersion = memoryVersion.current;
    controller.current = signal;
    setPendingPrompt(activeQuestion);
    setLoading(true);setMessage("");
    const activeTopic = publicTopic(activeQuestion);
    const webIntent = detectWebResearchRequest(activeQuestion);
    const localWidget = planAssistantWidget(activeQuestion, ledger, asOf);
    const generatedWidgets: AssistantWidget[] = localWidget ? [localWidget] : [];
    try {
      const wait = AbortSignal.any([signal.signal, AbortSignal.timeout(60_000)]);
      let web: WebResult | undefined;
      let searchStatus = "";
      if ((usePublicSearch || webIntent.urls.length > 0) && (activeTopic || webIntent.wantsWeb)) {
        if (activeTopic && !webIntent.urls.length && catalog?.publicSearch) try {
          web = await checkedJson<WebResult>(await cloudFetch("/v1/ai/public-search", json({id: crypto.randomUUID(), topic: activeTopic}, wait)));
        } catch (problem) {
          if (signal.signal.aborted) return;
          searchStatus = problem instanceof Error ? problem.message : "Public search is temporarily unavailable.";
        }
        else if (catalog?.webResearch) try {
          web = await checkedJson<WebResult>(await cloudFetch("/v1/ai/web-research", json({
            id: crypto.randomUUID(),
            question: activeQuestion.slice(0, 600),
            urls: webIntent.urls,
          }, wait)));
        } catch (problem) {
          if (signal.signal.aborted) return;
          searchStatus = problem instanceof Error ? problem.message : "Web research is temporarily unavailable.";
        }
        else searchStatus = "Connect a deployment with Google Search / URL Context enabled to look up live web sources.";
      }
      const widgetAnswer = localWidget
        ? localWidget.kind === "spend-timeline"
          ? `${localWidget.title}: ${localWidget.entryCount} transaction(s) across ${localWidget.days.length} day(s) totaling ${money(localWidget.totalSpentMinor)}.`
          : `${localWidget.title}: ${localWidget.items.length} categories totaling ${money(localWidget.totalMinor)}.`
        : undefined;
      const result: Result = onDevice !== undefined ? {answer: onDevice || widgetAnswer || (web ? "Grounded web research summary:" :
        "Public research is unavailable for this request."), references: [], usage: web?.usage} :
        widgetAnswer && (!model || localWidget) ? {answer: widgetAnswer, references: []} :
        model ? await runAgent(threadId, activeQuestion, context, history, wait, status => setMessage(status), {model: model.id, reasoning: model.fallback}) : localAnswer(activeQuestion, context);
      signal.signal.throwIfAborted();
      const nextTurns: Turn[] = [...turns,{role:"user",text:activeQuestion},
        {role:"assistant",text:result.answer,sources:attachments.filter(item => result.references.includes(item.fact.ref)).map(item => item.link),
          ...(generatedWidgets.length ? {widgets: generatedWidgets} : {}),
          ...(web ? {web: {answer: web.answer, sources: web.sources}} : {})}].slice(-50) as Turn[];
      const nextMemory = withActiveTurns(memory, nextTurns);
      const update = await prepareDeviceUpdate(scope,vaultKey,"assistant-history",expectedVersion,nextMemory);
      signal.signal.throwIfAborted();
      memoryVersion.current = await commitDeviceUpdate(update);
      if (!signal.signal.aborted && alive.current) {
        setMemory(nextMemory);
        if (!promptOverride) setQuestion("");
        if (searchStatus) setMessage(searchStatus);
        else if (result.usage) setMessage(result.usage.cost === null ? "Usage cost unavailable for this run." : "Usage estimate " + usd(result.usage.cost));
      }
    } catch(error) {if (!signal.signal.aborted && alive.current) setMessage(error instanceof Error ? error.message : "Assistant could not answer.");}
    finally {controller.current = null;if (alive.current) {setLoading(false);setPendingPrompt("");}}
  }

  const attach = (item: Source) => {
    setSources(values => [item, ...values.filter(x => x.view !== item.view)].slice(0, 6));
  };

  function openFloating() {
    if (!floating) {
      if (assistantFact(ledger, view, viewIds[view], month, asOf, target)) attach({view,id:target});
      setFloating(true);
    } else setFloating(false);
  }

  async function signInFromAssistant() {
    if (authBusy) return;
    setAuthBusy(true);setMessage("");
    try {await connectCloud(AbortSignal.timeout(90_000));}
    catch (error) {setMessage(error instanceof Error ? error.message : "Google sign-in could not finish.");}
    finally {setAuthBusy(false);}
  }

  const dispatchPrompt = (promptText: string, fromRegenerate = false) => {
    const clean = promptText.trim();
    if (!clean || privacy || loading || !memoryVisible || controller.current) return;
    if (!fromRegenerate) {
      const action = parseAssistantAction(clean, ledger, asOf);
      if (action && action.kind !== "help") {
        if (action.kind === "transaction" && !ledger.accounts.length) setMessage("Add an account in Accounts before drafting a transaction.");
        else if (onDraft(action)) {setMessage("");setQuestion("");setFloating(false);}
        return;
      }
      if (!model && action?.kind === "help") {
        setMessage(action.message);
        return;
      }
    }
    if (model) {
      void send(fromRegenerate ? clean : undefined);
      return;
    }
    const qTopic = publicTopic(clean);
    const onDevice = attributedAnswer(ledger, clean, asOf, previousQuestion) ?? savingsAnswer(ledger, clean, asOf, qTopic);
    if (onDevice !== undefined || (qTopic && usePublicSearch)) void send(fromRegenerate ? clean : undefined, onDevice ?? "");
    else void send(fromRegenerate ? clean : undefined);
  };

  const requestSend = () => {
    if (!canSend) return;
    dispatchPrompt(rawQuestion, false);
  };

  const chooseStarter = (item: typeof starters[number]) => {
    attach({view:item.view});setQuestion(item.text);composer.current?.focus();
  };

  const empty = !turns.length && !loading;
  const pulse = useMemo(() => {
    if (privacy || !ledger.accounts.length) return null;
    const period = displayPeriod(ledger, month, asOf);
    const cash = cashMetrics(ledger, month, asOf, period);
    const {position, worth} = netWorthMetrics(ledger, asOf);
    const coverage = paymentCoverage(ledger, asOf, position.cash);
    return {worth, surplus: cash.projectedCashSurplus, due: coverage.due};
  }, [ledger, month, asOf, privacy]);

  const pinnedQuestions = useMemo(() => {
    const saved = rows(row(ledger.settings.dailyV6).savedQuestions)
      .map(q => ({id: field(q, "id"), text: field(q, "text")}))
      .filter(q => q.id && q.text);
    return saved;
  }, [ledger.settings.dailyV6]);

  function pinQuestion(text: string) {
    const clean = text.trim();
    if (!clean) return;
    if (pinnedQuestions.some(q => q.text.toLowerCase() === clean.toLowerCase())) {
      void save(s => ({
        ...s,
        settings: {...s.settings, dailyV6: {...row(s.settings.dailyV6), savedQuestions: rows(row(s.settings.dailyV6).savedQuestions).filter(q => field(q, "text").toLowerCase() !== clean.toLowerCase())}}
      }));
      return;
    }
    void save(s => ({
      ...s,
      settings: {...s.settings, dailyV6: {...row(s.settings.dailyV6), savedQuestions: [...rows(row(s.settings.dailyV6).savedQuestions).slice(-7), {id: crypto.randomUUID(), text: clean}]}}
    }));
  }

  const cloudIdentity = getCloudUser();
  const firstName = cloudIdentity?.name?.trim().split(/\s+/)[0];

  const mainStage = <div className="atlas-gemini-main">
    <header className="atlas-chat-bar"><div className="atlas-chat-heading">
      {full && <button type="button" className="atlas-chat-tool atlas-gemini-rail-toggle" aria-label={threadRailOpen ? "Hide recent chats" : "Show recent chats"}
        aria-expanded={threadRailOpen} title="Recent chats" onClick={() => setThreadRailOpen(v => !v)}><Icon name="sidebar" /></button>}
      <span className="assistant-mark atlas-editions-foil"><AtlasEditionsLogo size="sm" /></span>
      <div className="atlas-chat-title-group">
        <div className="atlas-gemini-brand-row">
          {full ? <strong>Ask Atlas</strong> : <Dialog.Title>Ask Atlas</Dialog.Title>}
          {cloudModel && !privacy ? (
            <select name="assistantCloudModel" className="atlas-gemini-model-pill" aria-label="Choose cloud model" disabled={loading}
              value={useCloud ? modelId : "local"}
              onChange={event => {
                if (event.target.value === "local") {
                  setManualDevice(true);setUseCloud(false);setIncludeHistory(false);
                } else {
                  setManualDevice(false);setUseCloud(true);setSelectedModelId(event.target.value);
                }
              }}>
              {enabledModels.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              <option value="local">On-device engine</option>
            </select>
          ) : (
            <span className="atlas-chat-status" data-ready={cloudStatus === "ready" && Boolean(model)}>{model ? model.label : "On-device"}</span>
          )}
        </div>
        <div className="atlas-chat-subline">
          <span className="atlas-memory-badge" title="Conversation history is encrypted in this vault.">{memoryReady ? `${turns.length} ${turns.length === 1 ? "message" : "messages"}` : "Opening memory…"}</span>
        </div>
      </div>
    </div><div className="atlas-chat-actions">
      {full && !privacy && <button type="button" className="atlas-chat-tool" aria-label="New chat" title="New chat" disabled={loading || !memoryVisible}
        onClick={() => {
          const next = startNewThread(memory);
          if (next !== memory) void persistMemory(next);
          setIncludeHistory(false);
          requestAnimationFrame(() => composer.current?.focus());
        }}><Icon name="plus" /></button>}
      {!privacy && rawQuestion.length > 3 && <button type="button" className="atlas-chat-tool" aria-label={pinnedQuestions.some(q => q.text.toLowerCase() === rawQuestion.toLowerCase()) ? "Unpin question" : "Pin question shortcut"} title="Pin Ask Atlas shortcut"
        onClick={() => pinQuestion(rawQuestion)}><Icon name="pin" /></button>}
      {!privacy && turns.length > 0 && <button type="button" className="atlas-chat-tool" aria-label="Clear chat" title="Clear chat" disabled={loading} onClick={() => setConfirmClear(true)}><Icon name="trash" /></button>}
      {!full && <button type="button" className="atlas-chat-tool" aria-label="Open full Assistant" title="Open full Assistant" onClick={() => {navigate("Assistant");setFloating(false);}}><Icon name="expand" /></button>}
      {!full && <Dialog.CloseTrigger asChild><button className="atlas-chat-tool" aria-label="Close Assistant" title="Close Assistant" type="button"><Icon name="close" /></button></Dialog.CloseTrigger>}
    </div></header>
    {pulse && <div className="atlas-assistant-pulse-strip" aria-label="Live financial context">
      <button type="button" onClick={() => {attach({view: "Overview"});setQuestion("How has my net worth changed?");composer.current?.focus();}}>
        <small>Net worth</small><strong>{money(pulse.worth)}</strong>
      </button>
      <button type="button" onClick={() => {attach({view: "Overview"});setQuestion("What are my savings?");composer.current?.focus();}}>
        <small>Surplus</small><strong>{money(pulse.surplus)}</strong>
      </button>
      <button type="button" onClick={() => {attach({view: "Payment calendar"});setQuestion("What payments are coming up?");composer.current?.focus();}}>
        <small>Due 14d</small><strong>{money(pulse.due)}</strong>
      </button>
    </div>}
    {!privacy && cloudConfigured && cloudStatus === "disconnected" && <div className="atlas-chat-cloud-banner" role="region" aria-label="Google sign-in for Assistant">
      <span>Sign in with Google to unlock live Gemini cloud answers.</span>
      <button type="button" className="primary atlas-google-signin" disabled={authBusy} onClick={() => void signInFromAssistant()}><GoogleMark /><span>Sign in with Google</span></button>
    </div>}
    {!privacy && cloudConfigured && cloudStatus === "error" && <div className="atlas-chat-cloud-banner" role="alert">
      <span className="error">{catalogError || "Cloud AI could not be reached."}</span>
    </div>}
    {privacy ? <p className="atlas-chat-private">Show amounts to open your conversation and send questions.</p> : <>
    <div ref={conversation} className="atlas-chat-history" role="log" aria-label="Conversation">
      <div className="atlas-gemini-stream">
      {empty && <div className="atlas-gemini-welcome" data-mode={full ? "page" : "sheet"}>
        {full ? (
          <div className="atlas-gemini-greeting">
            <span className="atlas-gemini-spark" aria-hidden="true"><AtlasEditionsLogo size="md" /></span>
            <h2 className="atlas-gemini-headline">
              <span>{greetingLine()}{firstName ? `, ${firstName}` : ""}</span>
              <small>What’s your next money move?</small>
            </h2>
            <p className="muted">Query live cashflow, compare accounts, or draft transactions in plain English.</p>
          </div>
        ) : (
          <div className="atlas-ask-hero" data-mode="sheet">
            <div className="atlas-ask-hero-visual" aria-hidden="true">
              <EditionsAssistantStageCanvas reduced={reduced} thinking={loading} />
            </div>
            <div className="atlas-ask-hero-copy">
              <span className="atlas-ask-hero-kicker"><Icon name="sparkle" /><span>Ask Atlas</span></span>
              <h2>Ask about your money</h2>
              <p>Choose a prompt or type a transaction, reminder, or question.</p>
            </div>
          </div>
        )}
      </div>}
      {empty && pinnedQuestions.length > 0 && <div className="atlas-quick-prompts atlas-pinned-shortcuts" aria-label="Pinned Ask Atlas shortcuts">
        {pinnedQuestions.map(item => <button type="button" key={item.id} onClick={() => {setQuestion(item.text);composer.current?.focus();}}>
          <Icon name="pin" /><span>{item.text}</span>
        </button>)}
      </div>}
      {empty && !attachment && <div className="atlas-chat-starters" aria-label="Suggested questions">{starters.slice(0, full ? starters.length : 4).map((item, idx) => <motion.button
        type="button" key={item.label} aria-label={item.label} title={item.text} onClick={() => chooseStarter(item)}
        initial={reduced ? false : {opacity: 0, y: 8}}
        animate={{opacity: 1, y: 0}}
        transition={reduced ? {duration: 0} : {duration: 0.28, delay: idx * 0.045, ease: [0.22, 1, 0.36, 1]}}>
        <span className="atlas-starter-icon" data-tone={viewTones[item.view]}><Icon name={item.icon} /></span><span className="atlas-starter-copy"><strong>{item.label}</strong><small>{item.text}</small></span><Icon name="right" />
      </motion.button>)}</div>}
      {!memoryVisible && <p role="status" className="atlas-chat-loading-note">Opening encrypted conversation…</p>}
      {(memoryVisible ? turns : []).map((turn, i) => {
        const promptForTurn = turn.role === "assistant" && i > 0 && turns[i - 1]?.role === "user" ? turns[i - 1].text : "";
        return turn.role === "user"
          ? <motion.article className="atlas-message" data-role="user" key={i}
              initial={reduced ? false : {opacity: 0, y: 10, scale: 0.99}}
              animate={{opacity: 1, y: 0, scale: 1}}
              transition={reduced ? {duration: 0} : {duration: 0.24, ease: [0.22, 1, 0.36, 1]}}>
              <small className="sr-only">You</small><div className="atlas-message-bubble"><p>{turn.text}</p></div>
            </motion.article>
          : <motion.article className="atlas-message atlas-gemini-reply" data-role="assistant" key={i}
              initial={reduced ? false : {opacity: 0, y: 10, scale: 0.995}}
              animate={{opacity: 1, y: 0, scale: 1}}
              transition={reduced ? {duration: 0} : {duration: 0.28, ease: [0.22, 1, 0.36, 1]}}>
              <div className="atlas-assistant-avatar atlas-editions-foil" aria-hidden="true"><AtlasEditionsLogo size="sm" /></div>
              <div className="atlas-message-content">
                <div className="atlas-message-head"><small>Ask Atlas</small></div>
                <FormattedAnswer text={turn.text} />
                {Boolean(turn.widgets?.length) && <div className="stack">{turn.widgets!.map(widget => <AgUiWidgetRenderer key={widget.id} widget={widget} ledger={ledger} />)}</div>}
                {Boolean(turn.sources?.length) && <div className="atlas-message-sources">{turn.sources!.map(source => <button type="button" data-tone={viewTones[source.view]} key={source.ref} onClick={() => {navigate(source.view,source.id);setFloating(false);}}><Icon name={viewIcons[source.view]} /><span>{source.label}</span><Icon name="right" /></button>)}</div>}
                {turn.web && <div className="atlas-chat-web"><strong><Icon name="globe" /><span>Public research</span></strong><p>{turn.web.answer}</p>
                  <ul>{turn.web.sources.map((source, index) => /^https:\/\//.test(source.url) && <li key={source.url + index}>
                    <a href={source.url} target="_blank" rel="noopener noreferrer"><span>{source.title}</span><Icon name="external" /></a>
                  </li>)}</ul></div>}
                <div className="atlas-message-actions">
                  <button type="button" className="atlas-msg-action" aria-label={copiedIndex === i ? "Copied response" : "Copy response"} title="Copy response" onClick={() => copyReply(turn.text, i)}>
                    <Icon name={copiedIndex === i ? "check" : "copy"} /><span>{copiedIndex === i ? "Copied" : "Copy"}</span>
                  </button>
                  {promptForTurn && <button type="button" className="atlas-msg-action" disabled={loading} title="Regenerate response" onClick={() => dispatchPrompt(promptForTurn, true)}>
                    <Icon name="refresh" /><span>Retry</span>
                  </button>}
                  {promptForTurn && <button type="button" className="atlas-msg-action" title="Pin prompt shortcut" onClick={() => pinQuestion(promptForTurn)}>
                    <Icon name="pin" /><span>{pinnedQuestions.some(q => q.text.toLowerCase() === promptForTurn.toLowerCase()) ? "Pinned" : "Pin"}</span>
                  </button>}
                </div>
              </div>
            </motion.article>;
      })}
      {loading && <><article className="atlas-message" data-role="user"><small className="sr-only">You</small><div className="atlas-message-bubble"><p>{pendingPrompt || rawQuestion}</p></div></article>
        <article className="atlas-message atlas-gemini-reply" data-role="assistant"><div className="atlas-assistant-avatar atlas-editions-foil" aria-hidden="true"><EditionsOrbCanvas variant="brief" reduced={reduced} /></div><div className="atlas-message-content"><div className="atlas-message-head"><small>Ask Atlas</small></div><p className="atlas-thinking"><span className="atlas-pulse" aria-hidden="true"><i /><i /><i /></span>Thinking through your figures…</p>
        <button type="button" className="atlas-msg-action" onClick={() => {
          controller.current?.abort();
          setMessage("Request cancelled.");
        }}>Cancel response</button></div></article></>}
      </div>
    </div>
    {turns.length > 0 && !attachment && <div className="atlas-quick-prompts" aria-label="Quick follow-up prompts">
      {quickFollowups.map(item => <button type="button" key={item.label} disabled={loading} onClick={() => {
        attach({view: item.view});setQuestion(item.prompt);composer.current?.focus();
      }}><Icon name="sparkle" /><span>{item.label}</span></button>)}
    </div>}
    <form className="assistant-composer atlas-gemini-composer" onSubmit={event => {event.preventDefault();requestSend();}}>
      {attachments.length > 0 && <div className="atlas-chat-chips">{attachments.map(item => <button type="button" key={item.link.ref}
        data-tone={viewTones[item.link.view]}
        disabled={loading} aria-label={"Remove reference to " + item.link.label}
        title={item.fact.start + " to " + item.fact.end}
        onClick={() => {if (item.link.view === "Documents") setLinkedDocument(null);
          else setSources(values => values.filter(x => x.view !== item.link.view));}}><Icon name={viewIcons[item.link.view]} /><span>{item.link.label}</span><Icon name="close" /></button>)}</div>}
      <div className="atlas-composer-row">
        <div className="atlas-chat-attachments"><label className="atlas-context-picker" title="Add context"><span className="sr-only">Reference another tab</span>
          <span className="atlas-context-pill" aria-hidden="true"><Icon name="layers" /><span className="atlas-pill-text">Context</span><Icon name="down" className="atlas-context-caret" /></span>
          <select name="assistantReference" value="" disabled={loading} onChange={event => {if(event.target.value) attach({view:event.target.value as View});}}>
            <option value="">Add context</option>{sourceViews.map(item => <option value={item} key={item}>{label(item)}</option>)}
          </select></label>
          {full && <button type="button" aria-expanded={attachment} disabled={loading} title="Attach document" onClick={() => setAttachment(!attachment)}><Icon name="file" /><span className="atlas-pill-text">Document</span></button>}
        </div>
        <label className="atlas-composer-field"><span className="sr-only">Your question</span><Textarea unstyled name="assistantQuestion" autoComplete="off" ref={composer} rows={1} maxLength={1600} value={question} disabled={loading}
          onChange={event => setQuestion(event.target.value)} onKeyDown={event => {if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();requestSend();
        }}} placeholder={listening ? "Listening…" : "Ask Atlas about your finances, or draft an entry…"} /></label>
        {speechSupported && <button type="button" className="atlas-mic-btn" data-listening={listening} aria-label={listening ? "Stop voice input" : "Voice input"} title={listening ? "Stop listening" : "Dictate question"} disabled={loading} onClick={toggleVoice}>
          <Icon name="mic" />
        </button>}
        <Button unstyled type="submit" className="primary assistant-send" aria-label="Send question" title="Send question" aria-describedby={model ? "assistant-cloud-note" : undefined} disabled={!canSend}><Icon name="send" /></Button>
      </div>
      {(topic || model || catalog?.webResearch) && <div className="atlas-composer-extras">
        {model && turns.length > 0 && <label className="atlas-chat-include-history atlas-toggle-pill" data-checked={includeHistory}><input type="checkbox" name="includeHistory" disabled={loading} checked={includeHistory}
          onChange={event => setIncludeHistory(event.target.checked)} /><Icon name="clock" /><span>Recent chat</span></label>}
        {(topic || catalog?.webResearch) && <label className="atlas-chat-include-history atlas-toggle-pill" data-checked={usePublicSearch}><input type="checkbox" checked={usePublicSearch} disabled={loading}
          onChange={event => setUsePublicSearch(event.target.checked)} /><Icon name="globe" />
          <span>{topic ? `Search public sources · ${publicTopicLabels[topic]}` : "Google Search + URL Context"}{catalog?.publicSearch || catalog?.webResearch ? "" : " · unavailable offline"}</span></label>}
        {model && <small className="muted" id="assistant-cloud-note">Cloud replies use {model.label} with your question, attached figures and selected recent chat.</small>}
      </div>}
    </form>
    {full && attachment && renderDocuments(document => {
      const hints = documentHints(document);
      const values: Record<string,number> = {};
      if (document.kind === "Tax evidence") for (const key of ["salary","interest","tds"] as const) {
        const value = hints[key];
        if (value !== undefined) values[key] = minor(value);
      }
      if (document.staged?.length) {
        values.debit = document.staged.reduce((total, line) => total + Math.max(0,-line.signed),0);
        values.credit = document.staged.reduce((total, line) => total + Math.max(0,line.signed),0);
        values.count = document.staged.length;
      }
      if (!Object.keys(values).length) {setMessage("This document has no supported figures to attach. You can enter the values in your question.");return;}
      const dates = document.staged?.map(item => item.entry.date).sort();
      const ref = document.kind === "Tax evidence" ? "tax-document" : "statement-document";
      setLinkedDocument({id:document.id,label:document.name,fact:{ref,start:dates?.[0] ?? document.date,end:dates?.at(-1) ?? document.date,values}});
      setAttachment(false);setMessage("Extracted figures attached.");
    })}
    {message && <p className="atlas-chat-status" role="status">{message}</p>}
    </>}
  </div>;

  const chat = <section className={"atlas-chat assistant-workspace atlas-editions-surface " + (full ? "panel atlas-content-enter atlas-gemini-shell" : "")}
    data-mode={full ? "page" : "sheet"} data-empty={empty} data-rail={full && threadRailOpen ? "open" : "closed"}>
    {full && threadRailOpen && !privacy && <aside className="atlas-gemini-sidebar" aria-label="Recent chats">
      <button type="button" className="atlas-gemini-new-chat" disabled={loading || !memoryVisible} onClick={() => {
        const next = startNewThread(memory);
        if (next !== memory) void persistMemory(next);
        setIncludeHistory(false);
        if (isMobile) setThreadRailOpen(false);
        requestAnimationFrame(() => composer.current?.focus());
      }}><Icon name="plus" /><span>New chat</span></button>
      <div className="atlas-gemini-thread-list">
        {threads.map(thread => (
          <div className="atlas-gemini-thread-row" data-active={thread.id === threadId} key={thread.id}>
            <button type="button" className="atlas-gemini-thread-btn" disabled={loading} onClick={() => {
              setMemory(selectThread(memory, thread.id));
              setIncludeHistory(false);
              if (isMobile) setThreadRailOpen(false);
            }}>
              <Icon name="chat" />
              <span>{thread.title}</span>
            </button>
            {threads.length > 1 && <button type="button" className="atlas-gemini-thread-del" aria-label={`Delete chat ${thread.title}`} disabled={loading} onClick={() => {
              void persistMemory(removeThread(memory, thread.id));
            }}><Icon name="close" /></button>}
          </div>
        ))}
      </div>
    </aside>}
    {mainStage}
  </section>;

  return <>
    {full ? chat : <>
      {isMobile && launcher && view !== "Data & settings" && createPortal(<Button unstyled ref={fab} className="icon-button atlas-assistant-launch" type="button"
        aria-label="Open Assistant" title="Open Assistant" aria-haspopup="dialog" aria-expanded={floating} onClick={openFloating}>
        <Icon name="sparkle" />
      </Button>, launcher)}
      {!isMobile && view !== "Data & settings" && <Button unstyled ref={fab} className="assistant-floating atlas-editions-fab" type="button"
        aria-label="Open Assistant" title="Ask Atlas" aria-haspopup="dialog" aria-expanded={floating} onClick={openFloating}>
        <AtlasEditionsLogo size="sm" />
        <span>Ask Atlas</span>
      </Button>}
      <Dialog.Root unstyled open={floating} onOpenChange={event => {
        setFloating(event.open);
        if (!event.open) requestAnimationFrame(() => fab.current?.focus());
      }} scrollBehavior="inside"
        finalFocusEl={() => fab.current} lazyMount unmountOnExit>
        <Portal><Dialog.Backdrop className="assistant-backdrop" />
          <Dialog.Positioner className="assistant-positioner"><Dialog.Content className="assistant-sheet">
            {chat}
          </Dialog.Content></Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>}
    {confirmClear && !privacy && <Editor title="Clear conversation?" close={() => setConfirmClear(false)} busy={loading}
      submit="Clear conversation" onSave={async () => {
        controller.current?.abort();
        const cleared = removeThread(memory, threadId);
        await persistMemory(cleared);
        setIncludeHistory(false);
        return true;
      }}><p>This removes the active conversation from this device.</p></Editor>}
  </>;
}
