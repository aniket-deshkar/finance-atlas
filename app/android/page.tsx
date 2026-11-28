import {version} from "../../package.json";

export default function AndroidDownloads() {
  return <main className="stack" style={{width:"min(100% - 2rem, 42rem)", margin:"clamp(1rem, 8dvh, 5rem) auto"}}>
    <header><p>Finance Atlas</p><h1>Android downloads</h1></header>
    <section className="panel stack"><h2>Finance Atlas for Android</h2>
      <p>Create or restore an encrypted workspace on this phone. Share a bank message to Finance Atlas, then open <strong>Add → Messages</strong> to review it.</p>
      <a href={`/android/finance-atlas-android-${version}.apk`} download>Download Android APK</a>
    </section>
    <section className="panel stack"><h2>Inbox edition</h2>
      <p>Adds an optional scan of recent SMS from supported Indian bank senders. If Android blocks inbox access, share a message or paste it in the app.</p>
      <a href={`/android/finance-atlas-android-inbox-${version}.apk`} download>Download Inbox APK</a>
    </section>
    <p className="muted">Android 8.0 or later. These installers are distributed directly. To move your existing ledger, export an encrypted backup and restore it under Security & backups on the phone.</p>
    <a href="/">Open Finance Atlas on the web</a>
  </main>;
}
