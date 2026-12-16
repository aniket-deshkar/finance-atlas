"use client";

import {motion, useReducedMotion} from "motion/react";
import {useEffect, useState, type FormEvent, type KeyboardEvent} from "react";
import {generateStrongPassphrase} from "../lib/vault";
import {Icon} from "./icons";

export function GoogleMark() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
    <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z" />
    <path fill="#34A853" d="M24 44c5.5 0 10.2-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z" />
    <path fill="#FBBC05" d="M12.6 27.5a12 12 0 0 1 0-7v-5.3H5.8a20 20 0 0 0 0 17.6l6.8-5.3Z" />
    <path fill="#EA4335" d="M24 12.1c3 0 5.7 1 7.8 3l5.8-5.8A19.4 19.4 0 0 0 24 4 20 20 0 0 0 5.8 15.2l6.8 5.3c1.6-4.8 6.1-8.4 11.4-8.4Z" />
  </svg>;
}

type WelcomeProps = {
  checking: boolean;
  existing: boolean;
  remoteVault: boolean;
  connected: boolean;
  cloudEmail?: string | null;
  cloudAvailable: boolean;
  checkingCloud: boolean;
  desktop: boolean;
  busy: boolean;
  error: string;
  hasPasskey?: boolean;
  hasRecovery?: boolean;
  lockoutUntil?: number;
  connect: () => void;
  disconnect?: () => void;
  unlockPasskey?: () => void;
  unlockRecovery?: (code: string) => Promise<void>;
  submit: (event: FormEvent<HTMLFormElement>) => void;
};

function strengthInfo(value: string) {
  if (!value) return {level: 0, label: ""};
  let score = value.length >= 12 ? 1 : 0;
  if (value.length >= 16) score++;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score++;
  if (value.length < 12) return {level: 1, label: `${12 - value.length} more characters needed`};
  if (score <= 2) return {level: 2, label: "Good · add symbols or numbers"};
  return {level: 3, label: "Strong passphrase"};
}

