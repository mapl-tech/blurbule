import "server-only";
import { ORDERS_EMAIL } from "./contact";
import { SITE_URL } from "./site-url";
import { newId, run } from "./db";
import { EMAIL_LOGO_PNG_BASE64 } from "./email-logo";

// Email. The service that sends it is chosen in the environment, so it can be decided later:
//   EMAIL_PROVIDER=resend    with RESEND_API_KEY
//   EMAIL_PROVIDER=postmark  with POSTMARK_SERVER_TOKEN
//   EMAIL_PROVIDER=log       writes each message to the server log, links and all, instead of sending it
// A key on its own is enough: RESEND_API_KEY (or POSTMARK_SERVER_TOKEN) with no EMAIL_PROVIDER uses that service.
// EMAIL_FROM is the sender, on a domain the service has verified. Until there is one, Resend's own test address sends,
// which Resend delivers only to the address its account was made with. With no service set, development logs each message,
// so every flow can be followed while testing, and a live site sends nothing and logs only the subject: a server log
// must never hold a working password-reset link.
// EMAIL_ONLY_TO is for a test copy of the site: its addresses (separated by commas) are the only ones it emails, and
// everything else goes to its log. Its database holds copies of real people's accounts, who must never hear from it.

export type Message = {
  to: string;
  subject: string;
  /** Short paragraphs. The plain-text and HTML versions are both made from them. */
  paragraphs: string[];
  /**
   * The one thing to do: a button in the HTML version, a line of its own in the plain text. `lead` is a line just
   * before it, saying why.
   */
  action?: { label: string; url: string; lead?: string };
  /**
   * Things to read, after the paragraphs: each a title with a line about it (the newsletter's contents). The title is a
   * link when there's somewhere to go.
   */
  items?: { title: string; text?: string; url?: string }[];
  /** Short lines after the button, each with a link of its own, such as the newsletter's "Tell a friend". */
  closing?: { text: string; link: { label: string; url: string } }[];
  /**
   * A soft box at the very end of the message, with a heading, a line and a button of its own: the newsletter's "Invite
   * a friend" (lib/invite.ts).
   */
  invite?: { heading: string; text: string; label: string; url: string };
  /** Small print under the message, such as why it was sent. */
  footnote?: string;
  replyTo?: string;
  /** About an order, a payment, a booking or a refund: sent from ORDERS_EMAIL (see sender). */
  orders?: boolean;
  /**
   * For mail someone signed up to: the page that unsubscribes them, linked under the message, and the address a mail
   * app's own Unsubscribe button posts to (List-Unsubscribe, one click, RFC 8058).
   */
  unsubscribe?: { page: string; oneClick: string };
  /**
   * The sale or session it's about (a payment's or a booking's id), so its case file lists it. Without one, it's taken
   * from the button's link when that opens a session or a payment.
   */
  ref?: string;
  /** The reminder it is (lib/reminders.ts), kept with its copy as evidence. */
  reminder?: string;
};

const REF_IN_LINK = /\/(?:sessions|payments|checkout)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/**
 * The key in a one-use link (confirming an address, a new password, approving a big change, the newsletter). The links
 * themselves are kept only hashed (email_tokens, confirmations), so the copy in email_log keeps the words, not the key.
 */
const LINK_KEY = /(\/(?:verify-email|reset-password)\/|[?&]token=)[A-Za-z0-9_-]{16,}/g;
const withoutLinkKeys = (text: string) => text.replace(LINK_KEY, "$1…");

export function emailProvider(): "resend" | "postmark" | "log" | null {
  const p = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  if ((p === "resend" || !p) && process.env.RESEND_API_KEY) return "resend";
  if ((p === "postmark" || !p) && process.env.POSTMARK_SERVER_TOKEN) return "postmark";
  if (p === "log" || process.env.NODE_ENV !== "production") return "log";
  return null;
}

/**
 * Addresses no email can reach: the sample accounts (@makemeup.test) and the other names kept for examples and tests
 * (.test, .example, .invalid, .localhost, example.com, .net and .org). Emails to them go to the server log, never to the
 * email service: it would count each one as a bounce, and too many bounces get a sending account suspended.
 */
const NOWHERE = /@(?:[^@\s]+\.)?(?:test|example|invalid|localhost)$|@example\.(?:com|net|org)$/i;
export const unreachable = (to: string) => NOWHERE.test(to.trim());

