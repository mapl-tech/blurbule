import "server-only";
import { randomUUID } from "node:crypto";

// ---------------------------------------------------------------------------------------------
// Wise: how artists are paid (the user, 2026-12-12). Learners' money reaches Blurbule's Wise USD balance from Stripe's
// payouts, and each artist's share is sent from that balance to their US account details by Wise's API: a recipient
// (their account), a quote (for a fixed amount from Blurbule, so Wise's fee comes off what they receive), a transfer,
// then paid from the balance.
//
// Live when WISE_API_TOKEN and WISE_PROFILE_ID are set (a personal API token; Wise's "Payment Approvals" must stay off,
// or transfers made by the API wait for someone to approve them). WISE_ENV=live uses the real Wise; anything else, the
// sandbox. Without a token it's a stand-in that answers as Wise would and moves no money, like the test card form.
// ---------------------------------------------------------------------------------------------

const TOKEN = process.env.WISE_API_TOKEN?.trim() || "";
const PROFILE = process.env.WISE_PROFILE_ID?.trim() || "";
export const WISE_LIVE = !!(TOKEN && PROFILE);
export const WISE_SANDBOX = WISE_LIVE && process.env.WISE_ENV !== "live";
// The API version goes in the path (Wise's docs, read 2026-12-12: 2026Q4).
const BASE =
  process.env.WISE_API_BASE?.trim() || (process.env.WISE_ENV === "live" ? "https://api.wise.com/2026Q4" : "https://api.wise-sandbox.com/2026Q4");

/** Wise's fee for sending dollars to a US account, which the stand-in charges: the last published figure, $1.13. */
export const TEST_WISE_FEE_CENTS = 113;

export class WiseError extends Error {
  constructor(
    message: string,
    /** Wise's own error code, when it gave one (e.g. "balance.insufficient-funds"). */
    readonly code?: string,
    /** Our side's fault or a passing one (worth trying again), not something wrong with the artist's details. */
    readonly retry = true,
  ) {
    super(message);
  }
}

async function call<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new WiseError(`Wise couldn't be reached (${(err as Error).message}).`);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const errors = (data as { errors?: { code?: string; message?: string }[] } | null)?.errors;
    const first = errors?.[0];
    // 4xx other than rate limits and auth: the request itself was refused (bad details, say). Not worth repeating as is.
    const retry = res.status >= 500 || res.status === 429 || res.status === 401 || res.status === 403;
    throw new WiseError(first?.message || `Wise answered ${res.status}.`, first?.code, retry);
  }
  return data as T;
}

export type UsAccount = {
  holderName: string;
  routingNumber: string;
  accountNumber: string;
  accountType: "checking" | "savings";
  country: string;
  state?: string | null;
  city: string;
  street: string;
  postCode: string;
};

/** Makes a Wise recipient for an artist's US account details: its id, which payouts are sent to. */
export async function createRecipient(a: UsAccount): Promise<string> {
  // The stand-in: an account number ending 000 makes an account Wise refuses payouts to, and one ending 111 an account
  // whose bank sends them back, so both can be tried in test mode.
  if (!WISE_LIVE) {
    const end = a.accountNumber.slice(-3);
    return `test-rcp-${end === "000" ? "refused-" : end === "111" ? "bounces-" : ""}${randomUUID().slice(0, 8)}`;
  }
  const made = await call<{ id: number | string }>("POST", "/accounts", {
    currency: "USD",
    type: "aba",
    profile: Number(PROFILE) || PROFILE,
    ownedByCustomer: false,
    accountHolderName: a.holderName,
    details: {
      legalType: "PRIVATE",
      abartn: a.routingNumber,
      accountNumber: a.accountNumber,
      accountType: a.accountType === "savings" ? "SAVINGS" : "CHECKING",
      address: {
        country: a.country,
        ...(a.state ? { state: a.state } : {}),
        city: a.city,
        firstLine: a.street,
        postCode: a.postCode,
      },
    },
  });
  return String(made.id);
}

export type SentPayout = {
  quoteId: string;
  transferId: string;
  /** Wise's fee, which comes off what the artist receives. */
  feeCents: number;
  receivedCents: number;
  status: TransferStatus;
};

/** Wise's transfer states, and what they mean for a payout. */
export type TransferStatus =
  | "incoming_payment_waiting"
  | "incoming_payment_initiated"
  | "processing"
  | "funds_converted"
  | "outgoing_payment_sent"
  | "cancelled"
  | "funds_refunded"
  | "bounced_back"
  | "charged_back"
  | "unknown";

/** Paid out: Wise has sent it to their bank. Final, unless the bank returns it (bounced_back). */
export const isPaidOut = (s: string) => s === "outgoing_payment_sent";
/** Didn't reach them, and the money is back in Blurbule's balance (or never left it). */
export const isReturned = (s: string) => s === "cancelled" || s === "funds_refunded" || s === "bounced_back" || s === "charged_back";

const toCents = (amount: number) => Math.round(amount * 100);

/**
 * Sends `cents` from Blurbule's Wise balance to a recipient: a quote for exactly that amount (so Wise's fee comes off
 * what they receive), a transfer, then paid from the balance. `customerTxId` makes it safe to repeat: Wise treats a
 * second transfer with the same id as the first. `reference` shows on their bank statement (10 characters at most).
 * Throws WiseError when it couldn't be sent; nothing has left the balance then.
 */
