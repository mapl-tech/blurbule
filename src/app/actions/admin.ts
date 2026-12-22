"use server";

import { refresh } from "@/lib/refresh";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { one, run, nowIso } from "@/lib/db";
import { getBooking, showArtistAgain } from "@/lib/bookings";
import { logEvent } from "@/lib/events";
import { describePayment, getPayment, staffRefund } from "@/lib/payments";
import { askArtistToFix, decideReport } from "@/lib/problem-reports";
import { askArtistToFixDispute, checkDisputeFix, ruleDispute } from "@/lib/disputes";
import { logAdmin } from "@/lib/admin-log";
import { formatUsd } from "@/lib/money";
import { FIX_HOURS } from "@/lib/booking-rules";
import { closeLookReports, closeReport, dismissReports, hideReportedArtist, restoreLook, takeDownLook, tellArtistShownAgain } from "@/lib/moderation";
import { notifyModeration, notifyPayout } from "@/lib/notifications";
import { REPORT_REASONS, type ReportReason } from "@/lib/report-reasons";
import { MODERATION_NOTE_MAX } from "@/lib/report-reasons";
import { hostingPrices, saveHostingPrices } from "@/lib/storage-report";
import { holdLook, putBackOnSale } from "@/lib/look-hold";
import { cleanNote, deleteFacePhoto, deleteListing, hideListing, removeBadge, restoreBadge, showListing, suspendAccount, unsuspendAccount } from "@/lib/admin-moderate";
import { decideCheck } from "@/lib/look-checks";
import { removeForEveryone } from "@/lib/legal-removal";
import { setStoreNote } from "@/lib/affiliate-stores";
import { settleByHand } from "@/lib/affiliate";
import { asTyped } from "@/lib/form-text";

/**
 * Takes a published tutorial off sale until it's fixed (the user, 2026-12-12): it isn't spoken in English, or its sound
 * or picture isn't good enough. Buyers keep it; it's back on sale once our team has verified the artist's new video.
 */
export async function holdForFix(lookId: string, formData: FormData) {
  const me = await requireUser(["admin"]);
  await holdLook(lookId, String(formData.get("note") ?? ""), me.id);
  refresh();
}

/**
 * An artist hidden after missing a session, or after a report, looked into by our team: learners can see them again.
 * What they owe for a missed session still comes off their next earnings. One hidden after a report is told.
 */
export async function showArtist(expertId: string) {
  const me = await requireUser(["admin"]);
  const after = await one<{ hidden_note: string | null }>("SELECT hidden_note FROM expert_profiles WHERE user_id = ? AND hidden_at IS NOT NULL", expertId);
  if (!after) return refresh();
  // One whose account is suspended stays hidden until the suspension is lifted (bookings.showArtistAgain).
  if (!(await showArtistAgain(expertId))) {
    await logAdmin(me.id, "artist_kept_hidden", "Kept hidden: their account is suspended, so learners see them again once it’s lifted", { type: "user", id: expertId });
    return refresh();
  }
  // One who deleted their artist profile stays hidden (bookings.showArtistAgain).
  if (await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND hidden_at IS NULL", expertId)) {
    await logAdmin(me.id, "artist_shown", "Learners can see the artist again", { type: "user", id: expertId });
    if (after.hidden_note) await tellArtistShownAgain(expertId);
  }
  refresh();
}

/** What our team tells an artist when it acts on a report: required, so they always know why. Ends as a sentence. */
function moderationNote(formData: FormData) {
  const note = String(formData.get("note") ?? "").trim().replace(/\s+/g, " ").slice(0, MODERATION_NOTE_MAX);
  return note && !/[.!?]$/.test(note) ? `${note}.` : note;
}

/** Takes a reported look down (lib/moderation.ts): off sale for good, unless we put it back; buyers keep it. */
export async function takeDown(lookId: string, formData: FormData) {
  const me = await requireUser(["admin"]);
  const note = moderationNote(formData);
  if (!note) redirect("/admin/reports?report=note");
  if (await takeDownLook(lookId, note, me.id)) await logAdmin(me.id, "look_removed", `Look taken down: ${note}`, { type: "look", id: lookId });
  redirect("/admin/reports?report=removed");
}

/** Puts a look our team took down back on sale. */
export async function putBack(lookId: string) {
  const me = await requireUser(["admin"]);
  const back = await restoreLook(lookId);
  if (back) await logAdmin(me.id, "look_restored", back === "held" ? "Take-down undone: still off sale until it’s fixed" : "Look put back on sale", { type: "look", id: lookId });
  refresh();
}

