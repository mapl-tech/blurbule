import "server-only";
import { createVerify } from "node:crypto";
import { all, one, run, nowIso } from "./db";
import { isOurProfile, isReturned, transferStatus, WISE_LIVE, WISE_SANDBOX } from "./wise";
import { noteReturned, settleState, type Payout } from "./payouts";
import { mailTeamAlert } from "./mails";
import { timeUp } from "./job-runs";

// Wise → Blurbule, at /api/wise/webhook (the user, 2026-12-19, #5: "put back what came back, with a note"). Two
// subscriptions on Blurbule's Wise profile, version 4.0.0 (Wise's docs, read 2026-12-19):
//   transfers#refund        what came back of a transfer Wise refunded (data.resource.refund_amount, in the currency
//                           it was sent from): a payout a bank sent back puts back only that (payouts.noteReturned).
//   transfers#state-change  a transfer's new state: a payout paid out or sent back is seen as it happens, not at the
//                           next hourly check (payouts.followSent, which goes on as before).
// Each is signed by Wise (X-Signature-SHA256: RSA with SHA-256 over the body, in base64), kept once (X-Delivery-Id) and
// acted on at once; one that fails is tried again by the scheduled jobs (processWiseEvents).

/** Wise's public keys for its webhooks (Wise's docs, "Event handling", read 2026-12-19). */
const WISE_KEYS = {
  live: `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvO8vXV+JksBzZAY6GhSO
XdoTCfhXaaiZ+qAbtaDBiu2AGkGVpmEygFmWP4Li9m5+Ni85BhVvZOodM9epgW3F
bA5Q1SexvAF1PPjX4JpMstak/QhAgl1qMSqEevL8cmUeTgcMuVWCJmlge9h7B1CS
D4rtlimGZozG39rUBDg6Qt2K+P4wBfLblL0k4C4YUdLnpGYEDIth+i8XsRpFlogx
CAFyH9+knYsDbR43UJ9shtc42Ybd40Afihj8KnYKXzchyQ42aC8aZ/h5hyZ28yVy
Oj3Vos0VdBIs/gAyJ/4yyQFCXYte64I7ssrlbGRaco4nKF3HmaNhxwyKyJafz19e
HwIDAQAB
-----END PUBLIC KEY-----`,
  sandbox: `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwpb91cEYuyJNQepZAVfP
ZIlPZfNUefH+n6w9SW3fykqKu938cR7WadQv87oF2VuT+fDt7kqeRziTmPSUhqPU
ys/V2Q1rlfJuXbE+Gga37t7zwd0egQ+KyOEHQOpcTwKmtZ81ieGHynAQzsn1We3j
wt760MsCPJ7GMT141ByQM+yW1Bx+4SG3IGjXWyqOWrcXsxAvIXkpUD/jK/L958Cg
nZEgz0BSEh0QxYLITnW1lLokSx/dTianWPFEhMC9BgijempgNXHNfcVirg1lPSyg
z7KqoKUN0oHqWLr2U1A+7kqrl6O2nx3CKs1bj1hToT1+p4kcMoHXA7kA+VBLUpEs
VwIDAQAB
-----END PUBLIC KEY-----`,
};

/**
 * The key Wise's events are checked with: WISE_WEBHOOK_PUBLIC_KEY when it's set (the test copy signs its own), else
 * Wise's own for the account in use. None before Wise is set up: the address answers 404.
 */
export function wiseWebhookKey(): string | null {
  const own = process.env.WISE_WEBHOOK_PUBLIC_KEY?.trim();
  if (own) return own.replace(/\\n/g, "\n");
  if (!WISE_LIVE) return null;
  return WISE_SANDBOX ? WISE_KEYS.sandbox : WISE_KEYS.live;
}

/** Whether `body` is signed by Wise: `signature` is its X-Signature-SHA256 header. */
export function signedByWise(body: string, signature: string | null, key: string) {
  if (!signature) return false;
  try {
    return createVerify("RSA-SHA256").update(body).verify(key, signature, "base64");
  } catch {
    return false;
  }
}

