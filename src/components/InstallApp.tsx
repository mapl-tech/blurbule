"use client";

import { useEffect, useState } from "react";

/** Chrome and Edge's offer to install, kept by the script in the root layout until someone asks for it. */
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

declare global {
  interface Window {
    __installPrompt?: InstallPrompt | null;
  }
}

const DISMISSED = "mmu-install-dismissed";

/**
 * The offer to add Blurbule to the home screen, where it opens full screen like an app. Chrome and Edge install it
 * with one button; on an iPhone or iPad it says where Safari keeps "Add to Home Screen". Not shown inside the app
 * itself, where the browser can't install it, or after "Not now".
 */
export function InstallApp({ className = "", opensTo = "your matches" }: { className?: string; opensTo?: string }) {
  const [mode, setMode] = useState<"none" | "prompt" | "ios" | "installed">("none");

  useEffect(() => {
    const inApp = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try {
      dismissed = !!localStorage.getItem(DISMISSED);
    } catch {}
    if (inApp || dismissed) return;
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    // The state follows what the browser offers, which can arrive after the page has loaded.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMode(window.__installPrompt ? "prompt" : apple ? "ios" : "none");
    const onOffer = () => setMode("prompt");
    const onInstalled = () => setMode("installed");
    addEventListener("mmu:installable", onOffer);
    addEventListener("appinstalled", onInstalled);
    return () => {
      removeEventListener("mmu:installable", onOffer);
      removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (mode === "none") return null;

  async function install() {
    const offer = window.__installPrompt;
    if (!offer) return;
    await offer.prompt();
    const { outcome } = await offer.userChoice;
    window.__installPrompt = null;
    setMode(outcome === "accepted" ? "installed" : "none");
  }

  function notNow() {
    try {
      localStorage.setItem(DISMISSED, "1");
    } catch {}
    setMode("none");
  }

  return (
    <section aria-labelledby="install-h" className={`flex flex-col gap-5 rounded-[20px] bg-paper-2 p-6 sm:flex-row sm:items-center md:p-8 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" width={64} height={64} className="size-16 shrink-0 rounded-[16px] shadow-lift" />
      <div className="flex-1">
        <h2 id="install-h" className="display display-4 text-ink">
          {mode === "installed" ? "Blurbule is on your home screen" : "Add Blurbule to your home screen"}
        </h2>
        <p className="mt-2 max-w-[36rem] text-pretty text-ink-2" role={mode === "installed" ? "status" : undefined}>
          {mode === "installed" ? (
            `Open it from there and it goes straight to ${opensTo}.`
          ) : mode === "ios" ? (
            <>
              It opens full screen, straight to {opensTo}, like an app. In Safari, tap{" "}
              <span className="whitespace-nowrap font-semibold text-ink">
                Share
                <svg viewBox="0 0 20 20" aria-hidden className="mx-1 inline size-[18px] -translate-y-px text-rose-700">
                  <path d="M10 12.5V3M6.5 6.5 10 3l3.5 3.5M6 9.5H5a1 1 0 0 0-1 1V16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-5.5a1 1 0 0 0-1-1h-1" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              then <span className="font-semibold text-ink">Add to Home Screen</span>.
            </>
          ) : (
            `It opens full screen, straight to ${opensTo}, like an app, and takes up almost no space on your device.`
          )}
        </p>
      </div>
      {mode !== "installed" && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {mode === "prompt" && (
            <button type="button" onClick={install} className="btn btn-primary">
              Install the app
            </button>
          )}
          <button type="button" onClick={notNow} className="btn btn-ghost">
            Not now
          </button>
        </div>
      )}
    </section>
  );
}
