import {useEffect, useEffectEvent, useRef, useState, type ReactNode} from "react";
import {motion, useReducedMotion} from "motion/react";
import {Button, Dialog, Portal, Textarea} from "@chakra-ui/react";
import {assistantFact, localAnswer, usd, type Fact, type Model, type Turn, type Usage, type WebSource} from "../lib/assistant";
import {attributedAnswer, publicTopic, publicTopicLabels, savingsAnswer} from "../lib/finance-answers";
import {checkedJson, cloudConfigured, cloudFetch, json, watchCloudConnection} from "../lib/cloud";
import {field, row} from "../lib/ledger";
import {viewIcons, viewIds, views, type View} from "../lib/navigation";
import {deviceRecord} from "../lib/vault";
import {documentHints, type ExtractedDocument} from "../lib/documents";
import {minor} from "../lib/ledger";
import type {Staged} from "../lib/files";
import {Editor, type FeatureProps} from "./feature-ui";
import {Icon, type IconName} from "./icons";
import {runAgent} from "../lib/ag-ui";
import {conversationMemory, type ChatConversationMemory} from "../lib/conversation-memory";

type Catalog = {enabled?: boolean; models: Model[]; maxOutput?: number; research: boolean; publicSearch?: boolean};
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

export function AssistantSettings({cloudControls}: FeatureProps & {cloudControls: ReactNode}) {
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
  return <div className="stack atlas-ai-settings">{cloudControls}<section className="panel stack"><h2>Assistant connection</h2>
    <p className="muted">{cloudConfigured ? "The server selects a model automatically. Cloud replies require your approval." :
      "On-device figures are available in Assistant. Cloud models require a configured Finance Atlas deployment."}</p>
    {catalog?.enabled === false && <p role="status">Cloud AI is disabled on this deployment. On-device figures are available.</p>}
    {cloudConfigured && <button onClick={() => void refresh()}>Refresh AI usage</button>}
    {message && <p role="status">{message}</p>}
  </section><section className="panel stack"><h2>AI usage</h2>
    {usage ? <><p>{usage.month} · {usd(usage.used)} used or reserved of {usd(usage.limit)}</p>
      {usage.runs.length ? <div className="table-scroll"><table><thead><tr>{["Time", "Model", "Reasoning", "Run", "Tokens in / out", "Calls", "Searches", "Estimate", "Usage cost"].map(name => <th key={name}>{name}</th>)}</tr></thead>
      <tbody>{usage.runs.map(run => <tr key={run.id}><td>{run.at ? new Date(run.at).toLocaleString("en-IN") : "—"}</td><td>{run.model}</td>
        <td>{run.reasoning}</td><td>{run.kind} · {run.status}</td><td>{run.input ?? "—"} / {run.output ?? "—"}</td><td>{run.calls ?? "—"}</td>
        <td>{run.search ?? "—"}</td><td data-sensitive>{usd(run.estimate)}</td><td data-sensitive>{run.cost === null ? "Unknown" : usd(run.cost)}</td></tr>)}</tbody></table></div>
       : <p className="muted">No cloud prompts logged this month.</p>}</> : <p className="muted">Usage appears here after connecting to the cloud.</p>}
  </section></div>;
}