type WiseEvent = {
  event_type?: string;
  sent_at?: string;
  data?: {
    resource?: { id?: number | string; profile_id?: number | string; refund_amount?: number | string; refund_currency?: string; current_state?: string };
    current_state?: string;
    occurred_at?: string;
  };
};

/** Kept once, by Wise's delivery id (retries share it). False when it was kept before. */
export async function keepWiseEvent(deliveryId: string, event: WiseEvent, body: string) {
  return (
    Number(
      (await run(
        "INSERT INTO wise_events (delivery_id, event_type, transfer_id, body, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (delivery_id) DO NOTHING",
        deliveryId.slice(0, 200), String(event.event_type ?? "").slice(0, 100), event.data?.resource?.id != null ? String(event.data.resource.id) : null, body, nowIso(),
      )).changes,
    ) > 0
  );
}

/** One event acted on. True when it's done with; false when it's to be tried again (Wise isn't there yet). */
async function actOn(event: WiseEvent): Promise<boolean> {
  const r = event.data?.resource;
  if (r?.id == null || !isOurProfile(r.profile_id)) return true;
  const transferId = String(r.id);
  if (event.event_type === "transfers#refund") {
    return (await noteReturned(transferId, Number(r.refund_amount), String(r.refund_currency ?? ""))) === "done";
  }
  if (event.event_type === "transfers#state-change") {
    const p = await one<Payout>("SELECT * FROM payouts WHERE wise_transfer_id = ?", transferId);
    if (!p) return true;
    // A state that says it came back is a fact, whatever it's become since (cancelled, refunded); any other is read again
    // from Wise, as events can come out of order.
    const said = event.data?.current_state ?? r.current_state ?? "";
    await settleState(p, isReturned(said) && said !== "cancelled" ? said : await transferStatus(transferId));
    return true;
  }
  return true;
}

/** Tries before our team is told and it's given up: a day of the scheduled jobs, every 5 minutes. */
const WISE_EVENT_TRIES = 288;

/**
 * Wise's events not acted on yet: `deliveryId`'s at once (the webhook), or by the scheduled jobs, those waiting a minute
 * or more (not one the webhook is acting on that minute), oldest first.
 */
export async function processWiseEvents(deliveryId?: string) {
  const rows = await all<{ delivery_id: string; body: string; attempts: number }>(
    deliveryId
      ? "SELECT delivery_id, body, attempts FROM wise_events WHERE delivery_id = ? AND done_at IS NULL"
      : "SELECT delivery_id, body, attempts FROM wise_events WHERE done_at IS NULL AND received_at < ? ORDER BY received_at LIMIT 20",
    deliveryId ?? new Date(Date.now() - 60_000).toISOString(),
  );
  for (const row of rows) {
    if (!deliveryId && timeUp()) break;
    let done = false;
    let why = "Wise doesn’t show it as sent back yet";
    try {
      done = await actOn(JSON.parse(row.body) as WiseEvent);
    } catch (err) {
      why = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      console.error(`[wise] Couldn't act on Wise event ${row.delivery_id}; trying again later.`, err);
    }
    if (done) {
      await run("UPDATE wise_events SET done_at = ? WHERE delivery_id = ? AND done_at IS NULL", nowIso(), row.delivery_id);
      continue;
    }
    const tries = row.attempts + 1;
    const giveUp = tries >= WISE_EVENT_TRIES;
    await run(
      "UPDATE wise_events SET attempts = ?, last_error = ?, done_at = CASE WHEN ? THEN ? ELSE done_at END WHERE delivery_id = ?",
      tries, why, giveUp ? 1 : 0, nowIso(), row.delivery_id,
    );
    if (giveUp) {
      await mailTeamAlert(
        "A message from Wise couldn’t be acted on",
        [`A message from Wise about a payout (${row.delivery_id}) has been tried for a day: ${why}. Check the payout at Wise and on the Payouts tab.`],
        "/admin/payments?show=attention#payouts",
        "orders",
      ).catch(() => {});
    }
  }
}
