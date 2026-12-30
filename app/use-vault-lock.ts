import { useEffect, useEffectEvent, useRef } from "react";

export function useVaultLock(unlocked: boolean, idleMinutes: number, lockOnHide: boolean, lock: (fromBroadcast: boolean) => void) {
  const channel = useRef<BroadcastChannel | null>(null);
  const lockIfOpen = useEffectEvent((fromBroadcast = false) => {
    if (unlocked) lock(fromBroadcast);
  });

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const connection = new BroadcastChannel("finance-atlas-lock");
    channel.current = connection;
    connection.onmessage = event => {
      if (event.data?.type === "lock") lockIfOpen(true);
    };
    return () => {
      channel.current = null;
      connection.close();
    };
  }, []);

  useEffect(() => {
    if (!unlocked || !lockOnHide) return;
    function onHide() {
      if (document.visibilityState === "hidden") lockIfOpen();
    }
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [unlocked, lockOnHide]);

  useEffect(() => {
    if (!unlocked || ![5, 15, 30, 60].includes(idleMinutes)) return;
    let lastActivity = Date.now();
    let expired = false;
    function check() {
      if (!expired && Date.now() - lastActivity >= idleMinutes * 60_000) {
        expired = true;
        lockIfOpen();
      }
    }
    function activity(event: Event) {
      if (!event.isTrusted) return;
      check();
      if (!expired) lastActivity = Date.now();
    }
    function onVisible() {
      if (!document.hidden) check();
    }
    const events = ["pointerdown", "keydown", "wheel", "touchstart"];
    for (const name of events) window.addEventListener(name, activity, {passive: true});
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(check, 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      for (const name of events) window.removeEventListener(name, activity);
    };
  }, [unlocked, idleMinutes]);

  return channel;
}