export function Assistant({ledger, month, asOf, view, target, vaultKey, scope, privacy, navigate, renderDocuments}: FeatureProps & {
  view: View; target: string; vaultKey: CryptoKey; scope: string; privacy: boolean; navigate: (view: View, id?: string) => void;
  renderDocuments: (onReference: (document: AttachedDocument) => void) => ReactNode;
}) {
  const full = view === "Assistant";
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [floating, setFloating] = useState(false);
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [includeHistory, setIncludeHistory] = useState(true);
  const [threadId, setThreadId] = useState("");
  const [memoryReady, setMemoryReady] = useState(false);
  const [memoryScope, setMemoryScope] = useState("");
  const [usePublicSearch, setUsePublicSearch] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);
  const [sources, setSources] = useState<Source[]>([]);
  const [attachment, setAttachment] = useState(false);
  const [linkedDocument, setLinkedDocument] = useState<{label: string; id: string; fact: Fact} | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [approval, setApproval] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const controller = useRef<AbortController | null>(null);
  const fab = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLDivElement>(null);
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
      setSources([{view:detail.view,id:detail.id}]);setQuestion(detail.prompt);setApproval("");
      if (!full) setFloating(true);
      requestAnimationFrame(() => composer.current?.focus());
    };
    window.addEventListener("atlas-ask-page",ask);
    return () => window.removeEventListener("atlas-ask-page",ask);
  },[privacy,loading,full]);
  useEffect(() => {if (privacy) controller.current?.abort();}, [privacy]);
  useEffect(() => {
    alive.current = true;
    setTurns([]);setSources([]);setLinkedDocument(null);setQuestion("");setApproval("");
    setIncludeHistory(true);
    let generation = 0;
    const read = () => {
      const request = ++generation;
      setMemoryReady(false);
      void deviceRecord<Turn[] | ChatConversationMemory>(scope, "assistant-history", vaultKey).then(history => {
        if (alive.current && request === generation) {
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
      } else {setCatalog(null);setCloudStatus("disconnected");}
    });
    return () => {unsubscribe();read.abort();};
  }, [displayed]);
  useEffect(() => {
    const log = conversation.current;
    if (displayed && log) log.scrollTop = log.scrollHeight;
  }, [displayed, turns, loading]);

  const modelId = defaultModel(catalog);
  const model = catalog?.models.find(item => item.id === modelId && item.enabled);
  const reasoning = model?.fallback;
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
  const bytes = new TextEncoder().encode(JSON.stringify([rawQuestion,context,history])).length;
  const estimate = Math.max(0, ...(catalog?.models ?? []).filter(item => item.enabled && ["gemini-3.1-flash-lite", "gemini-4-hydrogen"].includes(item.id)).map(item =>
    Math.ceil((bytes + 1200) * 3 * (item.input ?? 0) + (catalog?.maxOutput ?? 768) * 3 * (item.output ?? 0))));
  const preview = JSON.stringify({question:rawQuestion, context, history}, null, 2);
  const possibleIdentifiers = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b\d{9,}\b/i.test([rawQuestion, ...history.map(turn => turn.text)].join(" "));
  const memoryVisible = memoryReady && memoryScope === scope;
  const canSend = Boolean(rawQuestion && !privacy && !loading && memoryVisible);
  const reviewing = Boolean(model && canSend && approval === preview);

  useEffect(() => {if (reviewing) review.current?.focus();}, [reviewing]);

  async function send(onDevice?: string) {
    if (!canSend || (onDevice === undefined && model && !reviewing) || !alive.current || controller.current) return;
    const signal = new AbortController();
    controller.current = signal;
    setLoading(true);setMessage("");setApproval("");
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
      await deviceRecord(scope,"assistant-history",vaultKey,{version:1,threadId,turns:next} satisfies ChatConversationMemory);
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
    setApproval("");
  };
  function openFloating() {
    if (!floating) {
      if (assistantFact(ledger, view, viewIds[view], month, asOf, target)) attach({view,id:target});
      setFloating(true);
    } else setFloating(false);
  }

  const requestSend = () => {
    if (!canSend) return;
    const onDevice = attributedAnswer(ledger, rawQuestion, asOf, previousQuestion) ?? savingsAnswer(ledger, rawQuestion, asOf, topic);
    if (onDevice !== undefined || topic && usePublicSearch) void send(onDevice ?? "");
    else if (model) setApproval(preview);
    else void send();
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
            <span className="atlas-chat-status" data-ready={cloudStatus === "ready" && Boolean(model)}>{cloudStatus === "ready" && model ? "Assistant ready" : "On-device"}</span>
            <span aria-hidden="true">·</span>
            <span className="atlas-memory-badge" title="Conversation is encrypted in this vault. Recent chat is included in the cloud review when selected.">{memoryReady ? `${turns.length} ${turns.length === 1 ? "message" : "messages"}` : "Opening memory…"}</span>
          </div>
        </div>
      </div><div className="atlas-chat-actions">
        {!privacy && turns.length > 0 && <button type="button" className="atlas-chat-tool" aria-label="Clear chat" title="Clear chat" disabled={loading} onClick={() => setConfirmClear(true)}><Icon name="trash" /></button>}
        {!full && <button type="button" className="atlas-chat-tool" aria-label="Open full Assistant" title="Open full Assistant" onClick={() => {navigate("Assistant");setFloating(false);}}><Icon name="expand" /></button>}
        {!full && <Dialog.CloseTrigger asChild><button className="atlas-chat-tool" aria-label="Close Assistant" title="Close Assistant" type="button"><Icon name="close" /></button></Dialog.CloseTrigger>}
      </div></header>
      {privacy ? <p className="atlas-chat-private">Show amounts to open your conversation and send questions.</p> : <>
      <div ref={conversation} className="atlas-chat-history" role="log" aria-label="Conversation">
        {empty && <div className="atlas-chat-intro">
          <div className="atlas-assistant-orbit" aria-hidden="true"><Icon name="bot" /></div>
          <h2>{full ? "What’s your next money move?" : "Ask about your money"}</h2>
          <p>{full ? "Check your spending, plan a goal, or look up a payment." : "Choose a prompt below or ask your own question."}</p>
        </div>}
        {empty && !attachment && <div className="atlas-chat-starters" aria-label="Suggested questions">{starters.slice(0, full ? starters.length : 4).map((item, idx) => <motion.button
          type="button" key={item.label} aria-label={item.label} title={item.text} onClick={() => chooseStarter(item)}
          initial={reduced ? false : {opacity: 0, y: 8}}
          animate={{opacity: 1, y: 0}}
          transition={reduced ? {duration: 0} : {duration: 0.28, delay: idx * 0.045, ease: [0.22, 1, 0.36, 1]}}>
          <span className="atlas-starter-icon"><Icon name={item.icon} /></span><span className="atlas-starter-copy"><strong>{item.label}</strong><small>{item.text}</small></span><Icon name="right" />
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
                {Boolean(turn.sources?.length) && <div className="atlas-message-sources">{turn.sources!.map(source => <button type="button" key={source.ref} onClick={() => {navigate(source.view,source.id);setFloating(false);}}><Icon name={viewIcons[source.view]} /><span>{source.label}</span><Icon name="right" /></button>)}</div>}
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
          disabled={loading} aria-label={"Remove reference to " + item.link.label}
          title={item.fact.start + " to " + item.fact.end}
          onClick={() => {if (item.link.view === "Documents") setLinkedDocument(null);
            else setSources(values => values.filter(x => x.view !== item.link.view));setApproval("");}}><Icon name={viewIcons[item.link.view]} /><span>{item.link.label}</span><Icon name="close" /></button>)}</div>}
        <label className="atlas-composer-field"><span className="sr-only">Your question</span><Textarea unstyled name="assistantQuestion" autoComplete="off" ref={composer} rows={1} maxLength={1600} value={question} disabled={loading} onChange={event => {
          setQuestion(event.target.value);setApproval("");
        }} onKeyDown={event => {if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();requestSend();
        }}} placeholder="Ask about your finances…" /></label>
        <div className="atlas-chat-composer-tools">
          <div className="atlas-chat-attachments"><label className="atlas-context-picker"><span className="sr-only">Reference another tab</span>
            <span className="atlas-context-pill" aria-hidden="true"><Icon name="layers" /><span>Add context</span><Icon name="down" className="atlas-context-caret" /></span>
            <select name="assistantReference" value="" disabled={loading} onChange={event => {if(event.target.value) attach({view:event.target.value as View});}}>
              <option value="">Add context</option>{sourceViews.map(item => <option value={item} key={item}>{label(item)}</option>)}
            </select></label>
            {full && <button type="button" aria-expanded={attachment} disabled={loading} onClick={() => setAttachment(!attachment)}><Icon name="file" /><span>Document</span></button>}
            {model && turns.length > 0 && <label className="atlas-chat-include-history atlas-toggle-pill" data-checked={includeHistory}><input type="checkbox" name="includeHistory" disabled={loading} checked={includeHistory} onChange={event => {
              setIncludeHistory(event.target.checked);setApproval("");
            }} /><Icon name="clock" /><span>Recent chat</span></label>}
          </div>
          <Button unstyled type="submit" className="primary assistant-send" aria-label="Send question" title="Send question" disabled={!canSend}><Icon name="send" /></Button>
        </div>
        {topic && <label className="atlas-chat-include-history atlas-toggle-pill" data-checked={usePublicSearch}><input type="checkbox" checked={usePublicSearch} disabled={loading}
          onChange={event => {setUsePublicSearch(event.target.checked);setApproval("");}} /><Icon name="globe" />
          <span>Search public sources · {publicTopicLabels[topic]} {catalog?.publicSearch ? "" : "· unavailable offline"}</span></label>}
        {reviewing && model && <div className="atlas-chat-review" ref={review} tabIndex={-1}>
          <strong><Icon name="shield" /><span>Review this cloud message</span></strong>
          <p>{model.label} · {model.processing || model.location} · estimated up to {usd(estimate)}</p>
          <p>Your question, the figures below and any selected recent chat will be sent to the cloud provider. Remove personal details you do not want to share.</p>
          {possibleIdentifiers && <p role="alert">This message may contain an email address or a long number. Check it before sending.</p>}
          <details open><summary>Question and selected figures</summary><pre className="atlas-context">{preview}</pre></details>
          <div className="button-row"><button type="button" onClick={() => {setApproval("");composer.current?.focus();}}><Icon name="left" /><span>Back</span></button>
            <button type="button" className="primary" onClick={() => void send()}><Icon name="sparkle" /><span>Send for analysis</span></button></div>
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
        setAttachment(false);setApproval("");setMessage("Extracted figures attached for review.");
      })}
      {message && <p className="atlas-chat-status" role="status">{message}</p>}
      </>}
    </section>;
  return <>
    {full ? chat : <>
      {view !== "Data & settings" && <Button unstyled ref={fab} className="atlas-assistant-fab assistant-floating" type="button"
        aria-label="Open Assistant" title="Open Assistant" aria-haspopup="dialog" aria-expanded={floating} onClick={openFloating}>
        <Icon name="bot" /><span>Assistant</span>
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
        const nextThread = crypto.randomUUID();
        await deviceRecord(scope,"assistant-history",vaultKey,{version:1,threadId:nextThread,turns:[]} satisfies ChatConversationMemory);
        setThreadId(nextThread);setTurns([]);setIncludeHistory(true);setApproval("");
        return true;
      }}><p>This removes the local conversation history from this device.</p></Editor>}
  </>;
}