/** Hides a reported artist from learners until our team shows them again. */
export async function hideArtist(artistId: string, formData: FormData) {
  const me = await requireUser(["admin"]);
  const note = moderationNote(formData);
  if (!note) redirect("/admin/reports?report=note");
  if (await hideReportedArtist(artistId, note, me.id)) await logAdmin(me.id, "artist_hidden", `Artist hidden from learners after a report: ${note}`, { type: "user", id: artistId });
  redirect("/admin/reports?report=hidden");
}

/** Closes the open reports about a look or an artist: nothing needed doing. */
export async function dismiss(target: { lookId: string | null; artistId: string }) {
  const me = await requireUser(["admin"]);
  const n = await dismissReports(target, me.id);
  if (n) {
    await logAdmin(
      me.id,
      "report_dismissed",
      `${n === 1 ? "Report" : `${n} reports`} about ${target.lookId ? "a look" : "an artist"} dismissed: nothing wrong`,
      target.lookId ? { type: "look", id: target.lookId } : { type: "user", id: target.artistId },
    );
  }
  refresh();
}

/** Closes one report sent with "Report it": nothing needed doing. */
export async function dismissOne(reportId: string) {
  const me = await requireUser(["admin"]);
  if (await closeReport(reportId, "dismissed", me.id)) await logAdmin(me.id, "report_dismissed", "Report dismissed: nothing wrong", { type: "report", id: reportId });
  refresh();
}

/**
 * Refunds someone who reported a tutorial with "Report it" and paid for it (the user, 2026-12-12: refunds only for people
 * who paid). Who pays is chosen each time; the artist paying works out as the refund doc says (payments.staffRefund):
 * it comes out of their share, or they owe it once they've been paid, and a full refund costs them Stripe's fee too.
 * The report is dealt with.
 */
export async function refundReporter(reportId: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const r = await one<{ reporter_id: string | null; look_id: string | null; reason: ReportReason; status: string }>(
    "SELECT reporter_id, look_id, reason, status FROM reports WHERE id = ?",
    reportId,
  );
  if (!r?.look_id || !r.reporter_id) return { error: "Only someone who paid for a tutorial can be refunded." };
  // The payment their purchase stands on, else one not refunded: one paid twice by mistake is later, and was refunded at
  // once (payments.markPaid; logic audit, 2026-12-18). As the Reports tab shows (admin-reports.ts).
  const paid = await one<{ id: string }>(
    `SELECT id FROM payments WHERE user_id = ? AND kind = 'video' AND ref_id = ? AND paid_at IS NOT NULL
      ORDER BY EXISTS (SELECT 1 FROM purchases pu WHERE pu.payment_id = payments.id) DESC, (status = 'paid') DESC, paid_at DESC LIMIT 1`,
    r.reporter_id, r.look_id,
  );
  if (!paid) return { error: "They didn’t pay for this tutorial, so there’s nothing to refund." };
  const amountCents = toCents(formData.get("amount"));
  if (amountCents === null) return { error: "Enter the amount to refund, such as 56.19." };
  const fault = String(formData.get("fault") ?? "");
  if (fault !== "artist" && fault !== "blurbule" && fault !== "nobody") return { error: "Choose who pays for the refund." };
  const note = String(formData.get("note") ?? "").trim().replace(/\s+/g, " ").slice(0, 600);
  const reasonWords = REPORT_REASONS[r.reason]?.label ?? "a report";
  const res = await staffRefund(paid.id, {
    amountCents,
    artistCents: fault === "artist" ? amountCents : 0,
    reason: `Report: ${reasonWords}${note ? `. ${note}` : ""}`,
    adminId: me.id,
    removeAccess: formData.get("removeAccess") === "on",
    artistFault: fault === "artist",
    artistNote: fault === "artist" && note ? note : undefined,
    fault,
  });
  if ("error" in res) return { error: res.error };
  const p = await getPayment(paid.id);
  await closeReport(reportId, "actioned", me.id);
  await logAdmin(
    me.id,
    "refund",
    `Refunded ${formatUsd(res.cents)} on ${p ? await describePayment(p) : "a tutorial"} after a report, ${fault === "artist" ? "the artist pays" : fault === "blurbule" ? "Blurbule pays (our mistake)" : "Blurbule pays (nobody’s fault)"}`,
    { type: "payment", id: paid.id },
  );
  if (note) await notifyPayout(r.reporter_id, { title: "About your report", body: `We’ve refunded ${formatUsd(res.cents)}. ${note}`, path: `/payments/${paid.id}` });
  refresh();
  return { done: `Refunded ${formatUsd(res.cents)}. The learner gets an email.` };
}

