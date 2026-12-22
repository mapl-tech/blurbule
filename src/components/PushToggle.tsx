"use client";

import { useEffect, useState } from "react";

type State = "checking" | "unsupported" | "denied" | "off" | "on";

/** The VAPID public key, base64url, as the bytes subscribe() wants. */
function keyBytes(b64url: string) {
  const b64 = (b64url + "=".repeat((4 - (b64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/**
 * Turns push notifications on or off for this device. Never asks for permission by itself: only when the person presses
 * the button, so the browser's prompt always answers something they chose to do. "settings" (the Notifications page)
 * can turn them off again; "prompt" (an empty matches deck) only offers to turn them on, centred, and says where new
 * matches wait when this device can't show them.
 */
export function PushToggle({ publicKey, variant = "settings" }: { publicKey: string; variant?: "settings" | "prompt" }) {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const check = async (): Promise<State> => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
      try {
        // Looks without installing anything: the service worker is only added when someone turns notifications on.
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        return sub ? "on" : Notification.permission === "denied" ? "denied" : "off";
      } catch {
        return "unsupported";
      }
    };
    void check().then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, []);

  async function turnOn() {
    setBusy(true);
    setError("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      await navigator.serviceWorker.register("/sw.js");
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const res = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      if (!res.ok) throw new Error();
      setState("on");
    } catch {
      setError("Notifications couldn’t be turned on. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setError("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await fetch("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setState("off");
    } catch {
      setError("Notifications couldn’t be turned off. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  if (variant === "prompt")
    return (
      <div className="flex min-h-12 flex-col items-center gap-3 text-center" aria-busy={state === "checking"}>
        {state === "off" && (
          <button type="button" className="btn btn-primary" onClick={turnOn} disabled={busy}>
            {busy ? "Turning on…" : "Turn on notifications"}
          </button>
        )}
        {state === "on" && <p className="text-small font-medium text-ink">Notifications are on for this device, so you&rsquo;re all set.</p>}
        {state === "denied" && (
          <p className="max-w-[30rem] text-small text-pretty text-ink-2">
            Notifications are blocked for this site, so new matches will wait on your Notifications page. To hear straight
            away, allow them in your browser’s site settings.
          </p>
        )}
        {state === "unsupported" && (
          <p className="max-w-[30rem] text-small text-pretty text-ink-2">
            New matches will wait on your Notifications page. On an iPhone, add Blurbule to your Home Screen (Share, then Add
            to Home Screen) to get them as alerts too.
          </p>
        )}
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );

  return (
    <div className="flex min-h-12 flex-col items-start gap-3" aria-busy={state === "checking"}>
      {state === "on" && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-small text-ink">Notifications are on for this device.</p>
          <button type="button" className="btn btn-ghost btn-sm -ml-3.5 sm:ml-0" onClick={turnOff} disabled={busy}>
            {busy ? "Turning off…" : "Turn off"}
          </button>
        </div>
      )}
      {state === "off" && (
        <div className="flex flex-col gap-1.5">
          <button type="button" className="btn btn-secondary w-fit" onClick={turnOn} disabled={busy}>
            {busy ? "Turning on…" : "Turn on notifications"}
          </button>
          <p className="text-label text-ink-2">Just for this device: each phone or computer has its own switch.</p>
        </div>
      )}
      {state === "denied" && (
        <p className="text-small text-ink-2">Notifications are blocked for this site. Allow them in your browser’s site settings, then reload this page.</p>
      )}
      {state === "unsupported" && (
        <p className="text-small text-ink-2">
          This browser can’t show notifications. On an iPhone, add Blurbule to your Home Screen first (Share, then Add to
          Home Screen) and open it from there.
        </p>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
