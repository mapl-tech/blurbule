"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { refresh } from "@/lib/refresh";
import { z } from "zod";
import { DateTime } from "luxon";
import { adminZone, zoneAbbr } from "@/lib/zones";
import { requireUser } from "@/lib/auth";
import { logAdmin } from "@/lib/admin-log";
import { nowIso, one, parseJson, run } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { noteAttempt, recentAttempts } from "@/lib/limits";
import {
  AUDIENCE_LABEL,
  buildIssue,
  confirmMessage,
  confirmSubscription,
  isAudience,
  issueEmpty,
  issueMonth,
  newsletterTick,
  refreshIssue,
  requestSubscription,
  unsubscribe,
  type Audience,
  type IssueItem,
  type IssueRow,
} from "@/lib/newsletter";
import { clientIp, siteOrigin } from "@/lib/site";
import { isSampleEmail, ON_PUBLIC_ADDRESS, SAMPLE_EMAIL_ERROR } from "@/lib/site-url";
import { asTyped, formFields } from "@/lib/form-text";

export type SubscribeState = { error?: string; done?: boolean } | undefined;

const email = z.string().trim().toLowerCase().max(254, "That address is too long.").email("Enter a full email address, like name@example.com.");

/**
 * Asks for the newsletter: a confirmation email goes out, and nothing more is sent until they confirm from it. The
 * answer is the same whether or not the address is already on the list. Bots fill the hidden field; a visitor can try
 * 10 times an hour, and one address gets 3 confirmation emails a day.
 */
