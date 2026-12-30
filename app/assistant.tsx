import {useEffect, useEffectEvent, useRef, useState, type ReactNode} from "react";
import {createPortal} from "react-dom";
import {motion, useReducedMotion} from "motion/react";
import {Button, Dialog, Portal, Textarea} from "@chakra-ui/react";
import {assistantFact, formatFact, localAnswer, usd, type Fact, type Model, type Turn, type Usage, type WebSource} from "../lib/assistant";
import {parseAssistantAction, type AssistantDraft} from "../lib/assistant-actions";
import {attributedAnswer, publicTopic, publicTopicLabels, savingsAnswer} from "../lib/finance-answers";
import {checkedJson, cloudConfigured, cloudFetch, json, watchCloudConnection} from "../lib/cloud";
import {field, row} from "../lib/ledger";
import {viewIcons, viewIds, views, viewTones, type View} from "../lib/navigation";
import {commitDeviceUpdate, prepareDeviceUpdate, readDeviceState} from "../lib/vault";
import {documentHints, type ExtractedDocument} from "../lib/documents";
import {minor} from "../lib/ledger";
import type {Staged} from "../lib/files";
import {Editor, type FeatureProps} from "./feature-ui";
import {Icon, type IconName} from "./icons";
import {AnimatedBar} from "./motion-primitives";
import {StatusBadge} from "./components-21st";
import {runAgent} from "../lib/ag-ui";
import {conversationMemory, type ChatConversationMemory} from "../lib/conversation-memory";

type Catalog = {enabled?: boolean; models: Model[]; research: boolean; publicSearch?: boolean};
type Result = {answer: string; references: string[]; usage?: Usage};
type WebResult = {answer: string; sources: WebSource[]; usage?: Usage};
type Source = {view: View; id?: string};
type AttachedDocument = ExtractedDocument & {staged?: Staged[]};
const label = (view: View) => view === "Overview" ? "Dashboard" : view;
const sourceViews = views.filter(view => !["Assistant", "Data & settings", "Documents", "Receipts", "Cashback", "Reconciliation"].includes(view));

function renderInlineAmounts(line: string): ReactNode {
  const parts = line.split(/(₹[\d,]+(?:\.\d{1,2})?)/g);
  return parts.map((part, index) => index % 2 === 1 ? <span className="atlas-msg-num" key={index}>{part}</span> : part);
}

function FormattedAnswer({text}: {text: string}) {
  const blocks = text.split(/\n{2,}/).filter(Boolean);
  return <div className="atlas-message-body">{blocks.map((block, index) => {
    const lines = block.split("\n").map(line => line.trimEnd()).filter(Boolean);
    if (lines.length > 1 && lines.every(line => /^[-•]\s+/.test(line))) {
      return <ul key={index}>{lines.map((line, i) => <li key={i}>{renderInlineAmounts(line.replace(/^[-•]\s+/, ""))}</li>)}</ul>;
    }
    return <p key={index}>{lines.map((line, i) => <span key={i}>{i > 0 && <br />}{renderInlineAmounts(line)}</span>)}</p>;
  })}</div>;
}
const starters: {label: string; text: string; view: View; icon: IconName}[] = [
  {label: "Plan a trip", text: "Can I save ₹20,000 monthly for an international trip?", view: "Goals", icon: "goals"},
  {label: "Review my spending", text: "Am I within my budget?", view: "Monthly budget", icon: "wallet"},
  {label: "See upcoming bills", text: "What payments are coming up?", view: "Payment calendar", icon: "calendar"},
  {label: "Build an emergency fund", text: "How can I build an emergency fund?", view: "Goals", icon: "shield"},
];
const defaultModel = (catalog: Catalog | null) => catalog?.models.some(model => model.id === "gemini-3.1-flash-lite" && model.enabled)
  ? "gemini-3.1-flash-lite" : catalog?.models.some(model => model.id === "gemini-4-hydrogen" && model.enabled) ? "gemini-4-hydrogen" : "local";

