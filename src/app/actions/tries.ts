"use server";

import { refresh } from "@/lib/refresh";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { logAdmin } from "@/lib/admin-log";
import {
  addComment,
  decideTryReport,
  deleteTry,
  isTryReportReason,
  removeComment,
  reportTry,
  setBlock,
  setCommentBuyersOnly,
  setCommentsOff,
  setHeart,
} from "@/lib/tries";

// What members do on Tries (lib/tries.ts): heart, comment, report, block. Posting one is api/looks/[id]/tries,
// which takes the photo.

export type TryFormState = { ok?: string; error?: string } | undefined;

const signedOut = { error: "Please log in again." };

/** Hearts a Try, or takes the heart back. */
export async function heartTry(tryId: string, on: boolean) {
  const me = await getCurrentUser();
  if (!me) return;
  await setHeart(me, tryId, on);
  refresh();
}

/** A comment, or the artist's reply. */
export async function commentOnTry(tryId: string, _prev: TryFormState, formData: FormData): Promise<TryFormState> {
  const me = await getCurrentUser();
  if (!me) return signedOut;
  const done = await addComment(me, tryId, String(formData.get("body") ?? ""));
  if ("error" in done) return { error: done.error };
  refresh();
  return { ok: "Posted." };
}

export async function removeTryComment(commentId: string) {
  const me = await getCurrentUser();
  if (!me) return;
  await removeComment(me, commentId);
  refresh();
}


export async function deleteMyTry(tryId: string, _prev: TryFormState): Promise<TryFormState> {
  const me = await getCurrentUser();
  if (!me) return signedOut;
  if (!(await deleteTry(me, tryId))) return { error: "That Try isn’t here any more. Refresh the page." };
  refresh();
  return { ok: "Deleted." };
}

export async function setTryComments(tryId: string, off: boolean) {
  const me = await getCurrentUser();
  if (!me) return;
  await setCommentsOff(me, tryId, off);
  refresh();
}

/** Reports a Try or a comment to our team. */
export async function reportTryAction(_prev: TryFormState, formData: FormData): Promise<TryFormState> {
  const me = await getCurrentUser();
  if (!me) return signedOut;
  const reason = formData.get("reason");
  if (!isTryReportReason(reason)) return { error: "Choose what’s wrong first." };
  const done = await reportTry(
    me,
    { tryId: String(formData.get("try") ?? ""), commentId: String(formData.get("comment") ?? "") || null },
    reason,
    String(formData.get("details") ?? ""),
  );
  if ("error" in done) return { error: done.error };
  return { ok: "Thanks for telling us. Our team will take a look." };
}

/** Blocks a member. The page refreshes when the dialog closes, so the answer stays on screen until then. */
export async function blockMember(userId: string, _prev: TryFormState): Promise<TryFormState> {
  const me = await getCurrentUser();
  if (!me) return signedOut;
  if (!(await setBlock(me, userId, true))) return { error: "That didn’t work. Refresh the page and try again." };
  return { ok: "Blocked." };
}

/** Unblocks a member, from the Account page. */
export async function unblockMember(userId: string) {
  const me = await requireUser(undefined, "/account");
  await setBlock(me, userId, false);
  refresh();
}

/** Our team's decision on a report of a Try or a comment: hide it, leave it up, or put back one that was hidden. */
export async function decideTryReportAction(reportId: string, decision: "hide" | "keep" | "restore") {
  const me = await requireUser(["admin"], "/admin/reports");
  const done = await decideTryReport(me.id, reportId, decision);
  if (done) {
    const what = done.commentId ? "comment" : "Try";
    const words = decision === "hide" ? `Hid a reported ${what}` : decision === "keep" ? `Left a reported ${what} up` : `Put back a hidden ${what}`;
    await logAdmin(me.id, `try_report_${decision}`, words, { type: "report", id: reportId });
  }
  refresh();
}

/** Our team keeps a comment for people who unlocked the look, or shows it to every member. */
export async function setCommentBuyersOnlyAction(reportId: string, commentId: string, on: boolean) {
  const me = await requireUser(["admin"], "/admin/reports");
  if (await setCommentBuyersOnly(me.id, commentId, on)) {
    await logAdmin(
      me.id,
      on ? "try_comment_buyers_only" : "try_comment_everyone",
      on ? "Kept a comment for people who unlocked the look" : "Showed a comment to every member",
      { type: "report", id: reportId },
    );
  }
  refresh();
}