export async function sendPayout(input: {
  recipientId: string;
  cents: number;
  customerTxId: string;
  reference: string;
  /** Called once Wise has the transfer and before it's paid for: false stops it there (WiseError "payout.held"). */
  beforeFunding?: (transferId: string) => boolean | Promise<boolean>;
}): Promise<SentPayout> {
  if (!WISE_LIVE) {
    if (input.cents <= TEST_WISE_FEE_CENTS) throw new WiseError("The amount is smaller than Wise's fee.", "amount.too-small", false);
    if (input.recipientId.startsWith("test-rcp-refused-")) throw new WiseError("The recipient's bank details aren't valid.", "recipient.invalid", false);
    // A stand-in transfer not paid for yet is "test-tr-unfunded-…", as Wise's would be waiting for its payment.
    if (input.beforeFunding && !await input.beforeFunding(`test-tr-unfunded-${input.customerTxId.slice(0, 8)}`)) throw held();
    return {
      quoteId: `test-quote-${input.customerTxId.slice(0, 8)}`,
      transferId: `test-tr-${input.recipientId.startsWith("test-rcp-bounces-") ? "bounce-" : ""}${input.customerTxId.slice(0, 8)}`,
      feeCents: TEST_WISE_FEE_CENTS,
      receivedCents: input.cents - TEST_WISE_FEE_CENTS,
      status: "outgoing_payment_sent",
    };
  }
  type Option = {
    payIn: string;
    payOut: string;
    disabled?: boolean;
    sourceAmount: number;
    targetAmount: number;
    fee?: { total?: number };
  };
  const quote = await call<{ id: string; paymentOptions?: Option[] }>("POST", `/profiles/${PROFILE}/quotes`, {
    sourceCurrency: "USD",
    targetCurrency: "USD",
    sourceAmount: input.cents / 100,
    targetAccount: Number(input.recipientId) || input.recipientId,
    payOut: "BANK_TRANSFER",
    preferredPayIn: "BALANCE",
  });
  const option = quote.paymentOptions?.find((o) => o.payIn === "BALANCE" && !o.disabled);
  if (!option) throw new WiseError("Wise can't pay this from the balance just now.", "quote.no-balance-option");
  const transfer = await call<{ id: number | string; status: TransferStatus }>("POST", "/transfers", {
    targetAccount: Number(input.recipientId) || input.recipientId,
    quoteUuid: quote.id,
    customerTransactionId: input.customerTxId,
    details: { reference: input.reference.replace(/[^a-zA-Z0-9 -]/g, "").slice(0, 10) },
  });
  if (input.beforeFunding && !await input.beforeFunding(String(transfer.id))) throw held();
  const funded = await call<{ status: "CREATED" | "COMPLETED" | "REJECTED"; errorCode?: string | null }>(
    "POST",
    `/profiles/${PROFILE}/transfers/${transfer.id}/payments`,
    { type: "BALANCE" },
  );
  // "payment.exists": this transfer was paid already (a repeat after a timeout): as good as paid now.
  if (funded.status === "REJECTED" && funded.errorCode !== "payment.exists") {
    throw new WiseError(
      funded.errorCode === "balance.insufficient-funds" ? "There isn't enough in Blurbule's Wise balance." : `Wise didn't pay it (${funded.errorCode ?? "rejected"}).`,
      funded.errorCode ?? "rejected",
    );
  }
  const feeCents = toCents(option.fee?.total ?? option.sourceAmount - option.targetAmount);
  return {
    quoteId: quote.id,
    transferId: String(transfer.id),
    feeCents,
    receivedCents: toCents(option.targetAmount),
    status: transfer.status ?? "processing",
  };
}

/** Stopped before it was paid for: nothing left the balance, and it can be cancelled (cancelTransfer). */
const held = () => new WiseError("It was stopped before it was paid for.", "payout.held");

/**
 * Asks Wise to cancel a transfer, so its money never leaves Blurbule's balance. Wise allows that only while the
 * transfer is waiting to be paid for (Wise's docs, read 2026-12-13: "incoming_payment_waiting"; once it's paid for, a
 * 409, transfer.cancellation.not.allowed), and nothing can pull one back once it's reached their bank. Ours are paid
 * for as they're made, so only one stopped before that (sendPayout's beforeFunding) can be cancelled. True when it's
 * cancelled; false when Wise won't. Throws when Wise couldn't be reached.
 */
export async function cancelTransfer(transferId: string): Promise<boolean> {
  if (!WISE_LIVE || transferId.startsWith("test-")) return transferId.startsWith("test-tr-unfunded-");
  try {
    const t = await call<{ status?: TransferStatus } | null>("PUT", `/transfers/${transferId}/cancel`);
    return !t?.status || t.status === "cancelled";
  } catch (err) {
    if (err instanceof WiseError && !err.retry) return false;
    throw err;
  }
}

/** A transfer's state now, to follow a payout until Wise has paid it out. */
export async function transferStatus(transferId: string): Promise<TransferStatus> {
  if (transferId.startsWith("test-tr-bounce-")) return "bounced_back";
  if (transferId.startsWith("test-tr-unfunded-")) return "incoming_payment_waiting";
  if (!WISE_LIVE || transferId.startsWith("test-")) return "outgoing_payment_sent";
  const t = await call<{ status: TransferStatus }>("GET", `/transfers/${transferId}`);
  return t.status ?? "unknown";
}