/** On a test copy (EMAIL_ONLY_TO set), an address it mustn't email: anyone not on that list. */
const ONLY_TO = new Set((process.env.EMAIL_ONLY_TO ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean));
const heldBack = (to: string) => ONLY_TO.size > 0 && !ONLY_TO.has(to.trim().toLowerCase());

/** The service an email to `to` goes through: the server log for an address no email can reach, or one held back. */
const providerFor = (to: string) => (unreachable(to) || heldBack(to) ? "log" : emailProvider());

/**
 * Who emails come from: EMAIL_FROM, or before a domain is set up, Resend's test sender. Emails about an order, a payment,
 * a booking or a refund come from ORDERS_EMAIL under the same name, when it's on EMAIL_FROM's domain, so the domain
 * the email service has verified covers it too.
 */
function sender(provider: "resend" | "postmark", orders = false) {
  const from = process.env.EMAIL_FROM?.trim();
  const domain = (address: string) => address.match(/@([^>\s]+)/)?.[1]?.toLowerCase();
  if (orders && from && domain(from) && domain(from) === domain(ORDERS_EMAIL)) {
    const name = from.includes("<") ? from.slice(0, from.indexOf("<")).trim() : "";
    return `${name || "Blurbule"} <${ORDERS_EMAIL}>`;
  }
  return from || (provider === "resend" ? "Blurbule <onboarding@resend.dev>" : "Blurbule <hello@blurbule.com>");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function toText(m: Message) {
  const parts = [...m.paragraphs];
  for (const i of m.items ?? []) parts.push([i.title, i.text, i.url].filter(Boolean).join("\n"));
  if (m.action?.lead) parts.push(m.action.lead);
  if (m.action) parts.push(`${m.action.label}: ${m.action.url}`);
  for (const c of m.closing ?? []) parts.push(`${c.text} ${c.link.label}: ${c.link.url}`);
  if (m.invite) parts.push(`${m.invite.heading}\n${m.invite.text}\n${m.invite.label}: ${m.invite.url}`);
  if (m.footnote) parts.push(m.footnote);
  if (m.unsubscribe) parts.push(`Unsubscribe: ${m.unsubscribe.page}`);
  return `${parts.join("\n\n")}\n\nBlurbule\n`;
}

/** The mail headers that let a mail app offer its own one-click Unsubscribe. */
function listHeaders(m: Message): Record<string, string> | undefined {
  if (!m.unsubscribe) return undefined;
  return { "List-Unsubscribe": `<${m.unsubscribe.oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

/** The logo's id inside an email, for its <img src="cid:…"> (the attachment sendEmail adds). */
const LOGO_CID = "blurbule-logo";

/**
 * A plain, single-column message in the site's colours that reads well in any mail app, with or without images. The
 * logo is the image sent inside the email (`inline`, as sendEmail sends it), or the one on the site (`link`, for a
 * preview shown on the site, such as the admin's newsletter preview).
 */
export function renderEmailHtml(m: Message, logo: "inline" | "link" = "link") {
  // A paragraph's own line breaks stay (a receipt's lines, a credit note's), as they do in the plain-text copy.
  const paragraphs = m.paragraphs
    .map((t) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#3a1d19">${esc(t).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const items = (m.items ?? [])
    .map(
      (i) =>
        `<div style="margin:0 0 20px;padding:0 0 20px;border-bottom:1px solid #fbdccf">` +
        (i.url
          ? `<a href="${esc(i.url)}" style="font-size:18px;line-height:1.35;font-weight:700;color:#b4321b;text-decoration:none">${esc(i.title)}</a>`
          : `<p style="margin:0;font-size:18px;line-height:1.35;font-weight:700;color:#3a1d19">${esc(i.title)}</p>`) +
        (i.text ? `<p style="margin:6px 0 0;font-size:15px;line-height:1.55;color:#3a1d19">${esc(i.text)}</p>` : "") +
        `</div>`,
    )
    .join("");
  const action = m.action
    ? (m.action.lead ? `<p style="margin:0 0 12px;font-size:16px;line-height:1.55;color:#3a1d19">${esc(m.action.lead)}</p>` : "") +
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="border-radius:999px;background:#b4321b">` +
      `<a href="${esc(m.action.url)}" style="display:inline-block;padding:14px 24px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px">${esc(m.action.label)}</a>` +
      `</td></tr></table>` +
      `<p style="margin:0 0 24px;font-size:13px;line-height:1.5;color:#74514a">If the button doesn’t work, copy this link into your browser:<br>` +
      `<a href="${esc(m.action.url)}" style="color:#b4321b;word-break:break-all">${esc(m.action.url)}</a></p>`
    : "";
  const closing = (m.closing ?? [])
    .map(
      (c, n) =>
        `<p style="margin:0 0 ${n === (m.closing?.length ?? 0) - 1 ? 24 : 12}px;${n === 0 ? "padding-top:20px;border-top:1px solid #fbdccf;" : ""}font-size:15px;line-height:1.55;color:#3a1d19">` +
        `${esc(c.text)} <a href="${esc(c.link.url)}" style="font-weight:700;color:#b4321b">${esc(c.link.label)}</a></p>`,
    )
    .join("");
  // The invite box: peach, inside the card, after everything else, with its own button (outlined, so the message's own
  // button stays the one main action).
  const invite = m.invite
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#ffe6dc;border-radius:16px"><tr><td style="padding:20px 20px 22px">` +
      `<p style="margin:0;font-size:17px;line-height:1.35;font-weight:700;color:#3a1d19">${esc(m.invite.heading)}</p>` +
      `<p style="margin:6px 0 14px;font-size:15px;line-height:1.5;color:#3a1d19">${esc(m.invite.text)}</p>` +
      `<a href="${esc(m.invite.url)}" style="display:inline-block;padding:10px 20px;border:2px solid #b4321b;border-radius:999px;background:#ffffff;font-size:15px;font-weight:700;line-height:1.3;color:#b4321b;text-decoration:none">${esc(m.invite.label)}</a>` +
      `</td></tr></table>`
    : "";
  const small = `max-width:560px;margin:16px auto 0;font-family:${FONT};font-size:12px;line-height:1.5;color:#80605a;text-align:left`;
  const footnote =
    (m.footnote ? `<p style="${small}">${esc(m.footnote)}</p>` : "") +
    // Every newsletter ends with an Unsubscribe button (the user, 2026-12-13), besides the mail app's own (listHeaders).
    (m.unsubscribe
      ? `<p style="${small};margin-top:12px"><a href="${esc(m.unsubscribe.page)}" style="display:inline-block;padding:8px 18px;border:1px solid #d9b8ae;border-radius:999px;background:#ffffff;font-size:13px;font-weight:600;line-height:1.4;color:#74514a;text-decoration:none">Unsubscribe</a></p>`
      : "");
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:#fff8f1">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff8f1"><tr><td align="center" style="padding:32px 16px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #fbdccf;border-radius:24px">` +
    `<tr><td style="padding:32px 32px 8px;font-family:${FONT};text-align:left">` +
    // The logo, the bee over the name, as a PNG (mail apps don't show SVG). Sent inside the email, as an address on
    // this computer or on the locked site can't be reached by a mail app (the user, 2026-12-15). Where a mail app holds
    // images back, its alt text shows instead, styled as the name.
    `<img src="${logo === "inline" ? `cid:${LOGO_CID}` : `${SITE_URL}/icons/email-logo.png`}" width="94" height="64" alt="Blurbule" style="display:block;border:0;outline:none;margin:0 0 28px;width:94px;height:64px;font-family:${FONT};font-size:24px;font-weight:700;line-height:64px;color:#3a1d19">` +
    paragraphs +
    items +
    action +
    closing +
    invite +
    `</td></tr></table>${footnote}</td></tr></table></body></html>`
  );
}

/**
 * Sends one email, and keeps a copy of what it said (email_log; the user, 2026-12-12: "so everything is captured"), except
 * the newsletter: with the email service's own id for it, so it can be looked up there too, and the reminder it is, if it
 * is one. Returns false when the service turned it down; the reason goes to the server log.
 */
export async function sendEmail(m: Message): Promise<boolean> {
  const { ok, id } = await deliver(m);
  if (!m.unsubscribe) {
    try {
      const provider = providerFor(m.to);
      await run(
        `INSERT INTO email_log (id, to_email, user_id, subject, body, status, provider, ref_id, reminder_id, provider_id)
         VALUES (?, ?, (SELECT id FROM users WHERE email = ?), ?, ?, ?, ?, ?, ?, ?)`,
        newId(), m.to, m.to, m.subject, withoutLinkKeys(toText(m)).slice(0, 8000), !provider ? "not_sent" : ok ? "sent" : "failed", provider || null,
        m.ref ?? REF_IN_LINK.exec(m.action?.url ?? "")?.[1] ?? null, m.reminder ?? null, id ?? null,
      );
    } catch (err) {
      console.error("[email] Couldn't keep a copy of the email.", err);
    }
  }
  return ok;
}

/** The email service's own id for a message it took (Resend's "id", Postmark's "MessageID"), from its answer. */
async function serviceId(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { id?: unknown; MessageID?: unknown };
    const id = body.id ?? body.MessageID;
    return typeof id === "string" ? id.slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}

async function deliver(m: Message): Promise<{ ok: boolean; id?: string }> {
  const text = toText(m);
  const provider = providerFor(m.to);
  if (provider === "log") {
    const why = unreachable(m.to)
      ? "Not sent: no email can reach this address (a sample account, say)."
      : heldBack(m.to)
        ? "Not sent: this copy of the site emails only the addresses in EMAIL_ONLY_TO."
        : "No email service is set up yet (EMAIL_PROVIDER), so this wasn't sent.";
    console.info(`\n[email] ${why}\nTo: ${m.to}\nSubject: ${m.subject}\n\n${text}`);
    return { ok: true };
  }
  if (!provider) {
    console.warn(`[email] Not sent, as no email service is set up (EMAIL_PROVIDER): "${m.subject}"`);
    return { ok: false };
  }
  // A busy or briefly broken email service, or a dropped connection, gets two more tries, a moment apart (the user,
  // 2026-12-31: "make sure any emails sent to someone's email that they actually receive it"). Resend is given one key
  // for all three (Idempotency-Key), so a try that did go through is never sent twice. Postmark has no such key, so only
  // its clear "not sent" answers (429, 5xx) are tried again, never a timeout.
  const once = newId();
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, attempt === 1 ? 1000 : 3000));
    const tried = await tryDeliver(m, provider, text, once);
    if (tried.ok) return tried;
    if (!tried.again || (provider === "postmark" && tried.thrown)) break;
  }
  return { ok: false };
}