async function readCatalog(signal?: AbortSignal) {
  return checkedJson<Catalog>(await cloudFetch("/v1/ai/models", {signal}));
}

export function AssistantSettings({ledger}: FeatureProps) {
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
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
    const unsubscribe = watchCloudConnection(connected => {
      request?.abort();
      if (!connected) {setCatalog(null);setUsage(null);setMessage("");return;}
      request = new AbortController();
      void load(request.signal);
    });
    return () => {unsubscribe();request?.abort();};
  }, []);
  return <div className="stack atlas-ai-settings"><section className="panel stack">
    <div className="panel-head"><div><h2>Conversation privacy</h2>
      <p className="muted">{cloudConfigured ? "Chats start on this device. Choose Cloud in a conversation to share your question and selected figures. Recent chat and public search are opt-in." :
        "Answers use the pages you attach. Conversation history stays encrypted on this device. Use Clear chat in Assistant to remove it."}</p></div>
      <StatusBadge tone={catalog?.enabled === false ? "warning" : cloudConfigured ? "info" : "neutral"} dot>
        {catalog?.enabled === false ? "Cloud AI paused" : cloudConfigured ? "Cloud configured" : "On-device only"}
      </StatusBadge>
    </div>
    {catalog?.enabled === false && <p role="status">Cloud AI is disabled on this deployment. On-device figures are available.</p>}
    {cloudConfigured && <div className="button-row"><button onClick={() => void refresh()}><Icon name="refresh" /><span>Refresh AI usage</span></button></div>}
    {message && <p role="status">{message}</p>}
  </section>{cloudConfigured && <section className="panel stack"><h2>AI usage</h2>
    {usage ? <><div className="atlas-usage-meter"><div className="atlas-21-goal-row"><span>{usage.month}</span><strong>{usd(usage.used)} / {usd(usage.limit)}</strong></div>
      <AnimatedBar value={usage.used} max={Math.max(1, usage.limit)} label="Monthly AI budget usage" reduced={reduced} /></div>
      {usage.runs.length ? <div className="table-scroll"><table><thead><tr>{["Time", "Model", "Reasoning", "Run", "Tokens in / out", "Calls", "Searches", "Estimate", "Usage cost"].map(name => <th key={name}>{name}</th>)}</tr></thead>
      <tbody>{usage.runs.map(run => <tr key={run.id}><td>{run.at ? new Date(run.at).toLocaleString("en-IN") : "—"}</td><td>{run.model}</td>
        <td>{run.reasoning}</td><td>{run.kind} · {run.status}</td><td>{run.input ?? "—"} / {run.output ?? "—"}</td><td>{run.calls ?? "—"}</td>
        <td>{run.search ?? "—"}</td><td data-sensitive>{usd(run.estimate)}</td><td data-sensitive>{run.cost === null ? "Unknown" : usd(run.cost)}</td></tr>)}</tbody></table></div>
       : <p className="muted">No cloud prompts logged this month.</p>}</> : <p className="muted">Usage appears here after connecting to the cloud.</p>}
  </section>}</div>;
}