/**
 * Marks a Contact us message answered, or not answered after all (the user, 2026-12-13: "a column with checkmark if we
 * have responded to them"). Replies go by email, outside Blurbule, so whoever replied ticks it.
 */
export async function markAnswered(messageId: string, answered: boolean) {
  const me = await requireUser(["admin"]);
  const changed = answered
    ? (await run("UPDATE contact_messages SET answered_at = ?, answered_by = ? WHERE id = ? AND answered_at IS NULL", nowIso(), me.id, messageId)).changes
    : (await run("UPDATE contact_messages SET answered_at = NULL, answered_by = NULL WHERE id = ? AND answered_at IS NOT NULL", messageId)).changes;
  if (Number(changed)) await logAdmin(me.id, answered ? "message_answered" : "message_unanswered", answered ? "Marked a message answered" : "Marked a message not answered", { type: "message", id: messageId });
  refresh();
}

/** What hosting costs, for the monthly estimate on the admin page (lib/storage-report.ts). */
export async function setHostingPrices(formData: FormData) {
  const me = await requireUser(["admin"]);
  const before = await hostingPrices();
  await saveHostingPrices(formData.get("storage"), formData.get("traffic"));
  const after = await hostingPrices();
  if (before.storage !== after.storage || before.traffic !== after.traffic) {
    const price = (n: number | null, per: string) => (n === null ? "none" : `$${n} ${per}`);
    await logAdmin(me.id, "setting_hosting_prices", `Hosting prices set: storage ${price(after.storage, "per GB a month")}, traffic ${price(after.traffic, "per GB")}`, {
      type: "setting",
      id: "storage",
    });
  }
  redirect("/admin/storage?prices=saved#storage-h");
}

export type MoneyState = { error?: string; done?: string } | undefined;

/** Dollars typed into a form, in cents: "56.19", "$56.19" or "56". Null unless it's an amount above zero. */
function toCents(value: FormDataEntryValue | null) {
  const text = String(value ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents > 0 ? cents : null;
}

/** A money decision's answer for its form: the error, or `text` once it's done (and the page shows the change). */
function answer(result: { ok: true } | { error: string }, text: string): MoneyState {
  if ("error" in result) return { error: result.error };
  refresh();
  return { done: text };
}

/**
 * Our team's decision on a problem a learner reported (lib/problem-reports.ts): the artist is paid as usual, or the
 * learner is refunded, and whoever was at fault pays for it.
 */
export async function decideProblem(reportId: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const note = String(formData.get("note") ?? "");
  if (formData.get("outcome") === "paid") return answer(await decideReport(reportId, me.id, { outcome: "paid", note }), "Decided: the artist is paid as usual.");
  const amountCents = toCents(formData.get("amount"));
  if (amountCents === null) return { error: "Enter the amount to refund, such as 56.19." };
  const fault = String(formData.get("fault") ?? "");
  if (fault !== "artist" && fault !== "blurbule" && fault !== "nobody") return { error: "Choose who pays for the refund." };
  return answer(
    await decideReport(reportId, me.id, { outcome: "refunded", amountCents, fault, removeAccess: formData.get("removeAccess") === "on", note }),
    "Refunded. The learner gets an email.",
  );
}

/** Gives the artist FIX_HOURS to fix the tutorial a learner reported (lib/fixes.ts). */
export async function askReportFix(reportId: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  return answer(await askArtistToFix(reportId, me.id, String(formData.get("note") ?? "")), `Asked. The artist has ${FIX_HOURS} hours.`);
}

/** Gives the artist FIX_HOURS to fix the tutorial a learner's bank disputed (lib/fixes.ts). */
export async function askDisputeFix(disputeId: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  return answer(await askArtistToFixDispute(disputeId, me.id, String(formData.get("note") ?? "")), `Asked. The artist has ${FIX_HOURS} hours.`);
}

/** Our team has watched the artist's fix to a disputed tutorial: right, or not. */
export async function checkFix(disputeId: string, fixed: boolean, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  return answer(
    await checkDisputeFix(disputeId, me.id, fixed, String(formData.get("note") ?? "")),
    fixed ? "Marked as fixed. Send the bank the new video as evidence in Stripe." : "Marked as not fixed. The artist has been told.",
  );
}

/** Whose fault a decided dispute was: they're charged what Blurbule lost (lib/disputes.ts). */
export async function ruleOnDispute(disputeId: string, ruling: "learner" | "artist" | "nobody", _prev: MoneyState): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  return answer(await ruleDispute(disputeId, me.id, ruling), "Ruled.");
}

