"use client";

import {motion, useReducedMotion} from "motion/react";
import {useEffect, useState, type FormEvent, type KeyboardEvent} from "react";
import {generateStrongPassphrase} from "../lib/vault";
import {Icon} from "./icons";
import {AtlasEditionsLogo, EditionsHorizonCanvas} from "./editions-scene";

export function GoogleMark() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
    <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z" />
    <path fill="#34A853" d="M24 44c5.5 0 10.2-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z" />
    <path fill="#FBBC05" d="M12.6 27.5a12 12 0 0 1 0-7v-5.3H5.8a20 20 0 0 0 0 17.6l6.8-5.3Z" />
    <path fill="#EA4335" d="M24 12.1c3 0 5.7 1 7.8 3l5.8-5.8A19.4 19.4 0 0 0 24 4 20 20 0 0 0 5.8 15.2l6.8 5.3c1.6-4.8 6.1-8.4 11.4-8.4Z" />
  </svg>;
}

type RecoveryMethod = "key" | "passkey" | "cloud" | "otp";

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
  passkeyCount?: number;
  hasPin?: boolean;
  pinRemainingAttempts?: number;
  hasRecovery?: boolean;
  hasCloudRecovery?: boolean;
  appsScriptUrl?: string;
  appsScriptEmail?: string;
  lockoutUntil?: number;
  connect: () => void;
  disconnect?: () => void;
  unlockPasskey?: () => void;
  unlockPin?: (pin: string) => Promise<void>;
  unlockRecovery?: (code: string, nextPassphrase?: string) => Promise<void>;
  resetWithPasskey?: (nextPassphrase: string) => Promise<void>;
  resetWithCloudPin?: (recoveryPin: string, nextPassphrase: string) => Promise<void>;
  sendAppsScriptOtp?: (scriptUrl: string) => Promise<{maskedEmail: string}>;
  resetWithAppsScriptOtp?: (scriptUrl: string, otp: string, recoveryPin: string, nextPassphrase: string) => Promise<void>;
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
    desktop, busy, error, hasPasskey, passkeyCount = 0, hasPin, pinRemainingAttempts = 5,
    hasRecovery, hasCloudRecovery, appsScriptUrl = "", appsScriptEmail = "", lockoutUntil = 0,
    connect, disconnect, unlockPasskey, unlockPin, unlockRecovery, resetWithPasskey,
    resetWithCloudPin, sendAppsScriptOtp, resetWithAppsScriptOtp, submit
  } = props;
  const [revealed, setRevealed] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [draft, setDraft] = useState("");
  const [unlockMethod, setUnlockMethod] = useState<"passphrase" | "pin">("passphrase");
  const [pinDraft, setPinDraft] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryMethod, setRecoveryMethod] = useState<RecoveryMethod>("key");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [resetDirect, setResetDirect] = useState(false);
  const [newPassphrase, setNewPassphrase] = useState("");
  const [confirmNewPassphrase, setConfirmNewPassphrase] = useState("");
  const [revealRecovery, setRevealRecovery] = useState(false);
  const [recoveryPin, setRecoveryPin] = useState("");
  const [scriptUrlDraft, setScriptUrlDraft] = useState(appsScriptUrl);
  const [otpSentTo, setOtpSentTo] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [localError, setLocalError] = useState("");
  const [localStatus, setLocalStatus] = useState("");
  const [copiedGenerated, setCopiedGenerated] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const reduced = Boolean(useReducedMotion());

  useEffect(() => {
    setRevealed(false);
    setDraft("");
    setUnlockMethod("passphrase");
    setPinDraft("");
    setRecoveryMode(false);
    setRecoveryCode("");
    setResetDirect(false);
    setNewPassphrase("");
    setConfirmNewPassphrase("");
    setRevealRecovery(false);
    setRecoveryPin("");
    setOtpSentTo("");
    setOtpCode("");
    setLocalError("");
    setLocalStatus("");
    setCopiedGenerated(false);
  }, [existing, remoteVault, checking]);

  useEffect(() => {
    if (appsScriptUrl && !scriptUrlDraft) setScriptUrlDraft(appsScriptUrl);
  }, [appsScriptUrl, scriptUrlDraft]);

  useEffect(() => {
    if (!hasPin && unlockMethod === "pin") setUnlockMethod("passphrase");
  }, [hasPin, unlockMethod]);

  useEffect(() => {
    if (!recoveryMode) return;
    if (recoveryMethod === "key" && !hasRecovery) {
      if (hasCloudRecovery) setRecoveryMethod("cloud");
      else if (appsScriptUrl) setRecoveryMethod("otp");
      else if (hasPasskey) setRecoveryMethod("passkey");
      else if (cloudAvailable) setRecoveryMethod("cloud");
      else setRecoveryMethod("otp");
    }
  }, [recoveryMode, recoveryMethod, hasRecovery, hasCloudRecovery, appsScriptUrl, hasPasskey, cloudAvailable]);

  useEffect(() => {
    if (!lockoutUntil || lockoutUntil <= Date.now()) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [lockoutUntil]);

  const cooldownSeconds = lockoutUntil > now ? Math.ceil((lockoutUntil - now) / 1000) : 0;
  const unlocking = existing || remoteVault;
  const title = checking ? "Open Finance Atlas" : recoveryMode ? "Recover vault access" : remoteVault ? "Unlock your cloud workspace" : existing ? "Unlock your workspace" : "Create a workspace";
  const description = checking ? "Checking this device…" : recoveryMode
    ? "Verify an enrolled recovery option to unlock your vault or set a new passphrase."
    : remoteVault ? "Enter your vault code to open your encrypted cloud copy."
    : existing ? "Enter your passphrase, quick PIN, or passkey to open the vault on this device."
    : "Your records are encrypted on this device. Save your passphrase somewhere safe.";
  const strength = !unlocking ? strengthInfo(draft) : recoveryMode ? strengthInfo(newPassphrase) : {level: 0, label: ""};
  const checkCaps = (event: KeyboardEvent<HTMLInputElement>) => setCapsLock(event.getModifierState("CapsLock"));
  const activeError = localError || error;

  function applyGenerated() {
    const generated = generateStrongPassphrase();
    setDraft(generated);
    setRevealed(false);
    setCopiedGenerated(false);
    const passInput = document.getElementById("vault-passphrase") as HTMLInputElement | null;
    const confirmInput = document.getElementById("vault-confirm") as HTMLInputElement | null;
    if (passInput) passInput.value = generated;
    if (confirmInput) confirmInput.value = "";
  }

  async function copyPassphrase() {
    try {
      await navigator.clipboard.writeText(draft);
      setCopiedGenerated(true);
      window.setTimeout(() => setCopiedGenerated(false), 2200);
    } catch { window.alert("Copy unavailable. Use Show passphrase to copy it manually."); }
  }

  function validateNewPassphrase(): string | null {
    if (newPassphrase.length < 12) return "Choose a new passphrase of at least 12 characters.";
    if (newPassphrase !== confirmNewPassphrase) return "New passphrase and confirmation do not match.";
    return null;
  }

  function openRecovery() {
    setLocalError("");
    setLocalStatus("");
    if (hasRecovery) setRecoveryMethod("key");
    else if (hasCloudRecovery) setRecoveryMethod("cloud");
    else if (appsScriptUrl) setRecoveryMethod("otp");
    else if (hasPasskey) setRecoveryMethod("passkey");
    else if (cloudAvailable) setRecoveryMethod("cloud");
    else setRecoveryMethod("otp");
    setRecoveryMode(true);
  }

  const recoveryTabs: {id: RecoveryMethod; label: string; icon: "key" | "fingerprint" | "shield" | "mail"; show: boolean}[] = [
    {id: "key", label: "Recovery key", icon: "key", show: Boolean(hasRecovery)},
    {id: "otp", label: "Email OTP", icon: "mail", show: Boolean(sendAppsScriptOtp && resetWithAppsScriptOtp)},
    {id: "cloud", label: "Google + PIN", icon: "shield", show: Boolean(cloudAvailable && resetWithCloudPin)},
    {id: "passkey", label: "Passkey", icon: "fingerprint", show: Boolean(hasPasskey && resetWithPasskey)},
  ];
  const visibleRecoveryTabs = recoveryTabs.filter(tab => tab.show);

  return <main className="atlas-welcome" data-state={checking ? "checking" : unlocking ? "unlock" : "create"}>
    <div className="atlas-login-lights" aria-hidden="true">
      <EditionsHorizonCanvas variant="welcome" reduced={reduced} />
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
      <div className="atlas-welcome-brand"><AtlasEditionsLogo size="md" />Finance Atlas</div>
      <div className="atlas-welcome-editorial">
        <h2>Know what’s next.</h2>
        <p>See your balances, upcoming payments and savings in one private workspace.</p>
      </div>
      <div className="atlas-entry-trust"><Icon name="shield" />Encrypted on this device</div>
    </motion.section>

    <section className="atlas-welcome-entry" aria-labelledby="atlas-welcome-title">
      <motion.div
        className="atlas-welcome-card"
        initial={reduced ? false : {opacity: 0, y: 14, scale: 0.985}}
        animate={{opacity: 1, y: 0, scale: 1}}
        transition={reduced ? {duration: 0} : {duration: 0.38, delay: 0.05, ease: [0.22, 1, 0.36, 1]}}
      >
        <div className="atlas-welcome-card-top">
          <div className="atlas-welcome-brand"><AtlasEditionsLogo size="md" />Finance Atlas</div>
          {!checking && <span className="atlas-welcome-pill">{recoveryMode ? "Recovery" : unlocking ? "Device vault" : "New setup"}</span>}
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
              <small>Optional sync for the configured owner. Google sign-in still requires your vault passphrase or recovery PIN.</small>
            </>}
          </div>}
          {unlocking && hasPasskey && unlockPasskey && !recoveryMode && (
            <button type="button" className="atlas-passkey-btn" disabled={busy || cooldownSeconds > 0} onClick={unlockPasskey}>
              <Icon name="fingerprint" />
              <span>Unlock with Passkey / Biometrics{passkeyCount > 1 ? ` (${passkeyCount} enrolled)` : ""}</span>
              <Icon name="right" />
            </button>
          )}
          {recoveryMode ? (
            <div className="atlas-recovery-panel">
              {visibleRecoveryTabs.length > 1 && (
                <div className="atlas-unlock-tabs" role="tablist" aria-label="Recovery methods">
                  {visibleRecoveryTabs.map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={recoveryMethod === tab.id}
                      className="atlas-unlock-tab"
                      disabled={busy}
                      onClick={() => {setRecoveryMethod(tab.id); setLocalError(""); setLocalStatus("");}}
                    >
                      <Icon name={tab.icon} />
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {recoveryMethod === "key" && hasRecovery && unlockRecovery && (
                <form onSubmit={event => {
                  event.preventDefault();
                  setLocalError("");
                  if (resetDirect) {
                    const problem = validateNewPassphrase();
                    if (problem) {setLocalError(problem); return;}
                    setRevealRecovery(false);
                    void unlockRecovery(recoveryCode, newPassphrase);
                    return;
                  }
                  setRevealRecovery(false);
                  void unlockRecovery(recoveryCode);
                }} aria-describedby="atlas-welcome-note">
                  <div className="atlas-welcome-field">
                    <label htmlFor="vault-recovery">Recovery key</label>
                    <div className="atlas-welcome-password">
                      <input id="vault-recovery" name="recoveryKey" type={revealRecovery ? "text" : "password"} required minLength={20} maxLength={64}
                        autoComplete="off" spellCheck={false} disabled={busy || cooldownSeconds > 0} placeholder="ATLAS-XXXX-XXXX-..."
                        value={recoveryCode} onChange={event => setRecoveryCode(event.target.value)} />
                      <button type="button" aria-label={revealRecovery ? "Hide recovery key" : "Show recovery key"} aria-pressed={revealRecovery}
                        onClick={() => setRevealRecovery(value => !value)}><Icon name={revealRecovery ? "eyeOff" : "eye"} /></button>
                    </div>
                    <small>Use the recovery key created on this device.</small>
                  </div>
                  <label className="atlas-recovery-check">
                    <input type="checkbox" checked={resetDirect} disabled={busy} onChange={event => {setResetDirect(event.target.checked); setLocalError("");}} />
                    <span>Set a new vault passphrase right here</span>
                  </label>
                  {resetDirect && <>
                    <div className="atlas-welcome-field">
                      <label htmlFor="recovery-new-passphrase">New passphrase</label>
                      <input id="recovery-new-passphrase" name="recoveryNewPassphrase" type={revealRecovery ? "text" : "password"} required minLength={12} maxLength={128}
                        autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                        value={newPassphrase} onChange={event => setNewPassphrase(event.target.value)} />
                      <div className="atlas-passphrase-meter">
                        {strength.level > 0 && <div className="atlas-strength-bars" data-level={strength.level} aria-hidden="true"><span /><span /><span /></div>}
                        <small>{strength.label || "12 characters minimum"}</small>
                      </div>
                    </div>
                    <div className="atlas-welcome-field">
                      <label htmlFor="recovery-confirm-passphrase">Confirm new passphrase</label>
                      <input id="recovery-confirm-passphrase" name="recoveryConfirmPassphrase" type={revealRecovery ? "text" : "password"} required minLength={12} maxLength={128}
                        autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                        value={confirmNewPassphrase} onChange={event => setConfirmNewPassphrase(event.target.value)} />
                    </div>
                  </>}
                  {cooldownSeconds > 0 && <p className="error atlas-welcome-error" role="alert">Too many unlock attempts. Try again in {cooldownSeconds}s.</p>}
                  {!cooldownSeconds && activeError && <p className="error atlas-welcome-error" role="alert">{activeError}</p>}
                  <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                    <span className="atlas-submit-label"><Icon name="key" /><span>{busy ? "Working…" : resetDirect ? "Reset passphrase & unlock" : "Unlock with recovery key"}</span></span><Icon name="right" />
                  </button>
                </form>
              )}

              {recoveryMethod === "otp" && sendAppsScriptOtp && resetWithAppsScriptOtp && (
                <form onSubmit={event => {
                  event.preventDefault();
                  setLocalError("");
                  const problem = validateNewPassphrase();
                  if (problem) {setLocalError(problem); return;}
                  setRevealRecovery(false);
                  void resetWithAppsScriptOtp(scriptUrlDraft, otpCode, recoveryPin, newPassphrase);
                }} aria-describedby="atlas-welcome-note">
                  <div className="atlas-welcome-field">
                    <label htmlFor="recovery-script-url">Apps Script Web App URL</label>
                    <input id="recovery-script-url" name="scriptUrl" type="url" required disabled={busy || cooldownSeconds > 0}
                      placeholder="https://script.google.com/macros/s/.../exec"
                      value={scriptUrlDraft} onChange={event => setScriptUrlDraft(event.target.value)} />
                    <small>{appsScriptEmail ? `Enrolled for ${appsScriptEmail}.` : "Paste the Web App URL you deployed for OTP recovery."}</small>
                  </div>
                  <div className="atlas-otp-send-row">
                    <button type="button" disabled={busy || cooldownSeconds > 0 || !scriptUrlDraft.trim()} onClick={async () => {
                      setLocalError(""); setLocalStatus("");
                      try {
                        const result = await sendAppsScriptOtp(scriptUrlDraft);
                        setOtpSentTo(result.maskedEmail);
                        setLocalStatus(`6-digit OTP sent to ${result.maskedEmail}.`);
                      } catch (err) {
                        setLocalError(err instanceof Error ? err.message : "Could not send recovery OTP.");
                      }
                    }}><Icon name="mail" /><span>{otpSentTo ? "Resend email OTP" : "Send email OTP"}</span></button>
                  </div>
                  {localStatus && <p className="muted" role="status">{localStatus}</p>}
                  <div className="atlas-welcome-field">
                    <label htmlFor="recovery-otp-code">6-digit email OTP</label>
                    <input id="recovery-otp-code" name="otpCode" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required
                      autoComplete="one-time-code" disabled={busy || cooldownSeconds > 0} placeholder="123456"
                      value={otpCode} onChange={event => setOtpCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
                  </div>
                  <div className="atlas-welcome-field">
                    <label htmlFor="recovery-otp-pin">Recovery PIN (4–8 digits)</label>
                    <input id="recovery-otp-pin" name="recoveryPin" type={revealRecovery ? "text" : "password"} inputMode="numeric" pattern="[0-9]{4,8}" maxLength={8} required
                      autoComplete="off" disabled={busy || cooldownSeconds > 0} placeholder="PIN chosen during setup"
                      value={recoveryPin} onChange={event => setRecoveryPin(event.target.value.replace(/\D/g, "").slice(0, 8))} />
                  </div>
                  <div className="atlas-welcome-field">
                    <label htmlFor="recovery-otp-new-pass">New passphrase</label>
                    <input id="recovery-otp-new-pass" type={revealRecovery ? "text" : "password"} required minLength={12} maxLength={128}
                      autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                      value={newPassphrase} onChange={event => setNewPassphrase(event.target.value)} />
                  </div>
                  <div className="atlas-welcome-field">
                    <label htmlFor="recovery-otp-confirm-pass">Confirm new passphrase</label>
                    <input id="recovery-otp-confirm-pass" type={revealRecovery ? "text" : "password"} required minLength={12} maxLength={128}
                      autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                      value={confirmNewPassphrase} onChange={event => setConfirmNewPassphrase(event.target.value)} />
                  </div>
                  {cooldownSeconds > 0 && <p className="error atlas-welcome-error" role="alert">Too many unlock attempts. Try again in {cooldownSeconds}s.</p>}
                  {!cooldownSeconds && activeError && <p className="error atlas-welcome-error" role="alert">{activeError}</p>}
                  <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                    <span className="atlas-submit-label"><Icon name="key" /><span>{busy ? "Working…" : "Verify OTP & reset passphrase"}</span></span><Icon name="right" />
                  </button>
                </form>
              )}

              {recoveryMethod === "cloud" && cloudAvailable && resetWithCloudPin && (
                <form onSubmit={event => {
                  event.preventDefault();
                  setLocalError("");
                  const problem = validateNewPassphrase();
                  if (problem) {setLocalError(problem); return;}
                  void resetWithCloudPin(recoveryPin, newPassphrase);
                }} aria-describedby="atlas-welcome-note">
                  {!connected ? (
                    <div className="atlas-recovery-note">
                      <p className="muted">Sign in with Google above first to claim your encrypted cloud recovery slot.</p>
                    </div>
                  ) : !hasCloudRecovery ? (
                    <div className="atlas-recovery-note">
                      <p className="muted">No Google Cloud recovery slot is enrolled for this vault yet. Set one up in Settings → Security &amp; data while unlocked.</p>
                    </div>
                  ) : <>
                    <div className="atlas-welcome-field">
                      <label htmlFor="recovery-cloud-pin">Cloud recovery PIN (4–8 digits)</label>
                      <input id="recovery-cloud-pin" name="cloudRecoveryPin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" maxLength={8} required
                        autoComplete="off" disabled={busy || cooldownSeconds > 0} placeholder="PIN chosen during cloud recovery setup"
                        value={recoveryPin} onChange={event => setRecoveryPin(event.target.value.replace(/\D/g, "").slice(0, 8))} />
                      <small>Enforced limit: 5 wrong attempts wipe the cloud recovery slot.</small>
                    </div>
                    <div className="atlas-welcome-field">
                      <label htmlFor="recovery-cloud-new-pass">New passphrase</label>
                      <input id="recovery-cloud-new-pass" type="password" required minLength={12} maxLength={128}
                        autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                        value={newPassphrase} onChange={event => setNewPassphrase(event.target.value)} />
                    </div>
                    <div className="atlas-welcome-field">
                      <label htmlFor="recovery-cloud-confirm-pass">Confirm new passphrase</label>
                      <input id="recovery-cloud-confirm-pass" type="password" required minLength={12} maxLength={128}
                        autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                        value={confirmNewPassphrase} onChange={event => setConfirmNewPassphrase(event.target.value)} />
                    </div>
                    {cooldownSeconds > 0 && <p className="error atlas-welcome-error" role="alert">Too many unlock attempts. Try again in {cooldownSeconds}s.</p>}
                    {!cooldownSeconds && activeError && <p className="error atlas-welcome-error" role="alert">{activeError}</p>}
                    <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                      <span className="atlas-submit-label"><Icon name="shield" /><span>{busy ? "Working…" : "Reset passphrase with Google + PIN"}</span></span><Icon name="right" />
                    </button>
                  </>}
                </form>
              )}

              {recoveryMethod === "passkey" && hasPasskey && resetWithPasskey && (
                <form onSubmit={event => {
                  event.preventDefault();
                  setLocalError("");
                  const problem = validateNewPassphrase();
                  if (problem) {setLocalError(problem); return;}
                  void resetWithPasskey(newPassphrase);
                }} aria-describedby="atlas-welcome-note">
                  <p className="muted">Verify your device passkey / biometrics to set a new master passphrase right away.</p>
                  <div className="atlas-welcome-field">
                    <label htmlFor="recovery-pk-new-pass">New passphrase</label>
                    <input id="recovery-pk-new-pass" type="password" required minLength={12} maxLength={128}
                      autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                      value={newPassphrase} onChange={event => setNewPassphrase(event.target.value)} />
                  </div>
                  <div className="atlas-welcome-field">
                    <label htmlFor="recovery-pk-confirm-pass">Confirm new passphrase</label>
                    <input id="recovery-pk-confirm-pass" type="password" required minLength={12} maxLength={128}
                      autoComplete="new-password" disabled={busy || cooldownSeconds > 0}
                      value={confirmNewPassphrase} onChange={event => setConfirmNewPassphrase(event.target.value)} />
                  </div>
                  {cooldownSeconds > 0 && <p className="error atlas-welcome-error" role="alert">Too many unlock attempts. Try again in {cooldownSeconds}s.</p>}
                  {!cooldownSeconds && activeError && <p className="error atlas-welcome-error" role="alert">{activeError}</p>}
                  <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                    <span className="atlas-submit-label"><Icon name="fingerprint" /><span>{busy ? "Working…" : "Verify passkey & reset passphrase"}</span></span><Icon name="right" />
                  </button>
                </form>
              )}

              {!hasRecovery && !hasPasskey && !hasCloudRecovery && !appsScriptUrl && (
                <p className="muted atlas-recovery-hint">
                  Because Finance Atlas encrypts data on-device, an unenrolled vault cannot be decrypted without its passphrase. If you have a saved <code>.atlasenc</code> backup, clear site data for this app to create a fresh vault and restore your backup in Settings.
                </p>
              )}

              <button type="button" className="quiet atlas-welcome-mode-switch" disabled={busy} onClick={() => {setRecoveryMode(false); setLocalError(""); setLocalStatus("");}}>
                Use vault passphrase instead
              </button>
            </div>
          ) : unlocking && hasPin && unlockPin && unlockMethod === "pin" ? (
            <form onSubmit={event => {
              event.preventDefault();
              setLocalError("");
              const cleanPin = pinDraft.replace(/\D/g, "");
              setPinDraft("");
              void unlockPin(cleanPin);
            }} aria-describedby="atlas-welcome-note">
              <div className="atlas-unlock-tabs" role="tablist" aria-label="Vault unlock method">
                <button type="button" role="tab" aria-selected={false} className="atlas-unlock-tab" disabled={busy} onClick={() => setUnlockMethod("passphrase")}>
                  <Icon name="key" /><span>Passphrase</span>
                </button>
                <button type="button" role="tab" aria-selected={true} className="atlas-unlock-tab" disabled={busy} onClick={() => setUnlockMethod("pin")}>
                  <Icon name="lock" /><span>Quick PIN</span>
                </button>
              </div>
              <div className="atlas-welcome-field">
                <label htmlFor="vault-pin">Quick PIN</label>
                <input id="vault-pin" name="pin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required
                  autoComplete="off" disabled={busy || cooldownSeconds > 0} placeholder="4 to 8 digits"
                  value={pinDraft} onChange={event => setPinDraft(event.target.value.replace(/\D/g, "").slice(0, 8))} />
                <small>{pinRemainingAttempts} attempt{pinRemainingAttempts === 1 ? "" : "s"} remaining before quick PIN auto-wipes.</small>
              </div>
              {cooldownSeconds > 0 && <p className="error atlas-welcome-error" role="alert">Too many unlock attempts. Try again in {cooldownSeconds}s.</p>}
              {!cooldownSeconds && activeError && <p className="error atlas-welcome-error" role="alert">{activeError}</p>}
              <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                <span className="atlas-submit-label"><Icon name="unlock" /><span>{busy ? "Working…" : "Unlock with PIN"}</span></span><Icon name="right" />
              </button>
              <button type="button" className="quiet atlas-welcome-mode-switch" disabled={busy} onClick={openRecovery}>
                {hasRecovery ? "Forgot passphrase? Use recovery key" : "Forgot passphrase? Recovery options"}
              </button>
            </form>
          ) : (
            <form onSubmit={event => {setRevealed(false); setDraft(""); setCapsLock(false); setLocalError(""); submit(event);}} aria-describedby="atlas-welcome-note">
              {unlocking && hasPin && unlockPin && (
                <div className="atlas-unlock-tabs" role="tablist" aria-label="Vault unlock method">
                  <button type="button" role="tab" aria-selected={true} className="atlas-unlock-tab" disabled={busy} onClick={() => setUnlockMethod("passphrase")}>
                    <Icon name="key" /><span>Passphrase</span>
                  </button>
                  <button type="button" role="tab" aria-selected={false} className="atlas-unlock-tab" disabled={busy} onClick={() => setUnlockMethod("pin")}>
                    <Icon name="lock" /><span>Quick PIN</span>
                  </button>
                </div>
              )}
              <input type="text" name="username" autoComplete="username" defaultValue="finance-atlas-vault" className="sr-only" tabIndex={-1} aria-hidden="true" readOnly />
              <div className="atlas-welcome-field">
                <div className="atlas-field-label-row">
                  <label htmlFor="vault-passphrase">Vault passphrase</label>
                  {!unlocking && draft && <button type="button" className="atlas-generate-pill" disabled={busy} onClick={copyPassphrase}>{copiedGenerated ? "Copied" : "Copy"}</button>}
                  {!unlocking && <button type="button" className="atlas-generate-pill" disabled={busy} onClick={applyGenerated}>
                    <Icon name="key" /><span>Generate</span>
                  </button>}
                </div>
                <div className="atlas-welcome-password">
                  <input id="vault-passphrase" name="passphrase" type={revealed ? "text" : "password"} required minLength={unlocking ? 1 : 12}
                    maxLength={128} autoComplete={unlocking ? "current-password" : "new-password"} aria-invalid={Boolean(activeError)}
                    aria-describedby={!unlocking ? "atlas-passphrase-hint" : undefined} spellCheck={false} disabled={busy || cooldownSeconds > 0}
                    onChange={event => {if (!unlocking) {setDraft(event.target.value);setCopiedGenerated(false);}}}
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
              {!cooldownSeconds && activeError && <p className="error atlas-welcome-error" role="alert">{activeError}</p>}
              <button type="submit" className="primary atlas-welcome-submit" disabled={busy || cooldownSeconds > 0}>
                <span className="atlas-submit-label"><Icon name={unlocking ? "unlock" : "shield"} /><span>{busy ? "Working…" : cooldownSeconds > 0 ? `Locked (${cooldownSeconds}s)` : unlocking ? "Unlock workspace" : "Create workspace"}</span></span><Icon name="right" />
              </button>
              {unlocking && unlockRecovery && <button type="button" className="quiet atlas-welcome-mode-switch" disabled={busy} onClick={openRecovery}>
                {hasRecovery ? "Forgot passphrase? Use recovery key" : "Forgot passphrase? Recovery options"}
              </button>}
            </form>
          )}
        </>}
        {desktop && <p className="atlas-welcome-desktop"><Icon name="shield" /> Finance Atlas for Windows</p>}
      </motion.div>
    </section>
  </main>;
}
