import {useEffect, useId, useRef, useState, type CSSProperties, type ReactNode} from "react";
import {Icon, type IconName} from "./icons";
import {AtlasEditionsLogo} from "./editions-scene";
import {parseQuickAdd} from "../lib/quick-add";
import type {TransactionDraft} from "../lib/assistant-actions";
import {navGroups, orderedViews, sidebarPlacement, subtabsForView, viewIcons, viewTones, type View} from "../lib/navigation";
import {field, row, rows, today, type Ledger} from "../lib/ledger";
import {Editor} from "./feature-ui";
import {useReducedMotion} from "motion/react";
import {AnimatedBackground} from "./animated-background";

const viewLabel = (view: View) => view === "Overview" ? "Dashboard" : view === "Data & settings" ? "Settings" : view;

const dockDestinations = [
  {view: "Transactions", label: "Activity"},
  {view: "Payment calendar", label: "Calendar"},
  {view: "Accounts", label: "Accounts"},
  {view: "Monthly budget", label: "Budget"}
] satisfies {view: View; label: string}[];

export function MobileDock({available, view, drawer, privacy, busy, action, browse, navigate}: {
  available: View[]; view: View; drawer: boolean; privacy: boolean; busy: boolean;
  action: () => void; browse: (trigger: HTMLButtonElement) => void; navigate: (view: View) => void;
}) {
  const [first, second] = dockDestinations.filter(item => available.includes(item.view));
  function destination(item: {view: View; label: string}) {
    const current = item.view === view;
    const active = current || navGroups.some(group => group.views.includes(item.view) && group.views.includes(view));
    return <button type="button" data-active={active} aria-current={current ? "page" : undefined} onClick={() => navigate(item.view)}>
      <span className="atlas-dock-icon" data-tone={viewTones[item.view]}><Icon name={item.view === "Overview" ? "house" : viewIcons[item.view]} /></span><span>{item.label}</span>
    </button>;
  }
  return <nav className="atlas-mobile-dock" aria-label="Quick workspace navigation" inert={drawer}
    style={{"--dock-slots": 3 + Number(Boolean(first)) + Number(Boolean(second))} as CSSProperties}>
    {destination({view: "Overview", label: "Home"})}
    {first && destination(first)}
    <button type="button" className="atlas-dock-action" disabled={busy && !privacy} aria-haspopup="dialog"
      aria-label={privacy ? "Find a page" : "Quick add"} onClick={action}>
      <span className="atlas-dock-icon"><Icon name={privacy ? "search" : "plus"} /></span><span>{privacy ? "Find" : "Add"}</span>
    </button>
    {second && destination(second)}
    <button type="button" aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={drawer} aria-controls="workspace-sidebar"
      onClick={event => browse(event.currentTarget)}>
      <span className="atlas-dock-icon"><Icon name="menu" /></span><span>More</span>
    </button>
  </nav>;
}

export function SectionNav({ledger, view, navigate}: {ledger: Ledger; view: View; navigate: (view: View) => void}) {
  const indicatorId = useId();
  const active = useRef<HTMLButtonElement>(null);
  const reduced = useReducedMotion() || row(ledger.settings.appearance).reduceMotion === true;
  const subtabGroup = subtabsForView(ledger, view);
  const items = subtabGroup?.items ?? [];
  useEffect(() => {
    active.current?.scrollIntoView({behavior: "auto", inline: "center", block: "nearest"});
  }, [view]);
  return subtabGroup && items.length > 1 && <nav className="atlas-section-nav" aria-label={subtabGroup.label + " sections"}>
    {items.map(item => <button key={item} ref={item === view ? active : undefined} type="button" aria-current={item === view ? "page" : undefined} onClick={() => navigate(item)}>
      {item === view && <AnimatedBackground id={indicatorId} reduced={Boolean(reduced)} />}
      <span className="atlas-section-tab-icon" data-tone={viewTones[item]}><Icon name={viewIcons[item]} /></span>
      <span>{viewLabel(item)}</span>
    </button>)}
  </nav>;
}