/** The artist's, without a fix first: our team believes they took part in the payment (the user, 2026-12-19). */
export async function ruleArtistInvolved(disputeId: string, _prev: MoneyState): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  return answer(await ruleDispute(disputeId, me.id, "artist", { involved: true }), "Ruled.");
}

/**
 * A refund our team makes from the payments list (the user, 2026-12-12: choose who pays each time). The artist paying
 * means it comes out of their share, or they owe it if they've been paid, and a full refund costs them the card fee too.
 */
export async function refundByHand(paymentId: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const amountCents = toCents(formData.get("amount"));
  if (amountCents === null) return { error: "Enter the amount to refund, such as 56.19." };
  // Who pays, and so whose fault it was: the artist's, our mistake, or nobody's (a goodwill refund Blurbule pays).
  const who = String(formData.get("who") ?? "");
  if (who !== "artist" && who !== "blurbule" && who !== "nobody") return { error: "Choose who pays for it." };
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 3) return { error: "Say why, for the records." };
  const res = await staffRefund(paymentId, {
    amountCents,
    artistCents: who === "artist" ? amountCents : 0,
    reason,
    adminId: me.id,
    removeAccess: formData.get("removeAccess") === "on",
    artistFault: who === "artist",
    fault: who,
  });
  if ("error" in res) return { error: res.error };
  const p = await getPayment(paymentId);
  const pays = who === "artist" ? "the artist pays" : who === "blurbule" ? "Blurbule pays (our mistake)" : "Blurbule pays (nobody’s fault)";
  await logAdmin(me.id, "refund", `Refunded ${formatUsd(res.cents)} on ${p ? await describePayment(p) : "a payment"}, ${pays}: ${reason}`, { type: "payment", id: paymentId });
  refresh();
  return { done: `Refunded ${formatUsd(res.cents)}. The learner gets an email.` };
}

/**
 * A note from our team on a case (a session or a sale): what someone said on the phone, what was checked, why a decision
 * was made. It goes on the case's timeline with who wrote it, and in the activity log.
 */
export async function addCaseNote(id: string, _prev: MoneyState, formData: FormData): Promise<MoneyState> {
  const me = await requireUser(["admin"]);
  const note = asTyped(String(formData.get("note") ?? "")).trim().slice(0, 2000);
  if (note.length < 3) return { error: "Write the note first." };
  const subject = await getBooking(id) ? "booking" : await getPayment(id) ? "payment" : null;
  if (!subject) return { error: "This case isn’t on Blurbule any more." };
  await logEvent(subject, id, "admin_note", me.id, { note });
  await logAdmin(me.id, "case_note", `Added a note to a case: ${note.length > 120 ? `${note.slice(0, 117)}…` : note}`, { type: subject, id });
  refresh();
  return { done: "Added to the timeline." };
}

// --- From someone's file on the People page (the user, 2026-12-12) ------------------------------------------------------

/** What happened, for the line above the forms on the person's file. */
export type PersonActionState = { ok?: string; error?: string } | undefined;

/** Suspends an account, or lifts the suspension: they can sign in, but can't buy, book or sell while it lasts. */
export async function setSuspended(userId: string, suspend: boolean, _prev: PersonActionState, formData: FormData): Promise<PersonActionState> {
  const me = await requireUser(["admin"]);
  if (suspend) {
    const note = cleanNote(formData.get("note"));
    if (!note) return { error: "Write a note saying why: they get it by email." };
    if (!(await suspendAccount(userId, note, me.id))) return { error: "Already suspended, or not an account we can suspend." };
    refresh();
    return { ok: "Suspended. They’ve been told why by email." };
  }
  if (!(await unsuspendAccount(userId, me.id))) return { error: "This account isn’t suspended." };
  refresh();
  return { ok: "Suspension lifted. They’ve been told by email." };
}

