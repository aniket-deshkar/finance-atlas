import {Tabs} from "@ark-ui/react/tabs";
import {motion, useReducedMotion} from "motion/react";
import {useSyncExternalStore, type ReactNode} from "react";
import type {IconTone} from "../lib/navigation";
import {Icon, type IconName} from "./icons";

export const settingGroups = {
  "Appearance & navigation": {icon:"sun", label:"Display & navigation", detail:"Color theme, layout and motion preferences", section:"Workspace", tone:"amber"},
  "AI & providers": {icon:"sparkle", label:"Assistant & cloud", detail:"Google connection, auto-sync and AI budget", section:"Workspace", tone:"teal"},
  "Reporting & budgets": {icon:"activity", label:"Reporting & budgets", detail:"Reporting cycle, cash buffer and budget rollover", section:"Ledger & automation", tone:"violet"},
  "Reminders": {icon:"bell", label:"Reminders", detail:"Due reminders and system notifications", section:"Ledger & automation", tone:"orange"},
  "Transaction tools": {icon:"transfer", label:"Transaction tools", detail:"Categories, templates and bill matching", section:"Ledger & automation", tone:"sky"},
  "Data, backup & security": {icon:"shield", label:"Security & cloud sync", detail:"Cloud DB auto-sync, passkeys, auto-lock and recovery", section:"Security & archives", tone:"emerald"},
  "Reports & exports": {icon:"file", label:"Reports & exports", detail:"Audit workbooks, printable statements and activity log", section:"Security & archives", tone:"pink"},
} satisfies Record<string, {icon:IconName; label:string; detail:string; section:string; tone:IconTone}>;

export type SettingsGroup = keyof typeof settingGroups;

const sectionOrder = ["Workspace", "Ledger & automation", "Security & archives"] as const;
const settingsViewport = "(max-width: 860px)";
const isNarrow = () => matchMedia(settingsViewport).matches;
function watchViewport(update: () => void) {
  const query = matchMedia(settingsViewport);
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}

export function SettingsLayout({selected, onSelect, hideAi = false, children}: {
  selected: SettingsGroup; onSelect: (group: SettingsGroup) => void; hideAi?: boolean; children: ReactNode;
}) {
  const effective = hideAi && selected === "AI & providers" ? "Appearance & navigation" : selected;
  const group = settingGroups[effective];
  const narrow = useSyncExternalStore(watchViewport, isNarrow, () => false);
  const reduced = Boolean(useReducedMotion());
  const keys = (Object.keys(settingGroups) as SettingsGroup[]).filter(key => !hideAi || key !== "AI & providers");
  return <Tabs.Root className="atlas-preferences" value={effective} orientation={narrow ? "horizontal" : "vertical"}
    onValueChange={({value}) => {if (Object.hasOwn(settingGroups, value) && (!hideAi || value !== "AI & providers")) onSelect(value as SettingsGroup);}}>
    <Tabs.List className="atlas-preference-list" aria-label="Settings sections">
      {sectionOrder.map(sectionName => {
        const groupKeys = keys.filter(key => settingGroups[key].section === sectionName);
        if (!groupKeys.length) return null;
        return <div className="atlas-preference-cluster" key={sectionName}>
          <span className="atlas-preference-section-title">{sectionName}</span>
          {groupKeys.map(key => {
            const entry = settingGroups[key];
            const active = key === effective;
            return <Tabs.Trigger key={key} value={key} className="atlas-preference-tab" aria-label={entry.label} title={entry.detail}>
              {active && !narrow && <motion.span layoutId={reduced ? undefined : "settings-tab-pill"} className="atlas-preference-indicator" aria-hidden="true"
                transition={reduced ? {duration: 0} : {type: "spring", stiffness: 420, damping: 34}} />}
              <span className="atlas-preference-icon" data-tone={entry.tone}><Icon name={entry.icon} /></span>
              <span className="atlas-preference-copy">
                <span className="atlas-preference-label">{entry.label}</span>
                <small>{entry.detail}</small>
              </span>
            </Tabs.Trigger>;
          })}
        </div>;
      })}
    </Tabs.List>
    <Tabs.Content value={effective} className="atlas-preference-body" key={effective}>
      <header className="atlas-preference-heading atlas-preference-banner" data-tone={group.tone}>
        <span className="atlas-stat-icon atlas-preference-emblem" data-tone={group.tone}><Icon name={group.icon} /></span>
        <div className="atlas-preference-title-copy">
          <span className="atlas-preference-kicker">{group.section}</span>
          <h2>{group.label}</h2>
          <p>{group.detail}</p>
        </div>
      </header>
      {children}
    </Tabs.Content>
  </Tabs.Root>;
}
