import {Tabs} from "@ark-ui/react/tabs";
import {useSyncExternalStore, type ReactNode} from "react";
import {Icon, type IconName} from "./icons";

export const settingGroups = {
  "Appearance & navigation": {icon:"sun", label:"Display & navigation", detail:"Color theme, background motion and shortcuts"},
  "Reporting & budgets": {icon:"activity", label:"Reporting & budgets", detail:"Reporting cycle, cash buffer and budget rollover"},
  "Reminders": {icon:"bell", label:"Reminders", detail:"Due reminders and system notifications"},
  "Transaction tools": {icon:"transfer", label:"Transaction tools", detail:"Categories, templates and statement rules"},
  "AI & providers": {icon:"sparkle", label:"Assistant & cloud", detail:"Google connection, privacy and usage"},
  "Data, backup & security": {icon:"shield", label:"Security & backups", detail:"Auto-lock, encrypted backups and recovery"},
  "Reports & exports": {icon:"file", label:"Reports & exports", detail:"Download reports, transactions and the audit log"},
} satisfies Record<string, {icon:IconName; label:string; detail:string}>;
export type SettingsGroup = keyof typeof settingGroups;
const settingsViewport = "(max-width: 760px)";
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
  const keys = (Object.keys(settingGroups) as SettingsGroup[]).filter(key => !hideAi || key !== "AI & providers");
  return <Tabs.Root className="atlas-preferences" value={effective} orientation={narrow ? "horizontal" : "vertical"}
    onValueChange={({value}) => {if (Object.hasOwn(settingGroups, value) && (!hideAi || value !== "AI & providers")) onSelect(value as SettingsGroup);}}>
    <Tabs.List className="atlas-preference-list" aria-label="Settings sections">
      {keys.map(key => {
        const entry = settingGroups[key];
        return <Tabs.Trigger key={key} value={key} className="atlas-preference-tab" aria-label={entry.label} title={entry.detail}>
          <Icon name={entry.icon} /><span className="atlas-preference-label">{entry.label}</span>
        </Tabs.Trigger>;
      })}
    </Tabs.List>
    <Tabs.Content value={selected} className="atlas-preference-body" key={selected}>
      <header className="atlas-preference-heading"><span className="atlas-stat-icon"><Icon name={group.icon} /></span><div><h2>{group.label}</h2><p>{group.detail}</p></div></header>
      {children}
    </Tabs.Content>
  </Tabs.Root>;
}