export function Welcome(props: WelcomeProps) {
  const {
    checking, existing, remoteVault, connected, cloudEmail, cloudAvailable, checkingCloud,
    desktop, busy, error, hasPasskey, hasRecovery, lockoutUntil = 0,
    connect, disconnect, unlockPasskey, unlockRecovery, submit
  } = props;
  const [revealed, setRevealed] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [draft, setDraft] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [copiedGenerated, setCopiedGenerated] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const reduced = Boolean(useReducedMotion());
  useEffect(() => {
    setRevealed(false); setDraft(""); setRecoveryMode(false); setRecoveryCode(""); setCopiedGenerated(false);
  }, [existing, remoteVault, checking]);
  useEffect(() => {
    if (!lockoutUntil || lockoutUntil <= Date.now()) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [lockoutUntil]);
  const cooldownSeconds = lockoutUntil > now ? Math.ceil((lockoutUntil - now) / 1000) : 0;
  const unlocking = existing || remoteVault;
  const title = checking ? "Open Finance Atlas" : remoteVault ? "Unlock your cloud workspace" : existing ? "Unlock your workspace" : "Create a workspace";
  const description = checking ? "Checking for an encrypted vault on this device." : unlocking
    ? "Sign in with Google or unseal your device vault locally."
    : "Sign in with Google for cloud backup & AI, and seal your local vault.";
  const strength = !unlocking ? strengthInfo(draft) : {level: 0, label: ""};
  const checkCaps = (event: KeyboardEvent<HTMLInputElement>) => setCapsLock(event.getModifierState("CapsLock"));

  function applyGenerated() {
    const generated = generateStrongPassphrase();
    setDraft(generated);
    setRevealed(true);
    const passInput = document.getElementById("vault-passphrase") as HTMLInputElement | null;
    const confirmInput = document.getElementById("vault-confirm") as HTMLInputElement | null;
    if (passInput) passInput.value = generated;
    if (confirmInput) confirmInput.value = generated;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(generated).then(() => {
        setCopiedGenerated(true);
        window.setTimeout(() => setCopiedGenerated(false), 2200);
      }).catch(() => {});
    }
  }

  return <main className="atlas-welcome" data-state={checking ? "checking" : unlocking ? "unlock" : "create"}>
    <div className="atlas-login-lights" aria-hidden="true">
      <div className="atlas-login-grid" />
      <svg className="atlas-login-rings" viewBox="0 0 600 600" fill="none">
        <circle cx="300" cy="300" r="148" stroke="currentColor" strokeWidth="1" strokeDasharray="4 6" />
        <circle cx="300" cy="300" r="218" stroke="currentColor" strokeWidth="1" />
        <circle cx="300" cy="300" r="286" stroke="currentColor" strokeWidth="1" strokeDasharray="2 8" />
      </svg>
      <i /><i /><i />
    </div>
    <motion.section
      className="atlas-welcome-story"
      aria-hidden="true"
      initial={reduced ? false : {opacity: 0, y: 12}}
      animate={{opacity: 1, y: 0}}
      transition={reduced ? {duration: 0} : {duration: 0.4, ease: [0.22, 1, 0.36, 1]}}
    >
      <div className="atlas-welcome-brand"><span><Icon name="compass" /></span>Finance Atlas</div>
      <div className="atlas-welcome-editorial">
        <span className="atlas-welcome-badge"><i className="atlas-editions-dot" aria-hidden="true" />Local-first encrypted vault · Edition 02</span>
        <h2>Private ledger. Zero lock-in.</h2>
        <p>Track bank accounts, credit cards, statements, and goals inside an AES-256-GCM vault sealed right on this device.</p>
      </div>
      <ul className="atlas-welcome-pillars">
        <li><span className="atlas-pillar-icon" data-tone="emerald"><Icon name="shield" /></span><span>AES-256-GCM encryption · 600k PBKDF2 rounds</span></li>
        <li><span className="atlas-pillar-icon" data-tone="sky"><Icon name="file" /></span><span>Automatic bank &amp; credit card statement mapping</span></li>
        <li><span className="atlas-pillar-icon" data-tone="violet"><Icon name="sparkle" /></span><span>Automatic encrypted Google Cloud sync &amp; AI</span></li>
      </ul>
    </motion.section>

    <section className="atlas-welcome-entry" aria-labelledby="atlas-welcome-title">
      <motion.div
        className="atlas-welcome-card"
        initial={reduced ? false : {opacity: 0, y: 14, scale: 0.985}}
        animate={{opacity: 1, y: 0, scale: 1}}
        transition={reduced ? {duration: 0} : {duration: 0.38, delay: 0.05, ease: [0.22, 1, 0.36, 1]}}
      >
        <div className="atlas-welcome-card-top">
          <div className="atlas-welcome-brand"><span><Icon name="compass" /></span>Finance Atlas</div>
          {!checking && <span className="atlas-welcome-pill">{unlocking ? "Device vault" : "New setup"}</span>}
        </div>
        <h1 id="atlas-welcome-title">{title}</h1>
        <p id="atlas-welcome-note">{description}</p>
        {checking ? <p role={error ? "alert" : "status"} className={error ? "error" : "muted"}>{error || "Checking local storage…"}</p> : <>
          {cloudAvailable && <div className="atlas-welcome-cloud" data-connected={connected}>
            {checkingCloud ? <p className="muted" role="status">Checking Google Cloud connection…</p> : connected ? <div className="atlas-welcome-google-status">
              <div className="atlas-welcome-connected" role="status">
                <GoogleMark />
                <div>
                  <strong>Google connected</strong>
                  {cloudEmail && <small>{cloudEmail}</small>}
                </div>
              </div>
              {disconnect && <button type="button" className="atlas-welcome-signout" disabled={busy} onClick={disconnect}>
                <Icon name="logout" /><span>Sign out</span>
              </button>}
            </div> : <>
              <button type="button" disabled={busy} onClick={connect}><GoogleMark /> Continue with Google</button>
              <small>Native Google sign-in for encrypted cloud sync &amp; AI. Your vault passphrase never leaves this device.</small>
            </>}
          </div>}
          {unlocking && hasPasskey && unlockPasskey && !recoveryMode && (
            <button type="button" className="atlas-passkey-btn" disabled={busy || cooldownSeconds > 0} onClick={unlockPasskey}>
              <Icon name="fingerprint" /><span>Unlock with Passkey / Biometrics</span><Icon name="right" />
            </button>
          )}
          {recoveryMode && unlockRecovery ? (
            <form onSubmit={event => {
              event.preventDefault();
              void unlockRecovery(recoveryCode);
            }} aria-describedby="atlas-welcome-note">
              <div className="atlas-welcome-field">
                <label htmlFor="vault-recovery">Recovery key</label>
                <input id="vault-recovery" name="recoveryKey" type="text" required minLength={20} maxLength={64}
                  autoComplete="off" spellCheck={false} disabled={busy} placeholder="ATLAS-XXXX-XXXX-..."
                  value={recoveryCode} onChange={event => setRecoveryCode(event.target.value)} />
                <small>One-time recovery key saved from Security settings.</small>
              </div>
              {error && <p className="error atlas-welcome-error" role="alert">{error}</p>}
              <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                <span className="atlas-submit-label"><Icon name="key" /><span>{busy ? "Working…" : "Unlock with recovery key"}</span></span><Icon name="right" />
              </button>
              <button type="button" className="quiet atlas-welcome-mode-switch" disabled={busy} onClick={() => setRecoveryMode(false)}>
                Use vault passphrase instead
              </button>
            </form>
          ) : (
            <form onSubmit={event => {setRevealed(false); setDraft(""); setCapsLock(false); submit(event);}} aria-describedby="atlas-welcome-note">
              <input type="text" name="username" autoComplete="username" defaultValue="finance-atlas-vault" className="sr-only" tabIndex={-1} aria-hidden="true" readOnly />
              <div className="atlas-welcome-field">
                <div className="atlas-field-label-row">
                  <label htmlFor="vault-passphrase">Vault passphrase</label>
                  {!unlocking && <button type="button" className="atlas-generate-pill" disabled={busy} onClick={applyGenerated}>
                    <Icon name={copiedGenerated ? "check" : "key"} /><span>{copiedGenerated ? "Copied strong key" : "Generate"}</span>
                  </button>}
                </div>
                <div className="atlas-welcome-password">
                  <input id="vault-passphrase" name="passphrase" type={revealed ? "text" : "password"} required minLength={unlocking ? 1 : 12}
                    maxLength={128} autoComplete={unlocking ? "current-password" : "new-password"} aria-invalid={Boolean(error)}
                    aria-describedby={!unlocking ? "atlas-passphrase-hint" : undefined} spellCheck={false} disabled={busy || cooldownSeconds > 0}
                    onChange={event => {if (!unlocking) setDraft(event.target.value);}}
                    onKeyUp={checkCaps} onKeyDown={checkCaps} />
                  <button type="button" aria-label={revealed ? "Hide passphrase" : "Show passphrase"} aria-pressed={revealed}
                    onClick={() => setRevealed(value => !value)}><Icon name={revealed ? "eyeOff" : "eye"} /></button>
                </div>
                {capsLock && <small className="atlas-caps-warn" role="status">Caps Lock is on</small>}
                {!unlocking && (
                  <div className="atlas-passphrase-meter">
                    {strength.level > 0 && <div className="atlas-strength-bars" data-level={strength.level} aria-hidden="true"><span /><span /><span /></div>}
                    <small id="atlas-passphrase-hint">{strength.label || "12 characters minimum"}</small>
                  </div>
                )}
              </div>
              {!unlocking && <div className="atlas-welcome-field"><label htmlFor="vault-confirm">Confirm passphrase</label>
                <input id="vault-confirm" name="confirm" type={revealed ? "text" : "password"} required minLength={12} maxLength={128} autoComplete="new-password" disabled={busy} /></div>}
              {cooldownSeconds > 0 && <p className="error atlas-welcome-error" role="alert">Too many unlock attempts. Try again in {cooldownSeconds}s.</p>}
              {!cooldownSeconds && error && <p className="error atlas-welcome-error" role="alert">{error}</p>}
              <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                <span className="atlas-submit-label"><Icon name={unlocking ? "unlock" : "shield"} /><span>{busy ? "Working…" : cooldownSeconds > 0 ? `Locked (${cooldownSeconds}s)` : unlocking ? "Unlock workspace" : "Create workspace"}</span></span><Icon name="right" />
              </button>
              {unlocking && hasRecovery && unlockRecovery && <button type="button" className="quiet atlas-welcome-mode-switch" disabled={busy} onClick={() => setRecoveryMode(true)}>
                Forgot passphrase? Use recovery key
              </button>}
            </form>
          )}
        </>}
        {desktop && <p className="atlas-welcome-desktop"><Icon name="shield" /> Finance Atlas for Windows</p>}
      </motion.div>
    </section>
  </main>;
}
