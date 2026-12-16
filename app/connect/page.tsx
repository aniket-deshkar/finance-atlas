"use client";
import {useEffect, useState} from "react";
import {checkedJson, cloudFetch, disconnectCloud, json, resumeWebCloudSignIn, startWebCloudSignIn} from "../../lib/cloud";
import {Icon} from "../icons";
import {GoogleMark} from "../welcome";

const pairingKey = "atlas-windows-pairing";
const pairingValue = /^[A-Za-z0-9_-]{43}$/;

function readPairing() {
  const stored = sessionStorage.getItem(pairingKey) ?? "";
  const values = new URLSearchParams(location.hash.slice(1) || stored);
  const challenge = values.get("challenge") ?? "", state = values.get("state") ?? "", port = Number(values.get("port"));
  if (!pairingValue.test(challenge) || !pairingValue.test(state) || !Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Start desktop sign-in from your Finance Atlas app.");
  return {challenge, state, port};
}

const errorMessage = (problem: unknown) => problem instanceof Error ? problem.message : "Sign-in could not finish.";

export default function ConnectDesktop() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");

  useEffect(() => {
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
    async function finish() {
      try {
        if (location.hash || !sessionStorage.getItem(pairingKey)) return;
        setBusy(true);
        if (!await resumeWebCloudSignIn() || request.signal.aborted) return;
        const {challenge, state, port} = readPairing();
        const {code} = await checkedJson<{code: string}>(await cloudFetch("/v1/auth/desktop/issue", json({challenge}, signal)));
        if (!pairingValue.test(code)) throw Error("Invalid pairing response.");
        signal.throwIfAborted();
        sessionStorage.removeItem(pairingKey);
        await disconnectCloud();
        signal.throwIfAborted();
        location.replace("http://127.0.0.1:" + port + "/atlas-callback?" + new URLSearchParams({code, state}));
      } catch (problem) {
        if (!request.signal.aborted) {
          await disconnectCloud().catch(() => {});
          setError(errorMessage(problem));
        }
      } finally {if (!request.signal.aborted) setBusy(false);}
    }
    void finish();
    return () => request.abort();
  }, []);

  async function connect() {
    setBusy(true);setError("");
    try {
      const {challenge, state, port} = readPairing();
      sessionStorage.setItem(pairingKey, new URLSearchParams({challenge, state, port: String(port)}).toString());
      window.history.replaceState(null, "", location.pathname);
      await startWebCloudSignIn(AbortSignal.timeout(20_000));
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {setBusy(false);}
  }
  return <main className="atlas-standalone">
    <div className="atlas-login-grid" aria-hidden="true" />
    <section className="atlas-standalone-card" aria-labelledby="connect-desktop-heading">
      <div className="atlas-standalone-top">
        <p className="atlas-welcome-brand"><span><Icon name="compass" /></span>Finance Atlas</p>
        <span className="atlas-welcome-pill">Desktop link</span>
      </div>
      <h1 id="connect-desktop-heading">Connect Finance Atlas on Windows</h1>
      <p className="muted">Continue only if you just selected Google Cloud sign-in inside your Windows app. Your vault remains end-to-end encrypted before leaving your device.</p>
      <button className="primary atlas-welcome-submit atlas-google-connect" type="button" disabled={busy} onClick={() => void connect()}>
        <span className="atlas-google-mark"><GoogleMark /></span>
        <span>{busy ? "Connecting account…" : "Continue with Google"}</span>
        <Icon name="right" />
      </button>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="atlas-standalone-foot">
        <span className="atlas-standalone-note"><Icon name="shield" /><span>One-time PKCE pairing callback to localhost</span></span>
      </div>
    </section>
  </main>;
}
