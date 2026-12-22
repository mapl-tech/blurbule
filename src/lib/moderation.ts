import "server-only";
import { all, one, run, newId, nowIso, tx } from "./db";
import { notifyModeration } from "./notifications";
import { artistLeftSale, lookLeftSale } from "./off-sale";
import { DETAILS_NEEDED, REPORT_DETAILS_MAX, reasonsFor, withOtherReasons, type ReportReason, type ReportTargetKind } from "./report-reasons";

// ---------------------------------------------------------------------------------------------
// Reports, and what our team does about them (the user, 2026-12-11: "report, review and remove content"). Anyone
// signed in can report a look or an artist; our team sees the open reports on the admin page and takes the look down,
// hides the artist, or dismisses them. A look taken down leaves the shop, but learners who bought it keep it (the
// user's choice). Artists are told what was decided and why, never who reported them.
// ---------------------------------------------------------------------------------------------

/** At most this many reports from one person a day, so the queue can't be flooded. */
const DAILY_REPORTS = 10;

export type ReportTarget = {
  kind: ReportTargetKind;
  lookId: string | null;
  artistId: string;
  /** The look's title, or the artist's first name. */
  title: string;
  artistName: string;
};

/** What's being reported, if it can be: a look the reporter can see, or an artist's page. */
export async function reportTarget(viewerId: string | null, q: { look?: string; artist?: string }): Promise<ReportTarget | null> {
  if (q.look) {
    const l = await one<{ id: string; title: string; expert_id: string; status: string; removed_at: string | null; name: string }>(
      `SELECT l.id, l.title, l.expert_id, l.status, l.removed_at, u.display_name AS name
         FROM looks l JOIN users u ON u.id = l.expert_id WHERE l.id = ?`,
      q.look,
    );
    if (!l || l.removed_at) return null;
    const bought = viewerId ? !!await one("SELECT 1 FROM purchases WHERE user_id = ? AND look_id = ?", viewerId, l.id) : false;
    if (l.status !== "published" && !bought) return null;
    return { kind: "look", lookId: l.id, artistId: l.expert_id, title: l.title, artistName: l.name };
  }
  if (q.artist) {
    const a = await one<{ id: string; name: string }>(
      `SELECT u.id, u.display_name AS name FROM users u JOIN expert_profiles e ON e.user_id = u.id
        WHERE u.id = ? AND u.artist_since IS NOT NULL AND e.hidden_at IS NULL`,
      q.artist,
    );
    return a ? { kind: "artist", lookId: null, artistId: a.id, title: a.name, artistName: a.name } : null;
  }
  return null;
}

/** When this person last reported the same thing, if our team hasn't dealt with it yet. */
export async function openReportBy(reporterId: string, t: ReportTarget) {
  return await one<{ created_at: string }>(
    `SELECT created_at FROM reports
      WHERE reporter_id = ? AND artist_id = ? AND look_id IS ? AND status = 'open' ORDER BY created_at DESC LIMIT 1`,
    reporterId, t.artistId, t.lookId,
  );
}

/**
 * Files a report, with one reason or several (report-reasons.withOtherReasons). Answers why it couldn't be, in the
 * reporter's words, or null once it's in.
 */
export async function fileReport(reporterId: string, t: ReportTarget, chosen: readonly ReportReason[], details: string): Promise<string | null> {
  if (t.artistId === reporterId) return t.kind === "look" ? "You can’t report your own look." : "You can’t report yourself.";
  // The reasons that fit what's reported, each once, in the form's order.
  const reasons = reasonsFor(t.kind).filter((r) => chosen.includes(r));
  if (!reasons.length || reasons.length !== new Set(chosen).size) return "Choose what’s wrong.";
  const words = details.trim().slice(0, REPORT_DETAILS_MAX);
  if (reasons.some((r) => DETAILS_NEEDED.includes(r)) && words.length < 10) {
    return reasons.includes("copyright") ? "Tell us whose work it copies, and where the original is." : "Tell us what’s wrong, in a few words.";
  }
  const { reason, details: stored } = withOtherReasons(reasons, words);
  if (await openReportBy(reporterId, t)) return null;
  const today = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ?", reporterId, new Date(Date.now() - 86_400_000).toISOString()))!.n;
  if (today >= DAILY_REPORTS) return "You’ve sent a lot of reports today. Please try again tomorrow, or write to us on our Contact us page.";
  await run(
    "INSERT INTO reports (id, reporter_id, artist_id, look_id, reason, details) VALUES (?, ?, ?, ?, ?, ?)",
    newId(), reporterId, t.artistId, t.lookId, reason, stored,
  );
  return null;
}

