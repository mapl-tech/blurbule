import "server-only";
import { headers } from "next/headers";

/**
 * The site's address, for links that leave the page: in emails, and for the payment page to come back to. SITE_URL
 * when it's set (it should be in production, so links never depend on what a request claims); otherwise the address
 * this request came in on.
 */
export async function siteOrigin() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`;
}

/** The visitor's IP address as the proxy in front of the app reports it; "local" when there's none, as in development. */
export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}
