# Finance Atlas Desktop

The Windows application uses Tauri 2 and the same static Next.js frontend as the web app. All frontend assets ship inside the executable. No Next.js server, Chrome window, Google account, cloud database, or LLM service is needed to run it. Windows renders the interface using Microsoft Edge WebView2. The installer embeds the WebView2 offline installer so installation does not depend on downloading that runtime.

## Build on Windows

Install Node 24, Rust with an MSVC toolchain, Microsoft C++ Build Tools with a Windows SDK, and WebView2. On Windows ARM64, install the ARM64/ARM64EC C++ tools as well. See the [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/).

This workspace also supports an isolated Rust installation under the parent workspace's `.toolchains/finance-atlas` directory. The desktop scripts discover it automatically; no system PATH change is required. Microsoft build tools installed through Visual Studio Installer remain registered Windows build dependencies.

```powershell
cd path\to\FinanceAtlas
npm.cmd ci
npm.cmd run desktop:check
npm.cmd run desktop:test
npm.cmd run desktop:build
```

The executable is `src-tauri\target\release\finance-atlas.exe`. Installers are under `src-tauri\target\release\bundle\nsis`. The target architecture follows the Rust host, which is ARM64 on the current development machine. Build on an x64 host or install an x64 target and matching linker to distribute an x64 edition.

`npm.cmd run desktop:open` starts the built executable. Subsequent launches focus the existing window. `npm.cmd run desktop:dev` builds the static frontend and starts a debug desktop window; it also uses bundled assets and does not start a web server. Rebuild to pick up frontend edits.

Install with the generated setup executable to add Finance Atlas to Windows. Installer signing is not configured; Windows may display an unknown-publisher warning for this personal build. The application does not auto-update or download application code.

## Move your existing data

The desktop WebView2 profile is separate from Chrome/Edge and localhost. Creating a desktop workspace does not copy or modify a browser's vault.

1. Connect your Google account in the browser app (or **Connect to Google Cloud** on desktop) so your encrypted vault syncs automatically to Cloud DB.
2. Open Finance Atlas Desktop and unlock with the same Google account and vault passphrase (or create a local workspace/passphrase for offline-only desktop use).
3. Under **Settings → Security & data**, check that **Encrypted ledger sync** shows **Synced**, configure your auto-lock timer, and create a passkey or recovery key kit if desired.
4. Check balances and statements against your authoritative records.

The passphrase is required to decrypt the vault and is not sent to the Rust host. Desktop financial data remains an AES-GCM encrypted IndexedDB vault in the application's WebView2 profile under its per-user local application-data directory (`app.financeatlas.desktop\webview`). This is embedded local storage, not a cloud/server database. The Rust host writes encrypted backup files and user-requested exports. App configuration contains the chosen backup path; the remembered theme is also a nonfinancial preference.

## Sync, exports and privacy

When signed in with Google Cloud, the desktop workspace synchronizes encrypted ledger snapshots automatically under **Settings → Security & data**.

CSV and XLSX exports under **Monthly report** use a native Save dialog. The export limit is 64 MB. Uploaded originals, their extracted text, and chat history stay in encrypted device records on disk outside the synced ledger. Use Documents to save an original or export the document index.

Before moving PCs or clearing data, use **Settings → Security & data** to save the encrypted ledger and the separate device library. Verify both backups with the original passphrase in a clean profile. A recovery key can unlock its existing local vault while the recovery slot is still present. Do not change the Tauri application identifier or WebView2 profile path without a migration plan.

## Verification

`desktop:test` runs the native encrypted-envelope validation and atomic-write regressions. The existing `npm.cmd test` checks financial rules. `npm.cmd run build` and `npm.cmd run test:browser` verify the embedded frontend. `node tests/desktop-smoke.mjs` checks a debug executable using an explicitly isolated temporary WebView2 profile and synthetic records. Debug test-profile overrides are ignored by release builds.