export type OpenReport = { id: string; reason: ReportReason; details: string; created_at: string; reporter: string | null; reporter_email: string | null };
export type ReportGroup = {
  kind: ReportTargetKind;
  lookId: string | null;
  artistId: string;
  title: string;
  artistName: string;
  artistEmail: string;
  /** The look is on sale (published), or the artist is on show, so there's something to take down. */
  live: boolean;
  reports: OpenReport[];
};

/** The open reports, one group for each look or artist, the one reported first at the top. */
export async function openReportGroups(): Promise<ReportGroup[]> {
  const rows = await all<OpenReport & { look_id: string | null; artist_id: string; look_title: string | null; look_status: string | null; artist_name: string; artist_email: string; artist_hidden: string | null }>(
    `SELECT r.id, r.reason, r.details, r.created_at, r.look_id, r.artist_id,
            rp.display_name AS reporter, rp.email AS reporter_email,
            l.title AS look_title, l.status AS look_status,
            a.display_name AS artist_name, a.email AS artist_email, e.hidden_at AS artist_hidden
       FROM reports r
       JOIN users a ON a.id = r.artist_id
       LEFT JOIN expert_profiles e ON e.user_id = r.artist_id
       LEFT JOIN looks l ON l.id = r.look_id
       LEFT JOIN users rp ON rp.id = r.reporter_id AND rp.password_hash != 'deleted'
      WHERE r.status = 'open'
      ORDER BY r.created_at`,
  );
  const groups = new Map<string, ReportGroup>();
  for (const r of rows) {
    const key = r.look_id ? `look:${r.look_id}` : `artist:${r.artist_id}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        kind: r.look_id ? "look" : "artist",
        lookId: r.look_id,
        artistId: r.artist_id,
        title: r.look_id ? (r.look_title ?? "A look") : r.artist_name,
        artistName: r.artist_name,
        artistEmail: r.artist_email,
        live: r.look_id ? r.look_status === "published" : !r.artist_hidden,
        reports: [],
      };
      groups.set(key, g);
    }
    g.reports.push({ id: r.id, reason: r.reason, details: r.details, created_at: r.created_at, reporter: r.reporter, reporter_email: r.reporter_email });
  }
  return [...groups.values()];
}

/** Looks our team took down, the latest first: what they were told, so a look can be put back. */
export async function removedLooks() {
  return await all<{ id: string; title: string; removed_at: string; removed_note: string | null; artist: string; buyers: number }>(
    `SELECT l.id, l.title, l.removed_at, l.removed_note, u.display_name AS artist,
            (SELECT COUNT(*) FROM purchases p WHERE p.look_id = l.id) AS buyers
       FROM looks l JOIN users u ON u.id = l.expert_id
      WHERE l.removed_at IS NOT NULL ORDER BY l.removed_at DESC LIMIT 50`,
  );
}

const handled = (status: "actioned" | "dismissed", by: string) => ({ status, at: nowIso(), by });

/**
 * Takes a look down, one on sale or one off sale until it's fixed (lib/look-hold.ts; the person's file offers both, and
 * a held one used to stay as it was: logic audit 2026-12-18): it leaves the shop and its artist can't publish it again,
 * but learners who bought it keep it. Its open reports are closed, and its artist is told why. A held one stays held
 * underneath, so putting it back (restoreLook) leaves it off sale until it's fixed.
 */
export async function takeDownLook(lookId: string, note: string, adminId: string) {
  const l = await one<{ expert_id: string; title: string; status: string; removed_at: string | null; held_at: string | null }>(
    "SELECT expert_id, title, status, removed_at, held_at FROM looks WHERE id = ?",
    lookId,
  );
  if (!l || l.removed_at || (l.status !== "published" && !l.held_at)) return false;
  const h = handled("actioned", adminId);
  await tx(async () => {
    await run("UPDATE looks SET status = 'draft', removed_at = ?, removed_note = ? WHERE id = ?", h.at, note, lookId);
    await run("UPDATE reports SET status = ?, handled_at = ?, handled_by = ? WHERE look_id = ? AND status = 'open'", h.status, h.at, h.by, lookId);
  });
  // Nobody can book it now: requests waiting for an answer are declined, and checkouts closed (lib/off-sale.ts).
  await lookLeftSale(lookId, { tellArtist: true, actorId: adminId });
  await notifyModeration(l.expert_id, {
    title: `Our team took down “${l.title}”`,
    body: `${note} It’s no longer on show or for sale, and learners who bought it can still watch it. If you think we got this wrong, reply to our email and we’ll look again.`,
    path: `/studio/looks/${lookId}`,
    lookId,
  });
  return true;
}

/**
 * Puts a look our team took down back on sale, as it was, and tells its artist. Not one its artist deleted since; one
 * hidden until their look spots are paid for (lib/look-spots.ts) goes back on sale once they are; and one that was off
 * sale until it's fixed when it was taken down stays so, until our team has checked the fix (lib/look-hold.ts). "held"
 * for that one, "back" for the others, false when there was nothing to put back.
 */
export async function restoreLook(lookId: string): Promise<false | "back" | "held"> {
  const l = await one<{ expert_id: string; title: string; removed_at: string | null; deleted_at: string | null; unpaid_at: string | null; held_at: string | null }>(
    "SELECT expert_id, title, removed_at, deleted_at, unpaid_at, held_at FROM looks WHERE id = ?",
    lookId,
  );
  if (!l?.removed_at || l.deleted_at) return false;
  await run(
    `UPDATE looks SET status = CASE WHEN unpaid_at IS NULL AND held_at IS NULL THEN 'published' ELSE 'draft' END,
            unpaid_published = CASE WHEN unpaid_at IS NULL OR held_at IS NOT NULL THEN unpaid_published ELSE 1 END, removed_at = NULL, removed_note = NULL
      WHERE id = ? AND deleted_at IS NULL`,
    lookId,
  );
  await notifyModeration(l.expert_id, {
    title: l.held_at ? `“${l.title}” is no longer taken down` : `“${l.title}” is back on Blurbule`,
    body: l.held_at
      ? "Our team looked again and undid the take-down. It’s still off sale until it’s fixed: upload a better video on the look’s page, and it goes back on sale once we’ve checked it."
      : l.unpaid_at
        ? "Our team looked again and put it back. It goes back on sale once your look spots are paid for: pay what you owe on your Looks page."
        : "Our team looked again and put it back. Learners can find it as before.",
    path: `/studio/looks/${lookId}`,
    lookId,
  });
  return l.held_at ? "held" : "back";
}

/**
 * Hides an artist after reports about them: no matches, page, sales or new bookings until our team shows them again
 * (the same as after a missed session). Their booked sessions still go ahead and buyers keep their tutorials.
 */
export async function hideReportedArtist(artistId: string, note: string, adminId: string) {
  const a = await one<{ hidden_at: string | null }>("SELECT hidden_at FROM expert_profiles WHERE user_id = ?", artistId);
  if (!a || a.hidden_at) return false;
  const h = handled("actioned", adminId);
  await tx(async () => {
    await run("UPDATE expert_profiles SET hidden_at = ?, hidden_booking_id = NULL, hidden_note = ? WHERE user_id = ?", h.at, note, artistId);
    await run("UPDATE reports SET status = ?, handled_at = ?, handled_by = ? WHERE artist_id = ? AND look_id IS NULL AND status = 'open'", h.status, h.at, h.by, artistId);
  });
  // Nobody can book or buy from them now: requests waiting for an answer are declined, and checkouts closed.
  await artistLeftSale(artistId, { tellArtist: true, actorId: adminId });
  await notifyModeration(artistId, {
    title: "Your artist page is hidden for now",
    body: `${note} Learners can’t see your page or tutorials while our team looks into it. Your booked sessions still go ahead, and learners who bought your tutorials keep them. Reply to our email if you’d like to tell us your side.`,
    path: `/experts/${artistId}`,
    lookId: null,
  });
  return true;
}

/** Tells an artist hidden after a report that learners can see them again (bookings.showArtistAgain shows them). */
export async function tellArtistShownAgain(artistId: string) {
  await notifyModeration(artistId, {
    title: "Learners can see your artist page again",
    body: "Our team has finished looking into the report. Your page and tutorials are back on show.",
    path: `/experts/${artistId}`,
    lookId: null,
  });
}

/** Closes the open reports about a look or an artist without doing anything: our team found nothing wrong. How many. */
export async function dismissReports(target: { lookId: string | null; artistId: string }, adminId: string) {
  const h = handled("dismissed", adminId);
  const done = target.lookId
    ? await run("UPDATE reports SET status = ?, handled_at = ?, handled_by = ? WHERE look_id = ? AND status = 'open'", h.status, h.at, h.by, target.lookId)
    : await run("UPDATE reports SET status = ?, handled_at = ?, handled_by = ? WHERE artist_id = ? AND look_id IS NULL AND status = 'open'", h.status, h.at, h.by, target.artistId);
  return Number(done.changes);
}

/** Closes one report: our team dealt with it ('actioned'), or found nothing wrong ('dismissed'). */
export async function closeReport(reportId: string, status: "actioned" | "dismissed", adminId: string) {
  const h = handled(status, adminId);
  return Number((await run("UPDATE reports SET status = ?, handled_at = ?, handled_by = ? WHERE id = ? AND status = 'open'", h.status, h.at, h.by, reportId)).changes) > 0;
}

/** Closes the open reports about a look once our team has acted on it (hidden it, or taken it off sale until it's fixed). */
export async function closeLookReports(lookId: string, adminId: string) {
  const h = handled("actioned", adminId);
  await run("UPDATE reports SET status = ?, handled_at = ?, handled_by = ? WHERE look_id = ? AND status = 'open'", h.status, h.at, h.by, lookId);
}