export function CommandMenu({ledger, privacy, query, close, navigate, search, add, brief, onDraft, onOpenQuickAdd, asOf = today()}: {
  ledger: Ledger; privacy: boolean; query: string; close: () => void; navigate: (view: View, id?: string) => void;
  search: (query: string) => void; add: () => void; brief: () => void; onDraft?: (draft: TransactionDraft) => void; onOpenQuickAdd?: () => void; asOf?: string;
}) {
  const [input, setInput] = useState(query);
  const list = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const term = input.trim().toLocaleLowerCase();
  const parsedQuick = !privacy && term.length >= 3 ? parseQuickAdd(input, ledger, asOf) : null;
  const actions: {label: string; meta?: string; icon: IconName; keys: string; run: () => void}[] = [
    ...(privacy ? [] : [
      ...(parsedQuick ? [{
        label: `Quick add ₹${parsedQuick.draft.amount?.toLocaleString("en-IN") ?? ""} · ${parsedQuick.preview}`,
        meta: parsedQuick.warnings.length ? parsedQuick.warnings[0] : "Instant draft review",
        icon: "sparkle" as const,
        keys: term,
        run: () => onDraft ? onDraft(parsedQuick.draft) : add()
      }] : []),
      ...(onOpenQuickAdd ? [{label: "Quick add / scan receipt (30s capture)", icon: "camera" as const, keys: "quick add natural language receipt photo ocr", run: onOpenQuickAdd}] : []),
      {label: ledger.accounts.length ? "New transaction" : "Set up an account", icon: "plus" as const, keys: "add expense income record", run: add},
      {label: "Import a statement", icon: "file" as const, keys: "upload pdf csv bank credit card", run: () => navigate("Reconciliation")},
      {label: "Open Unified Inbox & Atlas Brief", icon: "bell" as const, keys: "reminders suggestions alerts inbox brief", run: brief}
    ])
  ];
  const entityMatches: {label: string; meta?: string; icon: IconName; keys: string; run: () => void}[] = !privacy && term ? [
    ...ledger.accounts.map(acc => ({
      label: acc.name,
      meta: acc.type === "credit" ? "Credit card" : acc.type === "cash" ? "Cash wallet" : "Bank account",
      icon: (acc.type === "credit" ? "card" : acc.type === "cash" ? "wallet" : "bank") as IconName,
      keys: `${acc.name} ${field(acc, "institution")} ${field(acc, "messageEnding")}`,
      run: () => navigate("Accounts", acc.id)
    })),
    ...rows(ledger.settings.servicePlans).map(plan => ({
      label: field(plan, "name"),
      meta: "Recurring plan · Bills & policies",
      icon: "schedule" as IconName,
      keys: `${field(plan, "name")} ${field(plan, "provider")} ${field(plan, "category")}`,
      run: () => navigate("Bills & policies")
    })),
    ...rows(ledger.goals).filter(g => g.active !== false).map(goal => ({
      label: field(goal, "name"),
      meta: "Savings goal",
      icon: "target" as IconName,
      keys: `${field(goal, "name")} goal sinking`,
      run: () => navigate("Goals")
    })),
    ...rows(row(ledger.settings.financialRecords).holdings).map(h => ({
      label: field(h, "name"),
      meta: `${field(h, "kind") || "Holding"} · Investments`,
      icon: "activity" as IconName,
      keys: `${field(h, "name")} ${field(h, "symbol")}`,
      run: () => navigate("Investments")
    }))
  ].filter(item => (item.label + " " + item.keys).toLocaleLowerCase().includes(term)).slice(0, 6) : [];
  const destinations: {label: string; meta?: string; icon: IconName; keys: string; run: () => void}[] = orderedViews(ledger).map(view => ({label: viewLabel(view), icon: viewIcons[view],
    keys: navGroups.find(group => group.views.includes(view))?.label ?? "", run: () => navigate(view)}));
  const matches: {label: string; meta?: string; icon: IconName; keys: string; run: () => void}[] = [
    ...actions.filter(action => !term || action === actions[0] && parsedQuick || (action.label + " " + action.keys).toLocaleLowerCase().includes(term)),
    ...entityMatches,
    ...destinations.filter(action => !term || (action.label + " " + action.keys).toLocaleLowerCase().includes(term))
  ].slice(0, 12);
  const commands: {label: string; meta?: string; icon: IconName; keys: string; run: () => void}[] = term && !privacy ? [...matches, {label: 'Search transactions for “' + input.trim() + '”', icon: "search" as const,
    keys: "", run: () => search(input.trim())}] : matches;
  function execute(run: () => void) {close();run();}
  return <Editor title="Search & Quick Add" close={close} busy={false} className="atlas-command-dialog" initialFocus='input[type="search"]'>
    <div className="atlas-command" onKeyDown={event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const buttons = [...(list.current?.querySelectorAll("button") ?? [])];
      const index = buttons.findIndex(button => button === event.target);
      if (!buttons.length) return;
      event.preventDefault();
      if (event.key === "ArrowUp" && index === 0) fieldRef.current?.focus();
      else buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))].focus();
    }}>
      <label className="atlas-command-field"><span className="sr-only">Search pages, accounts, or type an expense to quick-add</span><Icon name="search" />
        <input ref={fieldRef} type="search" value={input} maxLength={160} onChange={event => setInput(event.target.value)}
          placeholder={privacy ? "Find a page…" : "Try “500 swiggy lunch hdfc”, or search accounts, bills & pages…"}
          onKeyDown={event => {if (event.key === "Enter" && commands[0]) {event.preventDefault();execute(commands[0].run);}}} />
      </label>
      <div className="atlas-command-options" ref={list}>{commands.map(action => <button key={action.label + (action.meta ?? "")} type="button"
        onClick={() => execute(action.run)}><Icon name={action.icon} /><span className="atlas-command-copy"><strong>{action.label}</strong>{"meta" in action && action.meta && <small>{action.meta}</small>}</span><Icon name="right" /></button>)}</div>
      {!commands.length && <p className="muted">No matching pages.</p>}
    </div>
  </Editor>;
}

