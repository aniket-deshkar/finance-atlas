import {version} from "../../package.json";
import {Icon} from "../icons";

export default function AndroidDownloads() {
  return <main className="atlas-standalone">
    <div className="atlas-login-grid" aria-hidden="true" />
    <div className="atlas-standalone-stack">
      <header className="atlas-standalone-head">
        <p className="atlas-welcome-brand"><span><Icon name="compass" /></span>Finance Atlas</p>
        <div>
          <h1>Android downloads</h1>
          <p className="muted">Zero-knowledge native Android builds with automatic Cloud DB sync when signed in with Google.</p>
        </div>
      </header>
      <div className="atlas-standalone-cards">
        <section className="atlas-standalone-card atlas-standalone-card-compact">
          <div className="atlas-standalone-card-head">
            <span className="atlas-settings-icon" data-tone="emerald"><Icon name="download" /></span>
            <div><h2>Finance Atlas for Android</h2><small className="muted">Standard edition · v{version}</small></div>
          </div>
          <p className="muted">Sign in with Google or unlock on-device. Share a bank alert directly to Finance Atlas, then review it under <strong>New → Messages</strong>.</p>
          <a className="atlas-download-cta" href={`/android/finance-atlas-android-${version}.apk`} download>
            <Icon name="download" /><span>Download Android APK</span>
          </a>
        </section>
        <section className="atlas-standalone-card atlas-standalone-card-compact">
          <div className="atlas-standalone-card-head">
            <span className="atlas-settings-icon" data-tone="indigo"><Icon name="bell" /></span>
            <div><h2>Inbox edition</h2><small className="muted">Optional SMS scanner · v{version}</small></div>
          </div>
          <p className="muted">Adds optional on-device scanning of recent alerts from supported Indian bank senders when Android grants inbox access.</p>
          <a className="atlas-download-cta is-secondary" href={`/android/finance-atlas-android-inbox-${version}.apk`} download>
            <Icon name="download" /><span>Download Inbox APK</span>
          </a>
        </section>
      </div>
      <div className="atlas-standalone-foot-bar">
        <p className="muted">Requires Android 8.0 or later. Sign in with the same Google account and vault passphrase to sync automatically across devices.</p>
        <a className="atlas-inline-link" href="/"><Icon name="left" /><span>Open Finance Atlas on the web</span></a>
      </div>
    </div>
  </main>;
}
