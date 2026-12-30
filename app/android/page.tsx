import metadata from "../../package.json";
import {existsSync} from "node:fs";
import {join} from "node:path";

import {Icon} from "../icons";

const {version} = metadata;

export default function AndroidDownloads() {
  return <main className="atlas-standalone">
    <div className="atlas-login-grid" aria-hidden="true" />
    <div className="atlas-standalone-stack">
      <header className="atlas-standalone-head">
        <p className="atlas-welcome-brand"><span><Icon name="compass" /></span>Finance Atlas</p>
        <div>
          <h1>Android downloads</h1>
          <p className="muted">Encrypted, on-device finance tracking. Android builds work offline and do not sync with Google.</p>
        </div>
      </header>
      <div className="atlas-standalone-cards">
        <section className="atlas-standalone-card atlas-standalone-card-compact">
          <div className="atlas-standalone-card-head">
            <span className="atlas-settings-icon" data-tone="emerald"><Icon name="download" /></span>
            <div><h2>Finance Atlas for Android</h2><small className="muted">Standard edition · v{version}</small></div>
          </div>
          <p className="muted">Unlock your local vault. Share a bank alert directly to Finance Atlas, then review it under <strong>New → Messages</strong>.</p>
          {existsSync(join(process.cwd(), "public/android", `finance-atlas-android-${version}.apk`)) ?
            <a className="atlas-download-cta" href={`/android/finance-atlas-android-${version}.apk`} download>
            <Icon name="download" /><span>Download Android APK</span>
          </a> : <p className="muted">Download unavailable in this build.</p>}
        </section>
        <section className="atlas-standalone-card atlas-standalone-card-compact">
          <div className="atlas-standalone-card-head">
            <span className="atlas-settings-icon" data-tone="indigo"><Icon name="bell" /></span>
            <div><h2>Inbox edition</h2><small className="muted">Optional SMS scanner · v{version}</small></div>
          </div>
          <p className="muted">Adds optional on-device scanning of recent alerts from supported Indian bank senders when Android grants inbox access.</p>
          {existsSync(join(process.cwd(), "public/android", `finance-atlas-android-inbox-${version}.apk`)) ?
            <a className="atlas-download-cta is-secondary" href={`/android/finance-atlas-android-inbox-${version}.apk`} download>
            <Icon name="download" /><span>Download Inbox APK</span>
          </a> : <p className="muted">Download unavailable in this build.</p>}
        </section>
      </div>
      <div className="atlas-standalone-foot-bar">
        <p className="muted">Requires Android 8.0 or later. Save an encrypted backup before switching devices.</p>
        <a className="atlas-inline-link" href="/"><Icon name="left" /><span>Open Finance Atlas on the web</span></a>
      </div>
    </div>
  </main>;
}
