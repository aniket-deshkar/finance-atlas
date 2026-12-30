import {useEffect, useId, useRef, useState, type CSSProperties, type ReactNode} from "react";
import {Icon, type IconName} from "./icons";
import {navGroups, orderedViews, primaryViews, viewIcons, viewTones, type View} from "../lib/navigation";
import {row, type Ledger} from "../lib/ledger";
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
  const group = navGroups.find(group => group.views.includes(view));
  const items = group ? orderedViews(ledger).filter(item => group.views.includes(item)) : [];
  useEffect(() => {
    active.current?.scrollIntoView({behavior: "auto", inline: "center", block: "nearest"});
  }, [view]);
  return group && items.length > 1 && <nav className="atlas-section-nav" aria-label={group.label + " sections"}>
    {items.map(item => <button key={item} ref={item === view ? active : undefined} type="button" aria-current={item === view ? "page" : undefined} onClick={() => navigate(item)}>
      {item === view && <AnimatedBackground id={indicatorId} reduced={Boolean(reduced)} />}
      <span className="atlas-section-tab-icon" data-tone={viewTones[item]}><Icon name={viewIcons[item]} /></span>
      <span>{viewLabel(item)}</span>
    </button>)}
  </nav>;
}

export function CommandMenu({ledger, privacy, query, close, navigate, search, add, brief}: {
  ledger: Ledger; privacy: boolean; query: string; close: () => void; navigate: (view: View) => void;
  search: (query: string) => void; add: () => void; brief: () => void;
}) {
  const [input, setInput] = useState(query);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const term = input.trim().toLocaleLowerCase();
  const actions: {label: string; icon: IconName; keys: string; run: () => void}[] = [
    ...(privacy ? [] : [
      {label: ledger.accounts.length ? "New transaction" : "Set up an account", icon: "plus" as const, keys: "add expense income record", run: add},
      {label: "Import a statement", icon: "file" as const, keys: "upload pdf csv bank credit card", run: () => navigate("Reconciliation")},
      {label: "Open Atlas Brief", icon: "sparkle" as const, keys: "reminders suggestions alerts", run: brief}
    ])
  ];
  const destinations = orderedViews(ledger).map(view => ({label: viewLabel(view), icon: viewIcons[view],
    keys: navGroups.find(group => group.views.includes(view))?.label ?? "", run: () => navigate(view)}));
  const matches = [...actions, ...destinations].filter(action => !term || (action.label + " " + action.keys).toLocaleLowerCase().includes(term)).slice(0, 10);
  const commands = term && !privacy ? [...matches, {label: 'Search transactions for “' + input.trim() + '”', icon: "search" as const,
    keys: "", run: () => search(input.trim())}] : matches;
  function execute(run: () => void) {close();run();}
  return <Editor title="Search workspace" close={close} busy={false} className="atlas-command-dialog" initialFocus='input[type="search"]'>
    <div className="atlas-command" onKeyDown={event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const buttons = [...(list.current?.querySelectorAll("button") ?? [])];
      const index = buttons.findIndex(button => button === event.target);
      if (!buttons.length) return;
      event.preventDefault();
      if (event.key === "ArrowUp" && index === 0) field.current?.focus();
      else buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))].focus();
    }}>
      <label className="atlas-command-field"><span className="sr-only">Search for a page or transaction</span><Icon name="search" />
        <input ref={field} type="search" value={input} maxLength={120} onChange={event => setInput(event.target.value)}
          placeholder={privacy ? "Find a page…" : "Find a page, action or transaction…"}
          onKeyDown={event => {if (event.key === "Enter" && commands[0]) {event.preventDefault();execute(commands[0].run);}}} />
      </label>
      <div className="atlas-command-options" ref={list}>{commands.map(action => <button key={action.label} type="button"
        onClick={() => execute(action.run)}><Icon name={action.icon} /><span>{action.label}</span><Icon name="right" /></button>)}</div>
      {!commands.length && <p className="muted">No matching pages.</p>}
    </div>
  </Editor>;
}

export function Sidebar({available, view, collapsed, hasSidebar, busy, drawer, privacy, navigate, toggle, lock, close, brief}: {
  available: View[]; view: View; collapsed: boolean; hasSidebar: boolean; busy: boolean; drawer: boolean; privacy: boolean;
  navigate: (view: View) => void; toggle: () => void; lock: () => void; close: () => void; brief: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState<Record<string, {open: boolean; view: View}>>({});
  useEffect(() => {if (drawer) dismiss.current?.focus();}, [drawer]);
  const core = primaryViews.filter(item => available.includes(item));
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
      <div className="sidebar-heading"><div className="brand"><span className="atlas-brand-icon"><Icon name="compass" /></span><span className="brand-label">Finance Atlas</span></div>
        {drawer && <button ref={dismiss} type="button" className="drawer-close" aria-label="Close navigation" onClick={close}><Icon name="close" /></button>}
        {hasSidebar && <button className="sidebar-toggle" disabled={busy} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} aria-controls="workspace-navigation"
          onClick={toggle}><Icon name={collapsed ? "right" : "left"} /></button>}</div>
      <nav id="workspace-navigation" aria-label="Workspace">
        <span className="atlas-nav-caption">YOUR WORKSPACE</span>
        <div className="atlas-nav-group">
          <span aria-hidden="true" className="atlas-nav-selection" data-active={activeIndex >= 0}
            style={{"--active-index": Math.max(activeIndex, 0)} as CSSProperties} />
          {core.map(button)}
        </div>
        <div className="atlas-nav-folders">{navGroups.map(group => {
          const items = available.filter(item => !primaryViews.includes(item) && group.views.includes(item));
          const setting = expanded[group.label];
          const open = setting?.view === view ? setting.open : items.includes(view);
          const id = "atlas-nav-" + group.label.toLowerCase().replace(" ", "-");
          return items.length > 0 && <div className="atlas-nav-folder" key={group.label}>
            <button type="button" title={group.label + " tools"} aria-label={group.label + " tools"} aria-expanded={open} aria-controls={id}
              data-current={items.includes(view)} onClick={event => {
                const folder = event.currentTarget.parentElement;
                setExpanded(previous => ({...previous, [group.label]: {open: !open, view}}));
                if (drawer && !open) requestAnimationFrame(() => folder?.scrollIntoView({block: "nearest"}));
              }}><span className="atlas-nav-icon" data-tone={viewTones[group.views[0]]}><Icon name={group.icon} /></span>
              <span className="nav-label">{group.label}</span><Icon name="down" className="atlas-nav-chevron" /></button>
            <div id={id} className="atlas-nav-children" hidden={!open}>{items.map(button)}</div>
          </div>;
        })}</div>
      </nav>
      <div className="sidebar-bottom">
        {!privacy && <button type="button" className="atlas-rail-brief" aria-label="Open brief" aria-haspopup="dialog" title="Atlas Brief" onClick={brief}>
          <span className="atlas-nav-icon" data-tone="amber"><Icon name="sparkle" /></span><span className="nav-label">Atlas Brief</span><Icon className="atlas-nav-chevron" name="expand" />
        </button>}
        {available.includes("Assistant") && button("Assistant")}
        {button("Data & settings")}
        {process.env.NEXT_PUBLIC_ATLAS_DEMO !== "true" && <button className="lock" aria-label="Lock workspace" title="Lock workspace" disabled={busy} onClick={lock}>
          <span className="atlas-nav-icon" data-tone="rose"><Icon name="lock" /></span><span className="nav-label">Lock workspace</span></button>}
      </div>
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
