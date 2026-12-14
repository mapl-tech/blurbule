"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { z } from "zod";
import { DateTime } from "luxon";
import { adminZone, zoneAbbr } from "@/lib/zones";
import { requireUser } from "@/lib/auth";
import { logAdmin } from "@/lib/admin-log";
import { nowIso, one, run } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { noteAttempt, recentAttempts } from "@/lib/limits";
import {
  buildIssue,
  confirmMessage,
  confirmSubscription,
  newsletterTick,
  refreshIssue,
  requestSubscription,
  unsubscribe,
} from "@/lib/newsletter";
import { clientIp, siteOrigin } from "@/lib/site";
import { isSampleEmail, ON_PUBLIC_ADDRESS, SAMPLE_EMAIL_ERROR } from "@/lib/site-url";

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
    return { error: "That's a few tries in a short while. Look for our email in your inbox or spam folder, or try again tomorrow." };
  }
  await noteAttempt(`newsletter-ip:${ip}`);
  await noteAttempt(`newsletter:${address}`);
  const token = await requestSubscription(address);
  if (token) {
    const origin = await siteOrigin();
    after(() => sendEmail(confirmMessage(address, origin, token)));
  }
  return { done: true };
}

/** The button on the confirmation page (not the emailed link itself, which mail scanners open on their own). */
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
  const parsed = issueSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const changed = (await run(
    "UPDATE newsletter_issues SET subject = ?, intro = ? WHERE id = ? AND status IN ('ready','paused')",
    parsed.data.subject, parsed.data.intro, id,
  )).changes;
  if (!Number(changed)) return { error: "This issue has started sending, so it can't be changed." };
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
  const issue = await one<{ send_at: string; subject: string }>("SELECT send_at, subject FROM newsletter_issues WHERE id = ? AND status IN ('ready','paused')", id);
  if (!issue) return;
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
    const time = `${DateTime.fromISO(at).setZone(zone).setLocale("en-GB").toFormat("ccc d LLLL 'at' HH:mm")} ${zoneAbbr(zone, at)}`;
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

/** This month's issue made by hand, on any day (it's made by itself only in the month's first week). */
export async function buildIssueNow(_prev: BuildState): Promise<BuildState> {
  const me = await requireUser(["admin"]);
  const month = new Date().toISOString().slice(0, 7);
  if (await one("SELECT 1 FROM newsletter_issues WHERE month = ?", month)) return { message: "This month's issue is already made." };
  const issue = await buildIssue(new Date(), { anyDay: true, origin: await siteOrigin() });
  if (!issue) return { message: "There's nothing new since the last issue: no posts have gone out and no tutorials have been verified." };
  await logAdmin(me.id, "newsletter_made", `Made this month’s newsletter issue “${issue.subject}”`, { type: "issue", id: issue.id });
  refresh();
  return undefined;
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
