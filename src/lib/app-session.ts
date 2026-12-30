import "server-only";
import { all, one, parseJson } from "./db";
import type { User } from "./auth";
import {
  awaitingFreeTimes,
  awaitingPick,
  bookAgainHref,
  bookingLabel,
  canJoin,
  freeTimesDeadline,
  freeTimesOf,
  graceEnds,
  inOvertime,
  notRecorded,
  pastGrace,
  pickDeadline,
  requestDeadline,
  stillOn,
  BOOKING_WINDOW_DAYS,
  CUTOFF_HOURS,
  JOIN_EARLY_MINUTES,
  JOIN_GRACE_MINUTES,
  MOVE_ANSWER_HOURS,
  type Booking,
} from "./bookings";
import { REPORT_HOURS, learnerFeeWords, lengthWords } from "./booking-rules";
import { getPayment } from "./payments";
import { formatUsd } from "./money";
import { afterChecklistDue, readyToTeach } from "./checklists";
import { CHECKLIST_NOTE_MAX, sessionAfterChecklist, sessionBeforeChecklist } from "./checklist-items";
import { changedSince, getSnapshot, type LookSnapshot } from "./snapshots";
import { getProducts } from "./queries";
import { LOOK_KINDS, lookKindLabel } from "./look-kinds";
import { cap } from "./text";
import { mediaUrl } from "./media";
import { PAUSED_SQL } from "./card-sql";
import { getFile, isReadyVideo, isWholeRecording } from "./files";
import { makePass, playPath, PASS_HOURS } from "./app-play";
import { appProduct } from "./app-products";
import { canReport, reportDeadline, reportFor } from "./problem-reports";
import { learnerCheck } from "./learner-checks";
import { formatWhen } from "@/components/ui";

// A live session's page in the iPhone app (api/app/sessions/[id]), as the site's /sessions/[id] shows it to the learner
// or the artist, in its words: where it stands, joining (the call itself is the app's own, on the room's routes,
// api/rooms/[id]/*), the artist's checklists before and after, the look as booked, its products, and the replay.
// What changes a booking or its money (confirming a request, moving or cancelling it, the free times, the payment and
// reporting a problem) stays the site's page, opened from the app already logged in: `needs` points to the part of it
// waiting on them, and `details` to the whole page. Nothing here changes how a booking works: the same lib functions
// answer as for the site.

/** Who's looking: the session's learner or artist (our team isn't shown sessions in the app). */
type Viewer = "learner" | "artist";

const link = (label: string, path: string) => ({ label, path });