export function Assistant({ledger, month, asOf, view, target, vaultKey, scope, privacy, navigate, renderDocuments, onDraft, launcher}: FeatureProps & {
  launcher: HTMLElement | null; view: View; target: string; vaultKey: CryptoKey; scope: string; privacy: boolean; navigate: (view: View, id?: string) => void;
  renderDocuments: (onReference: (document: AttachedDocument) => void) => ReactNode;
  onDraft: (draft: AssistantDraft) => boolean;
}) {
  const full = view === "Assistant";
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [floating, setFloating] = useState(false);
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [useCloud, setUseCloud] = useState(false);
  const [threadId, setThreadId] = useState("");
  const [memoryReady, setMemoryReady] = useState(false);
  const [memoryScope, setMemoryScope] = useState("");
  const [usePublicSearch, setUsePublicSearch] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [sources, setSources] = useState<Source[]>([]);
  const [attachment, setAttachment] = useState(false);
  const [linkedDocument, setLinkedDocument] = useState<{label: string; id: string; fact: Fact} | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const memoryVersion = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const fab = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const [cloudStatus, setCloudStatus] = useState<"disconnected" | "loading" | "ready" | "error">("disconnected");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const copyTimer = useRef<number | null>(null);
  const alive = useRef(true);
  const displayed = full || floating;
  useEffect(() => () => {if (copyTimer.current) window.clearTimeout(copyTimer.current);}, []);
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
    setTurns([]);setSources([]);setLinkedDocument(null);setQuestion("");
    setIncludeHistory(false);
    let generation = 0;
    const read = () => {
      const request = ++generation;
      setMemoryReady(false);
      void readDeviceState<Turn[] | ChatConversationMemory>(scope, "assistant-history", vaultKey).then(({value:history,version}) => {
        if (alive.current && request === generation) {
          memoryVersion.current = version;
          const memory = conversationMemory(history);
          setTurns(memory.turns);setThreadId(memory.threadId);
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
        void readCatalog(read.signal).then(result => {
          if (!read.signal.aborted && request === generation) {setCatalog(result);setCloudStatus("ready");}
        }).catch(() => {
          if (!read.signal.aborted && request === generation) {setCatalog(null);setCloudStatus("error");}
        });
      } else {setCatalog(null);setCloudStatus("disconnected");setUseCloud(false);setIncludeHistory(false);setUsePublicSearch(false);}
    });
    return () => {unsubscribe();read.abort();};
  }, [displayed]);
  useEffect(() => {
    const log = conversation.current;
    if (displayed && log) log.scrollTop = log.scrollHeight;
  }, [displayed, turns, loading]);

  const modelId = defaultModel(catalog);
  const cloudModel = catalog?.models.find(item => item.id === modelId && item.enabled);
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

  async function send(onDevice?: string) {
    if (!canSend || !alive.current || controller.current) return;
    const signal = new AbortController();
    const expectedVersion = memoryVersion.current;
    controller.current = signal;
    setLoading(true);setMessage("");
    try {
      const wait = AbortSignal.any([signal.signal, AbortSignal.timeout(60_000)]);
      let web: WebResult | undefined;
      let searchStatus = "";
      if (onDevice !== undefined && topic && usePublicSearch) {
        if (canSearch) try {
          web = await checkedJson<WebResult>(await cloudFetch("/v1/ai/public-search", json({id: crypto.randomUUID(), topic}, wait)));
        } catch (problem) {
          if (signal.signal.aborted) return;
          searchStatus = problem instanceof Error ? problem.message : "Public search is temporarily unavailable.";
        }
        else searchStatus = "Connect a deployment with public search enabled to look up current sources.";
      }
      const result: Result = onDevice !== undefined ? {answer: onDevice || (web ? "Public sources for " + publicTopicLabels[topic!] + "." :
        "Public research is unavailable for this request."), references: [], usage: web?.usage} :
        model ? await runAgent(threadId,rawQuestion,context,history,wait,status => setMessage(status)) : localAnswer(rawQuestion, context);
      signal.signal.throwIfAborted();
      const next: Turn[] = [...turns,{role:"user",text:rawQuestion},
        {role:"assistant",text:result.answer,sources:attachments.filter(item => result.references.includes(item.fact.ref)).map(item => item.link),
          ...(web ? {web: {answer: web.answer, sources: web.sources}} : {})}].slice(-50) as Turn[];
      const update = await prepareDeviceUpdate(scope,vaultKey,"assistant-history",expectedVersion,{version:1,threadId,turns:next} satisfies ChatConversationMemory);
      signal.signal.throwIfAborted();
      memoryVersion.current = await commitDeviceUpdate(update);
      if (!signal.signal.aborted && alive.current) {
        setTurns(next);setQuestion("");
        if (searchStatus) setMessage(searchStatus);
        else if (result.usage) setMessage(result.usage.cost === null ? "Usage cost unavailable for this run." : "Usage estimate " + usd(result.usage.cost));
      }
    } catch(error) {if (!signal.signal.aborted && alive.current) setMessage(error instanceof Error ? error.message : "Assistant could not answer.");}
    finally {controller.current = null;if (alive.current) setLoading(false);}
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

  const requestSend = () => {
    if (!canSend || controller.current) return;
    const action = parseAssistantAction(rawQuestion, ledger, asOf);
    if (action) {
      if (action.kind === "help") setMessage(action.message);
      else if (action.kind === "transaction" && !ledger.accounts.length) setMessage("Add an account in Accounts before drafting a transaction.");
      else if (onDraft(action)) {setMessage("");setQuestion("");setFloating(false);}
      return;
    }
    const onDevice = attributedAnswer(ledger, rawQuestion, asOf, previousQuestion) ?? savingsAnswer(ledger, rawQuestion, asOf, topic);
    if (onDevice !== undefined || topic && usePublicSearch) void send(onDevice ?? "");
    else {
      if (model) {
        const figures = context.map(fact => fact.ref + " · " + fact.start + " to " + fact.end + "\n" + formatFact(fact, false)).join("\n");
        if (!window.confirm(["Send this question to the cloud?",rawQuestion,figures, ...history.map(turn => turn.text)].filter(Boolean).join("\n\n"))) return;
      }
      void send();
    }
  };
  const chooseStarter = (item: typeof starters[number]) => {
    attach({view:item.view});setQuestion(item.text);composer.current?.focus();
  };

  const empty = !turns.length && !loading;
  const chat = <section className={"atlas-chat assistant-workspace " + (full ? "panel atlas-content-enter" : "")} data-mode={full ? "page" : "sheet"} data-empty={empty}>
      <header className="atlas-chat-bar"><div className="atlas-chat-heading"><span className="assistant-mark"><Icon name="bot" /></span>
        <div className="atlas-chat-title-group">
          {full ? <strong>Assistant</strong> : <Dialog.Title>Assistant</Dialog.Title>}
          <div className="atlas-chat-subline">
            <span className="atlas-chat-status" data-ready={cloudStatus === "ready" && Boolean(model)}>{cloudStatus === "ready" && model ? "Cloud" : "On-device"}</span>
            <span aria-hidden="true">·</span>
            <span className="atlas-memory-badge" title="Conversation history is encrypted in this vault.">{memoryReady ? `${turns.length} ${turns.length === 1 ? "message" : "messages"}` : "Opening memory…"}</span>
          </div>
        </div>
      </div><div className="atlas-chat-actions">
        {!privacy && cloudModel && <button type="button" disabled={loading} aria-pressed={useCloud} onClick={() => {setUseCloud(!useCloud);setIncludeHistory(false);}}>{useCloud ? "Use device" : "Use cloud"}</button>}
        {!privacy && turns.length > 0 && <button type="button" className="atlas-chat-tool" aria-label="Clear chat" title="Clear chat" disabled={loading} onClick={() => setConfirmClear(true)}><Icon name="trash" /></button>}
        {!full && <button type="button" className="atlas-chat-tool" aria-label="Open full Assistant" title="Open full Assistant" onClick={() => {navigate("Assistant");setFloating(false);}}><Icon name="expand" /></button>}
        {!full && <Dialog.CloseTrigger asChild><button className="atlas-chat-tool" aria-label="Close Assistant" title="Close Assistant" type="button"><Icon name="close" /></button></Dialog.CloseTrigger>}
      </div></header>
      {privacy ? <p className="atlas-chat-private">Show amounts to open your conversation and send questions.</p> : <>
      <div ref={conversation} className="atlas-chat-history" role="log" aria-label="Conversation">
        {empty && <div className="atlas-chat-intro">
          <div className="atlas-assistant-orbit" aria-hidden="true"><Icon name="bot" /></div>
          <h2>{full ? "What’s your next money move?" : "Ask about your money"}</h2>
          <p>{full ? "Draft a transaction, set a reminder, or ask about your finances." : "Choose a prompt or ask for a transaction or reminder."}</p>
        </div>}
        {empty && !attachment && <div className="atlas-chat-starters" aria-label="Suggested questions">{starters.slice(0, full ? starters.length : 4).map((item, idx) => <motion.button
          type="button" key={item.label} aria-label={item.label} title={item.text} onClick={() => chooseStarter(item)}
          initial={reduced ? false : {opacity: 0, y: 8}}
          animate={{opacity: 1, y: 0}}
          transition={reduced ? {duration: 0} : {duration: 0.28, delay: idx * 0.045, ease: [0.22, 1, 0.36, 1]}}>
          <span className="atlas-starter-icon" data-tone={viewTones[item.view]}><Icon name={item.icon} /></span><span className="atlas-starter-copy"><strong>{item.label}</strong><small>{item.text}</small></span><Icon name="right" />
        </motion.button>)}</div>}
        {!memoryVisible && <p role="status" className="atlas-chat-loading-note">Opening encrypted conversation…</p>}
        {(memoryVisible ? turns : []).map((turn,i) => turn.role === "user"
          ? <motion.article className="atlas-message" data-role="user" key={i}
              initial={reduced ? false : {opacity: 0, y: 10, scale: 0.99}}
              animate={{opacity: 1, y: 0, scale: 1}}
              transition={reduced ? {duration: 0} : {duration: 0.24, ease: [0.22, 1, 0.36, 1]}}>
              <small className="sr-only">You</small><div className="atlas-message-bubble"><p>{turn.text}</p></div>
            </motion.article>
          : <motion.article className="atlas-message" data-role="assistant" key={i}
              initial={reduced ? false : {opacity: 0, y: 10, scale: 0.995}}
              animate={{opacity: 1, y: 0, scale: 1}}
              transition={reduced ? {duration: 0} : {duration: 0.28, ease: [0.22, 1, 0.36, 1]}}>
              <div className="atlas-assistant-avatar" aria-hidden="true"><Icon name="bot" /></div>
              <div className="atlas-message-content">
                <div className="atlas-message-head"><small>Assistant</small><button type="button" className="atlas-copy-btn" aria-label={copiedIndex === i ? "Copied response" : "Copy response"} title="Copy response" onClick={() => copyReply(turn.text, i)}><Icon name={copiedIndex === i ? "check" : "copy"} /></button></div>
                <FormattedAnswer text={turn.text} />
                {Boolean(turn.sources?.length) && <div className="atlas-message-sources">{turn.sources!.map(source => <button type="button" data-tone={viewTones[source.view]} key={source.ref} onClick={() => {navigate(source.view,source.id);setFloating(false);}}><Icon name={viewIcons[source.view]} /><span>{source.label}</span><Icon name="right" /></button>)}</div>}
                {turn.web && <div className="atlas-chat-web"><strong><Icon name="globe" /><span>Public research</span></strong><p>{turn.web.answer}</p>
                  <ul>{turn.web.sources.map((source, index) => /^https:\/\//.test(source.url) && <li key={source.url + index}>
                    <a href={source.url} target="_blank" rel="noopener noreferrer"><span>{source.title}</span><Icon name="external" /></a>
                  </li>)}</ul></div>}
              </div>
            </motion.article>)}
        {loading && <><article className="atlas-message" data-role="user"><small className="sr-only">You</small><div className="atlas-message-bubble"><p>{rawQuestion}</p></div></article>
          <article className="atlas-message" data-role="assistant"><div className="atlas-assistant-avatar" aria-hidden="true"><Icon name="bot" /></div><div className="atlas-message-content"><div className="atlas-message-head"><small>Assistant</small></div><p className="atlas-thinking"><span className="atlas-pulse" aria-hidden="true"><i /><i /><i /></span>Thinking through your figures…</p></div></article></>}
      </div>
      <form className="assistant-composer" onSubmit={event => {event.preventDefault();requestSend();}}>
        {attachments.length > 0 && <div className="atlas-chat-chips">{attachments.map(item => <button type="button" key={item.link.ref}
          data-tone={viewTones[item.link.view]}
          disabled={loading} aria-label={"Remove reference to " + item.link.label}
          title={item.fact.start + " to " + item.fact.end}
          onClick={() => {if (item.link.view === "Documents") setLinkedDocument(null);
            else setSources(values => values.filter(x => x.view !== item.link.view));}}><Icon name={viewIcons[item.link.view]} /><span>{item.link.label}</span><Icon name="close" /></button>)}</div>}
        <label className="atlas-composer-field"><span className="sr-only">Your question</span><Textarea unstyled name="assistantQuestion" autoComplete="off" ref={composer} rows={1} maxLength={1600} value={question} disabled={loading}
          onChange={event => setQuestion(event.target.value)} onKeyDown={event => {if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();requestSend();
        }}} placeholder="Ask about your finances…" /></label>
        <div className="atlas-chat-composer-tools">
          <div className="atlas-chat-attachments"><label className="atlas-context-picker"><span className="sr-only">Reference another tab</span>
            <span className="atlas-context-pill" aria-hidden="true"><Icon name="layers" /><span>Add context</span><Icon name="down" className="atlas-context-caret" /></span>
            <select name="assistantReference" value="" disabled={loading} onChange={event => {if(event.target.value) attach({view:event.target.value as View});}}>
              <option value="">Add context</option>{sourceViews.map(item => <option value={item} key={item}>{label(item)}</option>)}
            </select></label>
            {full && <button type="button" aria-expanded={attachment} disabled={loading} onClick={() => setAttachment(!attachment)}><Icon name="file" /><span>Document</span></button>}
            {model && turns.length > 0 && <label className="atlas-chat-include-history atlas-toggle-pill" data-checked={includeHistory}><input type="checkbox" name="includeHistory" disabled={loading} checked={includeHistory}
              onChange={event => setIncludeHistory(event.target.checked)} /><Icon name="clock" /><span>Recent chat</span></label>}
          </div>
          <Button unstyled type="submit" className="primary assistant-send" aria-label="Send question" title="Send question" aria-describedby={model ? "assistant-cloud-note" : undefined} disabled={!canSend}><Icon name="send" /></Button>
        </div>
        {topic && <label className="atlas-chat-include-history atlas-toggle-pill" data-checked={usePublicSearch}><input type="checkbox" checked={usePublicSearch} disabled={loading}
          onChange={event => setUsePublicSearch(event.target.checked)} /><Icon name="globe" />
          <span>Search public sources · {publicTopicLabels[topic]} {catalog?.publicSearch ? "" : "· unavailable offline"}</span></label>}
        {model && <small className="muted" id="assistant-cloud-note">Cloud replies use your question, attached figures and selected recent chat.</small>}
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
    </section>;
  return <>
    {full ? chat : <>
      {launcher && view !== "Data & settings" && createPortal(<Button unstyled ref={fab} className="icon-button atlas-assistant-launch" type="button"
        aria-label="Open Assistant" title="Open Assistant" aria-haspopup="dialog" aria-expanded={floating} onClick={openFloating}>
        <Icon name="bot" />
      </Button>, launcher)}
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
        const nextThread = crypto.randomUUID();
        controller.current?.abort();
        const update = await prepareDeviceUpdate(scope,vaultKey,"assistant-history",memoryVersion.current,{version:1,threadId:nextThread,turns:[]} satisfies ChatConversationMemory);
        memoryVersion.current = await commitDeviceUpdate(update);
        setThreadId(nextThread);setTurns([]);setIncludeHistory(false);
        return true;
      }}><p>This removes the local conversation history from this device.</p></Editor>}
  </>;
}
