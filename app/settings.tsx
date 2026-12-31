import {type ReactNode} from "react";
import {Icon, type IconName} from "./icons";
import {AtlasEditionsLogo, EditionsOrbCanvas} from "./editions-scene";

const groups = {
  preferences: {label:"Preferences", icon:"sliders"},
  security: {label:"Security & data", icon:"shield"},
  reminders: {label:"Reminders", icon:"bell"},
  integrations: {label:"Integrations", icon:"globe"},
  assistant: {label:"Assistant & privacy", icon:"sparkle"}
} satisfies Record<string, {label:string; icon:IconName}>;

export type SettingsGroup = keyof typeof groups;
export function settingsGroup(value: string, demo: boolean): SettingsGroup {
  if (value === "AI & providers") value = "assistant";
  if (!Object.hasOwn(groups, value) || (demo && (value === "security" || value === "integrations" || value === "assistant"))) return "preferences";
  return value as SettingsGroup;
}

export function SettingsLayout({selected, onSelect, demo, summaries, reduced = false, children}: {
  selected: SettingsGroup; onSelect: (group: SettingsGroup) => void; demo: boolean;
  summaries: Record<SettingsGroup,string>; reduced?: boolean; children: ReactNode;
}) {
  return <div className="atlas-settings">
    <nav className="settings-index" aria-label="Settings sections">
      {(Object.keys(groups) as SettingsGroup[]).filter(key => settingsGroup(key, demo) === key).map(key =>
        <button type="button" key={key} data-section={key} aria-label={groups[key].label} aria-current={key === selected ? "page" : undefined}
          onClick={() => onSelect(key)}>
          <Icon name={groups[key].icon} />
          <span>{groups[key].label}<small>{summaries[key]}</small></span>
          <Icon name="right" />
        </button>)}
    </nav>
    <div className="atlas-preference-body">
      <div className="atlas-editions-banner atlas-editions-settings-banner">
        <div className="atlas-editions-banner-copy">
          <div className="atlas-editions-kicker"><AtlasEditionsLogo size="sm" /><span>Workspace Editions · {groups[selected].label}</span></div>
          <strong>{summaries[selected]}</strong>
        </div>
        <EditionsOrbCanvas variant="settings" reduced={reduced} />
      </div>
      {children}
    </div>
  </div>;
}