export async function appSessionPage(user: User, b: Booking, sessionKey: string) {
  const isExpert = user.id === b.expert_id;
  const viewer: Viewer = isExpert ? "artist" : "learner";
  const other = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", isExpert ? b.user_id : b.expert_id))!;
  const payment = b.payment_id ? await getPayment(b.payment_id) : undefined;
  const fw = learnerFeeWords(payment);
  const when = (iso: string) => formatWhen(iso, user.timezone);
  const upcoming = stillOn(b);
  const overtime = inOvertime(b);
  const joinable = canJoin(b, viewer);
  const graceOver = pastGrace(b);
  const away = !!b.learner_away_at;
  const moving = b.status === "confirmed" && !!b.move_asked_at;
  const timesDue = awaitingFreeTimes(b) ? freeTimesDeadline(b) : null;
  const pickDue = awaitingPick(b) ? pickDeadline(b) : null;
  const cutoff = when(new Date(Date.parse(b.starts_at) - CUTOFF_HOURS * 3_600_000).toISOString());
  const requested = b.status === "requested";
  const answerBy = requested ? requestDeadline(b) : null;
  const total = payment ? formatUsd(payment.total_cents) : "";
  const ready = isExpert && upcoming ? await readyToTeach(b.id) : true;
  const wentAhead = b.status === "completed" || b.status === "no_show_user";
  const afterDue = isExpert && wentAhead && (await afterChecklistDue(b.id));

  // The look as booked (lib/snapshots.ts), or as it is now for a session booked before versions were kept.
  const booked = await getSnapshot(b.snapshot_id);
  const current = b.look_id ? await one<{ id: string; title: string; kind: string | null }>("SELECT id, title, kind FROM looks WHERE id = ?", b.look_id) : undefined;
  const lookKind = booked ? booked.kind : (current?.kind ?? null);
  const look = booked ? { id: booked.look_id, title: booked.title } : current;
  const shown =
    booked ??
    (current
      ? await one<Pick<LookSnapshot, "title" | "kind" | "difficulty" | "style_tags" | "photo_before" | "photo_front">>(
          "SELECT title, kind, difficulty, style_tags, photo_before, photo_front FROM looks WHERE id = ?",
          current.id,
        )
      : undefined);
  const scheduled = ["confirmed", "completed", "no_show_user"].includes(b.status);
  const productsShown = viewer === "learner" ? wentAhead : scheduled;
  const products = !productsShown ? [] : booked ? booked.products : current ? await getProducts(current.id) : [];
  const kind = shown ? LOOK_KINDS.find((k) => k.value === (shown.kind ?? "full")) : undefined;
  const lookFacts = shown
    ? ([
        ["Type", kind ? `${kind.label}: ${kind.hint.charAt(0).toLowerCase()}${kind.hint.slice(1)}` : lookKindLabel(shown.kind)],
        ["Level", shown.difficulty ? cap(shown.difficulty) : null],
        ["Style", parseJson<string[]>(shown.style_tags, []).map(cap).join(", ") || null],
      ].filter((f): f is [string, string] => !!f[1]))
    : [];
  const changed = !!booked && isExpert && (await changedSince(booked));
  const toCome = ["requested", "confirmed"].includes(b.status);

  // The replay: each part's address for the app's player (a play pass, lib/app-play.ts), once it's ready to play.
  const replayPaused = viewer === "learner" && !!b.payment_id && !!(await one(`SELECT 1 AS x WHERE ${PAUSED_SQL("?")}`, b.payment_id));
  const segments = replayPaused
    ? []
    : await all<{ file_id: string }>("SELECT r.file_id FROM recordings r WHERE r.booking_id = ? ORDER BY r.created_at", b.id);
  const joinTries = segments.length > 1 ? Number((await one<{ n: number }>("SELECT recording_join_attempts AS n FROM bookings WHERE id = ?", b.id))?.n ?? 0) : 0;
  const parts = [];
  for (const [i, s] of segments.entries()) {
    const file = await getFile(s.file_id);
    // A playlist, or one kept whole as Cloudflare saved it (every recording since 2026-12-18), which the website plays
    // too: until 2026-12-30 the app waited for a playlist that never came for those.
    const playable = !!file && (isReadyVideo(file) || (await isWholeRecording(file)));
    parts.push({
      id: s.file_id,
      label: segments.length > 1 ? `Part ${i + 1}` : null,
      url: playable ? playPath(makePass(file.id, sessionKey), file, false) : null,
    });
  }

  // What's waiting on them in the site's page, with its heading, words and deadline as the page has them.
  const needs = (() => {
    const at = (path: string, label: string) => link(label, `/sessions/${b.id}${path}`);
    if (requested && answerBy && isExpert) {
      return {
        title: `${other.name} asked for this time`,
        until: answerBy,
        untilLabel: "Time left to confirm or decline",
        body: `Confirm it by ${when(answerBy)} and it’s booked: ${other.name}’s card is charged then. If you decline, or don’t answer in time, nothing is charged and they can choose another time.`,
        button: at("#ask-h", "Confirm or decline"),
      };
    }
    if (requested && answerBy) {
      return {
        title: `Waiting for ${other.name} to confirm`,
        until: answerBy,
        untilLabel: "Time left for the artist to confirm",
        body: `${other.name} has until ${when(answerBy)} to confirm this time, and nobody else can book it meanwhile. ${total} is reserved on your card, not charged. If ${other.name} can’t make it, or doesn’t answer in time, it’s released and you can choose another time.`,
        button: at("#ask-h", "Withdraw request"),
      };
    }
    if (timesDue && viewer === "learner") {
      return {
        title: `${other.name} can’t make this time`,
        until: timesDue,
        untilLabel: "Time left to send your free times",
        body: `Send the times you’re free over the next ${BOOKING_WINDOW_DAYS} days by ${when(timesDue)}. ${other.name} picks one, and that becomes your new time. Not free at another time? Keep the booked time. If ${other.name} can’t make it, it’s up to them to cancel, and you get everything back. If you don’t answer in time, your session stays as booked.`,
        button: at("#move-h", "Send my free times"),
      };
    }
    if (timesDue) {
      return {
        title: `Waiting for ${other.name}’s free times`,
        until: timesDue,
        untilLabel: "Time left for the learner to send free times",
        body: `${other.name} has until ${when(timesDue)} to send the times they’re free. Then you have ${MOVE_ANSWER_HOURS} hours to pick one, never later than ${cutoff}. If they’re not free at another time, or don’t send any in time, the booked time stands, and you keep it or cancel it.`,
        button: null,
      };
    }
    if (pickDue && isExpert) {
      return {
        title: "Pick a new time",
        until: pickDue,
        untilLabel: "Time left to pick a new time",
        body: `${other.name} sent the times they’re free. Pick one by ${when(pickDue)} and the session moves there for good. If none works, cancel it. If you don’t pick one in time, it counts as you cancelling: ${other.name} gets everything back, and you pay what refunding them costs us: the card processing fee, plus any applicable taxes and the cost of charging your card.`,
        button: at("#pick-h", "Pick a new time"),
      };
    }
    if (pickDue) {
      const n = freeTimesOf(b).length;
      return {
        title: `Waiting for ${other.name} to pick a new time`,
        until: pickDue,
        untilLabel: "Time left for the artist to pick a new time",
        body: `You sent ${n} time${n === 1 ? "" : "s"}. ${other.name} has until ${when(pickDue)} to pick one. If they don’t, the session is off and you get everything back.`,
        button: null,
      };
    }
    return null;
  })();

  // The artist reads the before-session checklist and says they're ready: they can't join until they have.
  const readyCard =
    isExpert && upcoming && !ready
      ? {
          title: "Before you join",
          intro: "Read this, then say you’re ready. You can join once you have.",
          items: sessionBeforeChecklist(lookKind).map((i) => ({ id: i.id, text: i.text })),
          tick: "I’ve read this, and I’ll do all of it in the session.",
          button: "I’m ready",
        }
      : null;

  // Joining, in the site's words for each case.
  const join = (() => {
    if (!upcoming || moving) return null;
    const notes: string[] = [];
    let headline = "";
    let open = false;
    let locked: { title: string; body: string } | null = null;
    if (joinable && ready) {
      open = true;
      headline = "Your session room is open. Come on in.";
      if (overtime) {
        notes.push(
          isExpert
            ? "The booked time is up. If the look isn’t finished, come back in and finish it."
            : `The booked time is up, but ${other.name} is still finishing the look. Come back in to see the rest.`,
        );
      }
      if (away) {
        notes.push(
          isExpert
            ? `${other.name} can’t make it, so record it for them: join, press Start recording and do the look as planned, and you’re paid in full. If nothing is recorded, you aren’t paid, and you aren’t charged a fee. If ${other.name} joins after all and you don’t, you owe the no-show fee.`
            : `You can’t make it, so ${other.name} records it for you. Made it after all? You can still join.`,
        );
      }
      if (isExpert && !away && graceOver && !b.user_joined_at) {
        notes.push(
          `${other.name} didn’t join within ${JOIN_GRACE_MINUTES} minutes, so record it for them: in the session room, press Start recording and do the look as planned, and you’re paid in full. If nothing is recorded, you aren’t paid, and you aren’t charged a fee.`,
        );
      }
    } else if (joinable) {
      headline = "Your session room is open. Say you’re ready to join.";
    } else if (graceOver && viewer === "learner" && !b.user_joined_at && b.expert_joined_at) {
      locked = {
        title: "Recording in progress",
        body: `${away ? "You asked for a recording" : `You didn’t join within ${JOIN_GRACE_MINUTES} minutes of the start`}, so you can’t go in now: ${other.name} is recording the look for you. You’ll get the recording here once the session is over. Then you can watch it and tick its checklist.`,
      };
    } else if (graceOver) {
      headline =
        viewer === "learner"
          ? b.user_joined_at && !b.expert_joined_at
            ? `${other.name} didn’t join within ${JOIN_GRACE_MINUTES} minutes of the start, so you get everything back.`
            : `The ${JOIN_GRACE_MINUTES} minutes to join are over.`
          : `You didn’t join within ${JOIN_GRACE_MINUTES} minutes of the start, so you’ve missed this session.`;
    } else {
      headline =
        away && viewer === "learner"
          ? `You can’t make it, so ${other.name} records the session for you. It’ll be here once it’s over.`
          : `The room opens ${JOIN_EARLY_MINUTES} minutes before the start. Come back then and press Join session.`;
      if (away) {
        notes.push(
          isExpert
            ? `${other.name} can’t make it, so it goes ahead as a recording for them. Join at the start time, press Start recording and do the look as planned, and you’re paid in full. If nothing is recorded, you aren’t paid, and you aren’t charged a fee. If ${other.name} joins after all and you don’t, you owe the no-show fee.`
            : `Made it after all? The room opens ${JOIN_EARLY_MINUTES} minutes before the start, and you can join in the first ${JOIN_GRACE_MINUTES} minutes.`,
        );
      }
    }
    const rules = `${
      isExpert
        ? `You both have ${JOIN_GRACE_MINUTES} minutes from the start to join. If you’re not there and ${other.name} is, ${other.name} gets everything back, you owe the no-show fee, and learners can’t see you until our team has looked into it. If ${other.name} isn’t, record the look for them (press Start recording in the session room), and you’re paid in full. If nothing is recorded, you aren’t paid, and you aren’t charged a fee.`
        : `You both have ${JOIN_GRACE_MINUTES} minutes from the start to join. If you’re not there, the session goes ahead as a recording for you, with no refund. If nothing is recorded, you get back what you paid, less ${fw.missed}, the card processing fee and any applicable taxes on them.`
    } ${
      isExpert
        ? "You start and stop the recording in the session room, with both people’s consent, and the learner keeps the replay."
        : `${other.name} starts and stops the recording in the session room, with your consent, and you keep the replay, in your library.`
    }`;
    return {
      open,
      headline,
      notes,
      button: open ? "Join session" : null,
      locked,
      readySaid: isExpert && ready,
      readySaidText: "You’ve said you’re ready.",
      rules,
      // When the room opens and when the minutes to join are up: the app asks again then, so Join appears on time.
      opensAt: new Date(Date.parse(b.starts_at) - JOIN_EARLY_MINUTES * 60_000).toISOString(),
      graceEndsAt: graceEnds(b),
      trouble: link("Trouble joining? Tell us", `/sessions/${b.id}?trouble=1#trouble`),
    };
  })();

  const lookCard = shown
    ? {
        title: viewer === "learner" ? "The look you booked" : `The look ${other.name} booked`,
        note: booked
          ? viewer === "learner"
            ? `As it was when you booked.${toCome ? ` It’s the look ${other.name} teaches you, even if they change it later.` : ""}`
            : !toCome
              ? "As it was when they booked."
              : changed
                ? `You’ve changed this look since. Teach it as it was when they booked: these photos${products.length > 0 ? ", and the products below" : ""}.`
                : "Teach it as it was when they booked, even if you change the look later."
          : null,
        name: viewer === "learner" ? other.name : "You",
        lookTitle: shown.title,
        before: mediaUrl(shown.photo_before),
        after: mediaUrl(shown.photo_front),
        facts: lookFacts.map(([label, value]) => ({ label, value })),
      }
    : null;

  const productsCard =
    products.length > 0
      ? {
          title: viewer === "learner" ? `The products ${other.name} uses (${products.length})` : `Products for this look (${products.length})`,
          intro:
            viewer === "learner"
              ? "Every product in the look, with its shade and where to buy it, to recreate it whenever you like."
              : b.status === "confirmed"
                ? "Have these ready for the session. The learner gets this list once it’s over."
                : "The learner has this list now the session is over.",
          items: products.map(appProduct),
        }
      : null;

  const replay =
    parts.length > 0
      ? {
          title: "Replay",
          note:
            parts.length > 1 && joinTries < 3
              ? b.status === "confirmed"
                ? `Recorded in ${parts.length} parts so far. They’re joined into one video once the session is over.`
                : `We’re joining these ${parts.length} parts into one video. It’ll be here shortly.`
              : null,
          // A part still being made ready to play in the app.
          waiting: "We’re getting this ready to play. It’ll be here shortly.",
          validHours: PASS_HOURS,
          parts,
        }
      : null;

  const missed =
    b.status === "no_show_both"
      ? {
          title: notRecorded(b) ? "Nothing was recorded" : "Neither of you joined",
          body: notRecorded(b)
            ? viewer === "learner"
              ? `${away ? "You couldn’t make it" : "You didn’t join"}, and no recording of the session was saved for you, so it counts as neither of you joining. What you paid is coming back to your card, less ${fw.missed}, the card processing fee and any applicable taxes on them: see Payment below.`
              : `${other.name} ${away ? "couldn’t make it" : "didn’t join"}, and no recording of the session was saved, so you won’t be paid for it, and you won’t be charged a fee.`
            : viewer === "learner"
              ? `The session didn’t go ahead. What you paid is coming back to your card, less ${fw.missed}, the card processing fee and any applicable taxes on them: see Payment below.`
              : "The session didn’t go ahead, so you won’t be paid for it, and you won’t be charged a fee.",
          button: viewer === "learner" ? link("Book another time", await bookAgainHref(b.id, b.expert_id)) : null,
        }
      : null;

  const after = afterDue
    ? {
        title: "How did it go?",
        intro:
          b.status === "no_show_user"
            ? `${other.name} didn’t join, so it was recorded for them. Tick what you did in the session, and send it. You’re paid in full once it’s in and ${other.name} has sent theirs, or ${REPORT_HOURS} hours after the session if they don’t.`
            : `Tick what you did in the session, and send it. Your pay for it goes once it’s in and ${other.name} has sent theirs, or ${REPORT_HOURS} hours after the session if they don’t.`,
        items: sessionAfterChecklist(lookKind, b.status === "no_show_user").map((i) => ({ id: i.id, text: i.text })),
        noteMissed: "What happened with the ones you didn’t tick?",
        noteOptional: "Anything to add? (optional)",
        noteHint: "Only our team reads this.",
        noteMax: CHECKLIST_NOTE_MAX,
        button: "Send",
      }
    : null;

  // The learner's checklist, and their REPORT_HOURS after the session to tell us something was missing
  // (lib/learner-checks.ts): on the site's payment page, as the site's session page links to it.
  const report = payment && viewer === "learner" ? await reportFor(payment.id) : undefined;
  const reportable = !!payment && viewer === "learner" && (await canReport(payment, user.id));
  const reportBy = payment ? await reportDeadline(payment) : null;
  const checked = payment && viewer === "learner" ? await learnerCheck(payment.id) : null;
  const check =
    viewer === "learner" && payment && (report || reportable || checked)
      ? {
          title: b.status === "completed" ? "How was the session?" : b.status === "no_show_user" ? "How was the recording?" : "Something wrong with the session?",
          ...(report
            ? {
                body: `You reported a problem ${when(report.created_at)}. ${report.status === "open" ? "Our team is looking into it and will get back to you." : "Our team has decided what happens."}`,
                until: null,
                untilLabel: null,
                button: link("See the payment", `/payments/${payment.id}`),
              }
            : checked
              ? {
                  body: `You sent its checklist ${when(checked.created_at)}: it had everything. Thank you.`,
                  until: null,
                  untilLabel: null,
                  button: reportable ? link("Something wrong since?", `/payments/${payment.id}#check`) : null,
                }
              : {
                  body: wentAhead
                    ? `${b.status === "no_show_user" ? "Watch the recording, and tick" : "Tick"} its checklist by ${reportBy ? when(reportBy) : `${REPORT_HOURS} hours after it`}, so we know it had everything. If something was missing, tell us there, and the artist isn’t paid for the session until our team has looked into it. Once it’s sent, you can’t report a problem with it later.`
                    : `If something went wrong, tell us by ${reportBy ? when(reportBy) : `${REPORT_HOURS} hours after it`}, and our team will look into it.`,
                  until: reportBy,
                  untilLabel: wentAhead ? "Time left to tick the checklist" : "Time left to report a problem",
                  button: link(wentAhead ? "Open the checklist" : "Report a problem", `/payments/${payment.id}#check`),
                }),
        }
      : null;

  return {
    id: b.id,
    side: viewer,
    chip: { text: bookingLabel(b, viewer), strong: b.status === "confirmed" && !moving },
    // As on the site: the look's title on its own, then "Live with X, <when>, for <length>".
    title: look ? look.title : `Live session with ${other.name}`,
    lede: `${look ? `Live with ${other.name}, ` : ""}${when(b.starts_at)}, for ${lengthWords(b.minutes)}`,
    changed:
      changed && toCome
        ? `You’ve changed this look since ${other.name} booked it. Teach it as they booked it: see the look as booked below.`
        : null,
    needs,
    ready: readyCard,
    join,
    look: lookCard,
    products: productsCard,
    noRecording:
      b.status === "no_show_user" && segments.length === 0 && viewer === "learner"
        ? "There’s no recording here yet. If it doesn’t appear soon, tell us in the checklist below, and our team will look into it."
        : null,
    paused: replayPaused
      ? { title: "Your replay is paused", body: "Your bank took back what you paid for this session, so its recording is paused until you pay what you owe." }
      : null,
    replay,
    missed,
    after,
    check,
    // Everything else on the site's page: moving or cancelling it, the payment, the learner's checklist and reporting a
    // problem.
    details: link("Payment, changes and help", `/sessions/${b.id}`),
  };
}

export type AppSessionPage = Awaited<ReturnType<typeof appSessionPage>>;