/**
 * One tutorial listing: take down or put back (lib/moderation.ts), off sale until fixed or back on sale once the fix is
 * checked (lib/look-hold.ts), hide or show again, delete it when nobody bought it (lib/admin-moderate.ts), or remove it
 * for everyone and refund every buyer, for a legal reason such as a copyright complaint (lib/legal-removal.ts).
 */
export async function actOnListing(lookId: string, _prev: PersonActionState, formData: FormData): Promise<PersonActionState> {
  const me = await requireUser(["admin"]);
  const what = String(formData.get("do") ?? "");
  const note = cleanNote(formData.get("note"));
  const needsNote = ["takedown", "hold", "hide", "delete", "removeall"].includes(what);
  if (needsNote && !note) return { error: "Write a note saying why: the artist gets it by email." };
  if (what === "delete" && formData.get("confirm") !== "yes") return { error: "Tick the box to confirm deleting it for good." };
  if (what === "removeall" && formData.get("confirm") !== "yes") return { error: "Tick the box to confirm removing it for everyone." };
  let done = false;
  let ok = "";
  switch (what) {
    case "takedown":
      done = await takeDownLook(lookId, note, me.id);
      if (done) await logAdmin(me.id, "look_removed", `Look taken down: ${note}`, { type: "look", id: lookId });
      ok = "Taken down. Buyers keep it, and the artist has been told why.";
      break;
    case "putback": {
      // One that was off sale until it's fixed when it was taken down stays so (moderation.restoreLook).
      const back = await restoreLook(lookId);
      done = !!back;
      if (done) await logAdmin(me.id, "look_restored", back === "held" ? "Take-down undone: still off sale until it’s fixed" : "Look put back on sale", { type: "look", id: lookId });
      ok = back === "held" ? "Take-down undone. It stays off sale until it’s fixed, and the artist has been told." : "Put back on sale. The artist has been told.";
      break;
    }
    case "hold":
      done = await holdLook(lookId, note, me.id);
      ok = "Off sale until it’s fixed. The artist has been told what to fix.";
      break;
    case "unhold":
      done = await putBackOnSale(lookId, me.id);
      ok = "Back on sale. The artist has been told.";
      break;
    case "hide":
      done = await hideListing(lookId, note, me.id);
      ok = "Hidden. Buyers keep it, and the artist has been told why.";
      break;
    case "show":
      done = await showListing(lookId, me.id);
      ok = "Shown again. The artist has been told.";
      break;
    case "delete":
      done = await deleteListing(lookId, note, me.id);
      ok = "Deleted, with its photos and video. The artist has been told why.";
      break;
    case "removeall": {
      const res = await removeForEveryone(lookId, note, me.id);
      if ("error" in res) return { error: res.error };
      done = true;
      ok =
        `Removed for everyone. ${res.refunded === 1 ? "1 buyer was" : `${res.refunded} buyers were`} refunded ${formatUsd(res.cents)} in all and told by email, and the artist has been told why.` +
        (res.failed.length
          ? ` ${res.failed.length === 1 ? "1 sale" : `${res.failed.length} sales`} couldn’t be refunded here (${res.failed[0].error}): refund ${res.failed.length === 1 ? "it" : "them"} from the Payments tab.`
          : "");
      break;
    }
    default:
      return { error: "Choose what to do." };
  }
  if (!done) return { error: "That can’t be done to this tutorial as it is now. Refresh the page to see where it stands." };
  // Acted on: any reports about it waiting on the Reports tab are dealt with (a take-down closes them itself).
  if (what === "hide" || what === "hold" || what === "removeall") await closeLookReports(lookId, me.id);
  refresh();
  return { ok };
}

/** Deletes someone's face photo, which both their profiles share, so they take a new one. */
export async function removeFacePhoto(userId: string, _prev: PersonActionState, formData: FormData): Promise<PersonActionState> {
  const me = await requireUser(["admin"]);
  const note = cleanNote(formData.get("note"));
  if (!note) return { error: "Write a note saying why: they get it by email." };
  if (formData.get("confirm") !== "yes") return { error: "Tick the box to confirm deleting the photo." };
  if (!(await deleteFacePhoto(userId, note, me.id))) return { error: "There’s no face photo to delete." };
  refresh();
  return { ok: "Face photo deleted. They’ve been asked to take a new one." };
}

/**
 * Removes a tutorial's Verified badge, or puts it back (the user, 2026-12-13: it stays when someone complains later, "but
 * we have the option to remove it"). Off for the video that's up now until it's put back; a new video can earn it again.
 * Nobody is emailed: the note is for the activity log.
 */