export function Sidebar({available, view, collapsed, hasSidebar, busy, drawer, privacy, ledger, navigate, toggle, lock, close, brief}: {
  available: View[]; view: View; collapsed: boolean; hasSidebar: boolean; busy: boolean; drawer: boolean; privacy: boolean;
  ledger: Ledger;
  navigate: (view: View) => void; toggle: () => void; lock: () => void; close: () => void; brief: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState<Record<string, {open: boolean; view: View}>>({});
  useEffect(() => {if (drawer) dismiss.current?.focus();}, [drawer]);
  const {primary: core, folders} = sidebarPlacement(ledger, available);
  const activeIndex = core.indexOf(view);
  const button = (item: View) => {
    const label = viewLabel(item);
    return <button type="button" key={item} title={label} aria-label={label} aria-current={item === view ? "page" : undefined}
      onClick={() => navigate(item)}><span className="atlas-nav-icon" data-tone={viewTones[item]}><Icon name={viewIcons[item]} /></span><span className="nav-label">{label}</span></button>;
  };
  return <>
    {drawer && <div className="atlas-drawer-backdrop" aria-hidden="true" onClick={close} />}
    <aside ref={panel} id="workspace-sidebar" data-drawer={drawer} data-layout={hasSidebar ? "rail" : "bar"} role={drawer ? "dialog" : undefined}
      aria-label={drawer ? "Workspace navigation" : undefined} aria-modal={drawer ? true : undefined}
      onKeyDown={event => {
        if (!drawer) return;
        if (event.key === "Escape") {event.preventDefault();close();return;}
        if (event.key !== "Tab") return;
        const controls = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])
          .filter(control => control.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (first && last && (event.shiftKey ? event.target === first : event.target === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}>
      <div className="sidebar-heading"><div className="brand"><AtlasEditionsLogo size="sm" /><span className="brand-label">Finance Atlas</span></div>
        {drawer && <button ref={dismiss} type="button" className="drawer-close" aria-label="Close navigation" onClick={close}><Icon name="close" /></button>}
        {hasSidebar && <button className="sidebar-toggle" disabled={busy} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} aria-controls="workspace-navigation"
          onClick={toggle}><Icon name={collapsed ? "right" : "left"} /></button>}</div>
      <nav id="workspace-navigation" aria-label="Workspace">
        <span className="atlas-nav-caption">Workspace</span>
        <div className="atlas-nav-group">
          <span aria-hidden="true" className="atlas-nav-selection" data-active={activeIndex >= 0}
            style={{"--active-index": Math.max(activeIndex, 0)} as CSSProperties} />
          {core.map(button)}
        </div>
        <div className="atlas-nav-folders">
          <span className="atlas-nav-caption">More ledgers</span>
          {folders.map(group => {
          const items = group.views;
          const setting = expanded[group.id];
          const open = setting?.view === view ? setting.open : items.includes(view);
          const id = "atlas-nav-" + group.id;
          return items.length > 0 && <div className="atlas-nav-folder" key={group.id}>
            <button type="button" title={group.label + " tools"} aria-label={group.label + " tools"} aria-expanded={open} aria-controls={id}
              data-current={items.includes(view)} onClick={event => {
                const folder = event.currentTarget.parentElement;
                setExpanded(previous => ({...previous, [group.id]: {open: !open, view}}));
                if (drawer && !open) requestAnimationFrame(() => folder?.scrollIntoView({block: "nearest"}));
              }}><span className="atlas-nav-icon" data-tone={viewTones[group.views[0]]}><Icon name={group.icon} /></span>
              <span className="nav-label">{group.label}</span><Icon name="down" className="atlas-nav-chevron" /></button>
            <div id={id} className="atlas-nav-children" hidden={!open}>{items.map(button)}</div>
          </div>;
        })}</div>
      <div className="sidebar-bottom">
        <span className="atlas-nav-caption">System</span>
        {!privacy && <button type="button" className="atlas-rail-brief" aria-label="Open brief" aria-haspopup="dialog" title="Atlas Brief" onClick={brief}>
          <span className="atlas-nav-icon" data-tone="amber"><Icon name="sparkle" /></span><span className="nav-label">Atlas Brief</span><Icon className="atlas-nav-chevron" name="expand" />
        </button>}
        {available.includes("Assistant") && button("Assistant")}
        {button("Data & settings")}
        {process.env.NEXT_PUBLIC_ATLAS_DEMO !== "true" && <button className="lock" aria-label="Lock workspace" title="Lock workspace" disabled={busy} onClick={lock}>
          <span className="atlas-nav-icon" data-tone="rose"><Icon name="lock" /></span><span className="nav-label">Lock workspace</span></button>}
        <div className="atlas-vault-caption"><Icon name="shield" /><span className="nav-label">Encrypted · Rev {Number(ledger?.revision) || 1}</span></div>
      </div>
      </nav>
    </aside>
  </>;
}

export function PeriodPicker({children, label}: {children: ReactNode; label: string}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {setOpen(false);trigger.current?.focus();}
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return <div ref={wrapper} className="atlas-period">
    <button ref={trigger} className="atlas-period-trigger" aria-label="Choose reporting period" aria-expanded={open}
      onClick={() => setOpen(value => !value)}><Icon name="calendar" /><span>{label}</span><Icon className="atlas-period-caret" name="down" /></button>
    {open && <div className="period-popover">{children}</div>}
  </div>;
}
