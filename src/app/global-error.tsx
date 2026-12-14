"use client";

import type { StaticImageData } from "next/image";
import logoSvg from "@/components/brand/blurbule-logo.svg";

const LOGO = logoSvg as StaticImageData;

// When even the page around everything fails. It has its own document and none of the site's styles, so it's styled
// here, in the same colours.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  const button = {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 48,
    padding: "0 24px",
    borderRadius: 999,
    fontSize: 16,
    fontWeight: 700,
    textDecoration: "none",
    cursor: "pointer",
  } as const;
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", background: "#fff8f1", color: "#3a1d19", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" }}>
        <main style={{ maxWidth: 560, padding: "96px 24px", margin: "0 auto" }} role="alert">
          {/* The logo as a plain image: nothing from the app around this page can be relied on. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO.src} alt="Blurbule" width={Math.round((72 * LOGO.width) / LOGO.height)} height={72} style={{ display: "block", margin: "0 0 40px" }} />
          <h1 style={{ margin: 0, fontWeight: 700, fontSize: 38, lineHeight: 1.1, letterSpacing: "-0.025em" }}>Blurbule didn&apos;t load</h1>
          <p style={{ margin: "16px 0 0", fontSize: 18, lineHeight: 1.55, color: "#74514a" }}>
            Something went wrong on our side. Try again, and if it keeps happening,{" "}
            {/* A full page load, like the home link below: the app around this page isn't working. */}
            <a href={`/contact?topic=bug${digest ? `&ref=${encodeURIComponent(digest)}` : ""}`} style={{ color: "#b4321b", fontWeight: 600 }}>
              tell us
            </a>
            {digest ? ". We’ll include the reference below for you" : ""}.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 32 }}>
            <button type="button" onClick={() => retry()} style={{ ...button, border: "none", background: "linear-gradient(90deg, #cf3a22, #c4155f)", color: "#fff" }}>
              Try again
            </button>
            {/* A full page load, not a client-side navigation: the app around this page isn't working. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ ...button, border: "2px solid #a3716a", background: "#fff", color: "#3a1d19" }}>
              Go to the home page
            </a>
          </div>
          {digest && <p style={{ marginTop: 24, fontSize: 14, color: "#74514a" }}>Reference: {digest}</p>}
        </main>
      </body>
    </html>
  );
}