export async function setVerifiedBadge(lookId: string, _prev: PersonActionState, formData: FormData): Promise<PersonActionState> {
  const me = await requireUser(["admin"]);
  if (formData.get("do") === "restore") {
    if (!await restoreBadge(lookId, me.id)) return { error: "The badge isn’t removed. Refresh the page to see where it stands." };
    refresh();
    return { ok: "Put back. Learners’ checklists and our team’s checks count again." };
  }
  const note = cleanNote(formData.get("note"));
  if (!note) return { error: "Write a note saying why: it goes in the activity log." };
  if (!await removeBadge(lookId, note, me.id)) return { error: "This tutorial hasn’t been awarded the badge, so there’s nothing to remove. Refresh the page to see where it stands." };
  refresh();
  return { ok: "Removed. It stays off this video until you put it back." };
}

/**
 * Our team's decision on a tutorial check its artist paid for (lib/look-checks.ts; the user, 2026-12-17): every item on
 * the checklist ticked passes it, for the Verified badge; or what to change, which the artist is told with our note.
 */
export async function decideLookCheck(checkId: string, _prev: PersonActionState, formData: FormData): Promise<PersonActionState> {
  const me = await requireUser(["admin"]);
  const r = await decideCheck(checkId, me.id, {
    pass: formData.get("decision") === "pass",
    video: String(formData.get("video") ?? ""),
    ticked: formData.getAll("item").map(String),
    // Line breaks as typed, so a note that fits the box's 1,000 isn't cut short (lib/form-text.ts).
    note: asTyped(String(formData.get("note") ?? "")),
  });
  refresh();
  return "ok" in r ? { ok: r.ok } : { error: r.error };
}

/** What happened to a note on the Affiliates page: saved, or what to fix. */
export type StoreNoteState = { ok?: string; error?: string } | undefined;

/**
 * Our team's note on a store artists link products to, on the Affiliates page (the user, 2026-12-13: "keep notes of
 * which stores people are listing products from so we can aim to get and add affiliate codes"). Saving it empty clears it.
 */
export async function saveStoreNote(store: string, _prev: StoreNoteState, formData: FormData): Promise<StoreNoteState> {
  const me = await requireUser(["admin"]);
  const res = await setStoreNote(store, String(formData.get("note") ?? ""), me.id);
  if ("error" in res) return { error: res.error };
  if (!res.changed) return { ok: "No change to save." };
  await logAdmin(
    me.id,
    res.note ? "affiliate_note_saved" : "affiliate_note_cleared",
    res.note ? `Affiliate note on ${res.label}: ${res.note}` : `Affiliate note on ${res.label} cleared`,
    { type: "store", id: res.key },
  );
  refresh();
  return { ok: res.note ? "Saved." : "Cleared." };
}

/**
 * Our team opened a store link the checker couldn't (the user, 2026-12-15), on the Affiliates page: it's the product the
 * artist named, or a different one. It settles that link in every look with the same page and product. A different
 * product: their artists are told to paste the right page (it stops the look being published until they do).
 */
export async function checkLinkByHand(productId: string, matches: boolean) {
  const me = await requireUser(["admin"]);
  const done = await settleByHand(productId, matches ? "verified" : "mismatch");
  if (!done) return refresh();
  const { brand, name, shade } = done.product;
  const what = `${brand} ${name}${shade ? `, ${shade}` : ""}`;
  const n = done.looks.length;
  await logAdmin(
    me.id,
    matches ? "affiliate_link_matches" : "affiliate_link_wrong",
    `Store link opened by hand: ${matches ? "it’s" : "not"} the product the artist named, ${what} (${n} look${n === 1 ? "" : "s"})`,
    { type: "look", id: done.looks[0] },
  );
  if (!matches) {
    for (const lookId of done.looks) {
      const l = await one<{ expert_id: string; title: string }>("SELECT expert_id, title FROM looks WHERE id = ?", lookId);
      if (!l) continue;
      await notifyModeration(l.expert_id, {
        title: `A product link in “${l.title}” needs fixing`,
        body: `We opened the link for ${what}: it goes to a different product. Paste the store’s page for the exact product and shade.`,
        path: `/studio/looks/${lookId}`,
        lookId,
      }).catch((err) => console.error("[admin] Couldn't tell the artist about a product link.", err));
    }
  }
  refresh();
}