/** One try at handing an email to the service: whether it took it, and whether trying again could help. */
async function tryDeliver(m: Message, provider: "resend" | "postmark", text: string, once: string): Promise<{ ok: boolean; id?: string; again?: boolean; thrown?: boolean }> {
  try {
    const res =
      provider === "resend"
        ? await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": once },
            body: JSON.stringify({
              from: sender(provider, m.orders),
              to: [m.to],
              subject: m.subject,
              text,
              html: renderEmailHtml(m, "inline"),
              reply_to: m.replyTo,
              headers: listHeaders(m),
              // The logo, shown in the message by its content id (Resend: a bare id, the HTML says "cid:" before it).
              attachments: [{ filename: "blurbule-logo.png", content: EMAIL_LOGO_PNG_BASE64, content_type: "image/png", content_id: LOGO_CID }],
            }),
            signal: AbortSignal.timeout(15_000),
          })
        : await fetch("https://api.postmarkapp.com/email", {
            method: "POST",
            headers: { "X-Postmark-Server-Token": process.env.POSTMARK_SERVER_TOKEN!, Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({
              From: sender(provider, m.orders),
              To: m.to,
              Subject: m.subject,
              TextBody: text,
              HtmlBody: renderEmailHtml(m, "inline"),
              // The logo, shown in the message by its content id (Postmark's own example writes it with "cid:").
              Attachments: [{ Name: "blurbule-logo.png", Content: EMAIL_LOGO_PNG_BASE64, ContentType: "image/png", ContentID: `cid:${LOGO_CID}` }],
              ReplyTo: m.replyTo,
              Headers: Object.entries(listHeaders(m) ?? {}).map(([Name, Value]) => ({ Name, Value })),
              // Newsletters go on Postmark's broadcast stream, as its terms require; everything else is transactional.
              MessageStream: m.unsubscribe ? process.env.POSTMARK_BROADCAST_STREAM || "broadcast" : "outbound",
            }),
            signal: AbortSignal.timeout(15_000),
          });
    if (res.ok) return { ok: true, id: await serviceId(res) };
    console.error(`[email] ${provider} didn't send "${m.subject}": ${res.status} ${(await res.text()).slice(0, 300)}`);
    return { ok: false, again: res.status === 429 || res.status >= 500 };
  } catch (err) {
    console.error(`[email] ${provider} didn't send "${m.subject}":`, err);
    return { ok: false, again: true, thrown: true };
  }
}