export async function subscribeToNewsletter(_prev: SubscribeState, formData: FormData): Promise<SubscribeState> {
  if (String(formData.get("website") ?? "")) return { done: true };
  const parsed = email.safeParse(formData.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const address = parsed.data;
  if (ON_PUBLIC_ADDRESS && isSampleEmail(address)) return { error: SAMPLE_EMAIL_ERROR };
  const ip = await clientIp();
  if (await recentAttempts(`newsletter-ip:${ip}`, 60) >= 10 || await recentAttempts(`newsletter:${address}`, 24 * 60) >= 3) {
    return { error: "That’s a few tries in a short while. Look for our email in your inbox or spam folder, or try again tomorrow." };
  }
  await noteAttempt(`newsletter-ip:${ip}`);
  await noteAttempt(`newsletter:${address}`);
  const token = await requestSubscription(address);
  if (token) {
    const origin = await siteOrigin();
    // Sent before the page answers, not after() (best-effort on Netlify; the user, 2026-12-31).
    await sendEmail(confirmMessage(address, origin, token)).catch((err) => console.error("[email] Couldn't send the newsletter confirmation.", err));
  }
  return { done: true };
}

/** The confirmation page, as it opens in the person's browser (mail scanners open the emailed link on their own). */
export async function confirmNewsletter(token: string) {
  await confirmSubscription(token);
  redirect(`/newsletter/confirm?token=${encodeURIComponent(token)}`);
}

export async function leaveNewsletter(token: string) {
  await unsubscribe(token);
  redirect("/newsletter/unsubscribe?done=1");
}

// Someone at Blurbule looking after this month's issue. Every change goes in the activity log (the user, 2026-12-12).

const issueSchema = z.object({
  subject: z.string().trim().min(1, "Add a subject.").max(120, "Keep the subject to 120 characters."),
  intro: z.string().trim().min(1, "Add a few opening words.").max(1500, "Keep the opening to 1,500 characters."),
});

export type IssueState = { error?: string; saved?: boolean } | undefined;

export async function saveIssue(id: string, _prev: IssueState, formData: FormData): Promise<IssueState> {
  const me = await requireUser(["admin"]);
  const parsed = issueSchema.safeParse(formFields(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const changed = (await run(
    "UPDATE newsletter_issues SET subject = ?, intro = ? WHERE id = ? AND status IN ('ready','paused')",
    parsed.data.subject, parsed.data.intro, id,
  )).changes;
  if (!Number(changed)) return { error: "This issue has started sending, so it can’t be changed." };
  await logAdmin(me.id, "newsletter_edited", `Edited the newsletter issue “${parsed.data.subject}”`, { type: "issue", id });
  refresh();
  return { saved: true };
}

/**
 * Approves an issue (the user, 2026-12-13: nothing is sent "unless approved by us"): for the time suggested when it was
 * made ("planned"), straight away ("now"), or a time chosen in the admin's own time zone ("at").
 */
export async function approveIssue(id: string, when: "planned" | "now" | "at", formData?: FormData) {
  const admin = await requireUser(["admin"]);
  const issue = await one<IssueRow>("SELECT * FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  // An issue with nothing in it but the words it was made with has nothing to say yet (the page says so).
  if (!issue || issueEmpty(issue)) return;
  let at = when === "now" ? nowIso() : issue.send_at;
  if (when === "at") {
    const picked = DateTime.fromISO(String(formData?.get("at") ?? ""), { zone: adminZone(admin.timezone) });
    if (!picked.isValid) return;
    at = picked.toUTC().toJSDate().toISOString();
  }
  // A suggested time that has passed means as soon as it's approved.
  if (at < nowIso()) at = nowIso();
  const approved = (await run(
    "UPDATE newsletter_issues SET status = 'ready', send_at = ?, approved_at = ?, approved_by = ? WHERE id = ? AND status IN ('ready','paused')",
    at, nowIso(), admin.id, id,
  )).changes;
  const now = at <= nowIso();
  if (Number(approved)) {
    const zone = adminZone(admin.timezone);
    const time = `${DateTime.fromISO(at).setZone(zone).setLocale("en-US").toFormat("ccc, LLLL d 'at' h:mm a")} ${zoneAbbr(zone, at)}`;
    await logAdmin(admin.id, "newsletter_approved", `Approved the newsletter issue “${issue.subject}” to go out ${now ? "now" : time}`, { type: "issue", id });
  }
  if (now) after(() => newsletterTick());
  refresh();
}

/** Takes the approval back before it goes out: it waits for approval again. */
export async function withdrawIssue(id: string) {
  const me = await requireUser(["admin"]);
  const issue = await one<{ subject: string }>("SELECT subject FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused') AND approved_at IS NOT NULL", id);
  if (!issue) return;
  await run("UPDATE newsletter_issues SET status = 'ready', approved_at = NULL, approved_by = NULL WHERE id = ? AND status IN ('ready','paused')", id);
  await logAdmin(me.id, "newsletter_withdrawn", `Withdrew the approval for the newsletter issue “${issue.subject}”`, { type: "issue", id });
  refresh();
}

export async function refreshIssueItems(id: string) {
  const me = await requireUser(["admin"]);
  const issue = await one<{ subject: string }>("SELECT subject FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  if (!issue) return;
  await refreshIssue(id, await siteOrigin());
  await logAdmin(me.id, "newsletter_refreshed", `Added what’s new to the newsletter issue “${issue.subject}”`, { type: "issue", id });
  refresh();
}

export type BuildState = { message?: string } | undefined;

/**
 * This month's issue for a group, made by hand on any day (they're made by themselves only in the month's first week).
 * It's made even with nothing new in it, for the team's own news.
 */
export async function buildIssueNow(audience: Audience, _prev: BuildState): Promise<BuildState> {
  const me = await requireUser(["admin"]);
  if (!isAudience(audience)) return { message: "Choose a newsletter first." };
  const now = new Date();
  // One skipped this month can be made after all: the skipped one goes.
  await run("DELETE FROM newsletter_issues WHERE month = ? AND audience = ? AND status = 'skipped'", issueMonth(now), audience);
  if (await one("SELECT 1 FROM newsletter_issues WHERE month = ? AND audience = ?", issueMonth(now), audience)) {
    return { message: `This month’s ${AUDIENCE_LABEL[audience].toLowerCase()} issue is already made.` };
  }
  const issue = await buildIssue(audience, now, { anyDay: true, origin: await siteOrigin() });
  if (!issue) return { message: `This month’s ${AUDIENCE_LABEL[audience].toLowerCase()} issue is already made.` };
  await logAdmin(me.id, "newsletter_made", `Made this month’s ${AUDIENCE_LABEL[audience].toLowerCase()} newsletter issue “${issue.subject}”`, { type: "issue", id: issue.id });
  redirect(`/admin/newsletter/${issue.id}`);
}

export type IssuePartState = { error?: string; saved?: boolean } | undefined;

/** Who gets an issue besides its own group, or instead of it (the user, 2026-12-15: "or whatever i decide"). */
export async function saveIssueRecipients(id: string, _prev: IssuePartState, formData: FormData): Promise<IssuePartState> {
  const me = await requireUser(["admin"]);
  const picked = formData.getAll("to").filter(isAudience);
  if (!picked.length) return { error: "Tick at least one group." };
  const issue = await one<{ subject: string }>("SELECT subject FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  if (!issue) return { error: "This issue has started sending, so it can’t be changed." };
  const to = (["learners", "artists", "general"] as const).filter((a) => picked.includes(a));
  await run("UPDATE newsletter_issues SET send_to = ? WHERE id = ? AND status IN ('ready','paused')", to.join(","), id);
  await logAdmin(me.id, "newsletter_recipients", `Set the newsletter issue “${issue.subject}” to go to ${to.map((a) => AUDIENCE_LABEL[a]).join(", ")}`, { type: "issue", id });
  refresh();
  return { saved: true };
}

const itemSchema = z.object({
  title: z.string().trim().min(1, "Give it a title.").max(120, "Keep the title to 120 characters."),
  text: z.string().trim().max(400, "Keep the line about it to 400 characters."),
  link: z.string().trim().max(500, "That link is too long."),
});

/** The most things one issue holds, so it stays a short read. */
const MAX_ITEMS = 20;

/**
 * Our team's own news or tip in an issue (the user, 2026-12-15: "Your own news and tips"): a title, a line about it, and
 * a link to a page on Blurbule (/blog) or elsewhere (https://). It stays when what's new is collected again.
 */
export async function addIssueItem(id: string, _prev: IssuePartState, formData: FormData): Promise<IssuePartState> {
  const me = await requireUser(["admin"]);
  const parsed = itemSchema.safeParse({ title: formData.get("title") ?? "", text: asTyped(String(formData.get("text") ?? "")), link: formData.get("link") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { title, text, link } = parsed.data;
  let url: string | undefined;
  if (link) {
    if (/^\/(?!\/)/.test(link)) url = `${await siteOrigin()}${link}`;
    else {
      try {
        if (new URL(link).protocol === "https:") url = link;
      } catch {}
    }
    if (!url) return { error: "Start the link with / for a page on Blurbule, like /blog, or with https:// for another site." };
  }
  const issue = await one<IssueRow>("SELECT * FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  if (!issue) return { error: "This issue has started sending, so it can’t be changed." };
  const items = parseJson<IssueItem[]>(issue.items, []);
  if (items.length >= MAX_ITEMS) return { error: `An issue holds up to ${MAX_ITEMS} things. Remove one first.` };
  const own = items.filter((i) => i.own);
  const item: IssueItem = { title, text, ...(url ? { url } : {}), own: true };
  await run(
    "UPDATE newsletter_issues SET items = ? WHERE id = ? AND status IN ('ready','paused')",
    JSON.stringify([...own, item, ...items.filter((i) => !i.own)]), id,
  );
  await logAdmin(me.id, "newsletter_item_added", `Added “${title}” to the newsletter issue “${issue.subject}”`, { type: "issue", id });
  refresh();
  return { saved: true };
}

/** Takes one thing out of an issue. `title` makes sure it's the one that was on the page. */
export async function removeIssueItem(id: string, n: number, title: string) {
  const me = await requireUser(["admin"]);
  const issue = await one<IssueRow>("SELECT * FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  if (!issue) return;
  const items = parseJson<IssueItem[]>(issue.items, []);
  if (items[n]?.title !== title) return;
  items.splice(n, 1);
  await run("UPDATE newsletter_issues SET items = ? WHERE id = ? AND status IN ('ready','paused')", JSON.stringify(items), id);
  await logAdmin(me.id, "newsletter_item_removed", `Took “${title}” out of the newsletter issue “${issue.subject}”`, { type: "issue", id });
  refresh();
}

/**
 * Skips this month's issue for a group, before anyone approves it. It's kept as 'skipped' rather than deleted, so the
 * scheduled jobs don't make it again the same week (lib/newsletter.ts buildIssue); our team can still make it by hand.
 */
export async function deleteIssue(id: string) {
  const me = await requireUser(["admin"]);
  const issue = await one<{ subject: string; audience: Audience }>(
    "SELECT subject, audience FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused') AND approved_at IS NULL",
    id,
  );
  if (!issue) return;
  await run("UPDATE newsletter_issues SET status = 'skipped' WHERE id = ? AND status IN ('ready','paused') AND approved_at IS NULL", id);
  await logAdmin(me.id, "newsletter_skipped", `Skipped this month’s ${AUDIENCE_LABEL[issue.audience].toLowerCase()} newsletter issue “${issue.subject}” before it was approved`, { type: "issue", id });
  redirect(`/admin/newsletter${issue.audience === "learners" ? "" : `?for=${issue.audience}`}`);
}

export type DeleteSubscriberState = { error?: string } | undefined;

/**
 * Deletes one person's newsletter record (their address and dates, and what was sent to them) when they ask us to. It's
 * kept until then (the user, 2026-12-13: "keep them until they ask for deletion"). The log leaves their address out.
 */
export async function deleteSubscriber(id: string, _prev: DeleteSubscriberState, formData: FormData): Promise<DeleteSubscriberState> {
  const me = await requireUser(["admin"]);
  if (formData.get("confirm") !== "yes") return { error: "Tick the box to confirm." };
  const gone = Number((await run("DELETE FROM newsletter_subscribers WHERE id = ?", id)).changes);
  if (!gone) return { error: "This record has already been deleted." };
  await logAdmin(me.id, "newsletter_record_deleted", "Deleted a newsletter subscriber’s record (their address and dates) when they asked");
  refresh();
  return undefined;
}
