import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getProducts } from "@/lib/queries";
import { ProductRow } from "@/components/ProductList";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import {
  getBooking,
  settleBookings,
  canJoin,
  cancelPreview,
  hasStarted,
  stillOn,
  inOvertime,
  bookingLabel,
  beforeCutoff,
  canReschedule,
  canAskToMove,
  canSayCantMakeIt,
  pastGrace,
  askTimesByNow,
  bookAgainHref,
  awaitingFreeTimes,
  moveCutoff,
  awaitingPick,
  freeTimesDeadline,
  freeTimesOf,
  pickChoices,
  pickDeadline,
  requestDeadline,
  BOOKING_WINDOW_DAYS,
  CUTOFF_HOURS,
  JOIN_EARLY_MINUTES,
  JOIN_GRACE_MINUTES,
  MOVE_ANSWER_HOURS,
} from "@/lib/bookings";
import { getPayment } from "@/lib/payments";
import { EXPERT_FEE_RATE, formatUsd, withCardFee } from "@/lib/money";
import { taxLabel } from "@/lib/sales-tax";
import { CANCEL_PERCENT, NO_SHOW_FEE_PERCENT, REPORT_HOURS, lengthWords } from "@/lib/booking-rules";
import { shareState } from "@/lib/payouts";
import { shareWords } from "@/lib/share-words";
import { canReport, reportDeadline, reportFor } from "@/lib/problem-reports";
import { learnerCheck } from "@/lib/learner-checks";
import { afterChecklistDue, readyToTeach, sessionChecklist, type SentChecklist } from "@/lib/checklists";
import { SESSION_BEFORE_CHECKLIST } from "@/lib/checklist-items";
import { mediaUrl } from "@/lib/media";
import { isPlaylist } from "@/lib/storage-keys";
import { StoredVideo } from "@/components/StoredVideo";
import { AnswerForms, CancelSessionForm, CantMakeItForm, MoveSessionForm, NotFreeForm, PickTimeForm } from "@/components/CancelSessionForm";
import { TroubleJoining } from "@/components/TroubleJoining";
import { SessionAfterForm, SessionReadyForm } from "@/components/Checklists";
import { Countdown } from "@/components/Countdown";
import { ZoneFirst } from "@/components/ZoneFirst";
import { CheckCircle, Cross } from "@/components/icons";
import { BackLink, BeforeAfter, PageSkeleton, formatWhen } from "@/components/ui";
import { changedSince, getSnapshot } from "@/lib/snapshots";
import { CARD_WORKS, TAX_GIVEN } from "@/lib/card-sql";

export const metadata = { title: "Live session" };

/** What the artist ticked off after the session, and their note: for them, and for our team. */
function SentAfter({ sent, mine, timezone }: { sent: SentChecklist; mine: boolean; timezone: string }) {
  return (
    <section aria-labelledby="after-h" className="flex flex-col gap-4">
      <h2 id="after-h" className="display display-4 scroll-mt-24 text-ink">
        {mine ? "Your checklist after the session" : "The artist’s checklist after the session"}
      </h2>
      <ul role="list" className="flex flex-col gap-2.5">
        {sent.items.map((i) => (
          <li key={i.id} className={`flex gap-3 text-small ${i.ticked ? "text-ink" : "text-ink-2"}`}>
            {i.ticked ? <CheckCircle className="mt-0.5 size-[18px] shrink-0 text-sage" /> : <Cross className="mt-0.5 size-[18px] shrink-0 text-danger" />}
            <span>
              <span className="sr-only">{i.ticked ? "Ticked: " : "Not ticked: "}</span>
              {i.text}
            </span>
          </li>
        ))}
      </ul>
      {sent.note && (
        <p className="max-w-[36rem] text-small text-ink-2">
          <span className="font-semibold text-ink">{mine ? "Your note: " : "Their note: "}</span>
          {sent.note}
        </p>
      )}
      <p className="text-label text-ink-2">Sent {formatWhen(sent.created_at, timezone)}</p>
    </section>
  );
}

async function SessionDetail({ params, searchParams }: { params: PageProps<"/sessions/[id]">["params"]; searchParams: PageProps<"/sessions/[id]">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser(undefined, `/sessions/${id}`);
  await settleBookings();
  const b = await getBooking(id);
  if (!b || (b.user_id !== user.id && b.expert_id !== user.id && user.role !== "admin")) notFound();
  const isExpert = user.id === b.expert_id;
  const viewer = isExpert ? "artist" : user.id === b.user_id ? "learner" : "other";
  const other = (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", isExpert ? b.user_id : b.expert_id))!;
  const payment = b.payment_id ? await getPayment(b.payment_id) : undefined;
  const when = (iso: string) => formatWhen(iso, user.timezone);
  // What the artist keeps from it, from the ledger: their share, less anything taken back (a refund, or the part they
  // aren't paid when the learner didn't join). Before it's paid the ledger has nothing yet: their share as it stands.
  const kept = payment
    ? await one<{ n: number; cents: number | null }>(
        "SELECT COUNT(*) AS n, SUM(amount_cents) AS cents FROM ledger WHERE payment_id = ? AND type IN ('earning','reversal')",
        payment.id,
      )
    : undefined;
  const owed = !payment ? 0 : kept?.n ? (kept.cents ?? 0) : payment.refunded_cents > 0 ? 0 : payment.expert_net_cents;
  // The refund that came with what happened to the session (a cancellation, a missed session), not one our team made.
  const autoRefund = payment ? !!await one("SELECT 1 FROM refunds WHERE payment_id = ? AND admin_id IS NULL", payment.id) : false;
  // What came out of the artist's share in refunds our team made on the admin page.
  const staffTaken = payment ? ((await one<{ c: number }>("SELECT COALESCE(SUM(artist_cents), 0) AS c FROM refunds WHERE payment_id = ? AND admin_id IS NOT NULL", payment.id))?.c ?? 0) : 0;
  // Still to come or under way, running over included (the artist finishes the look: the user, 2026-12-15).
  const upcoming = stillOn(b);
  const overtime = inOvertime(b);
  const started = hasStarted(b);
  const joinable = canJoin(b, isExpert ? "artist" : viewer === "learner" ? "learner" : undefined);
  // Past the minutes to join, for whoever wasn't there (the user, 2026-12-13): the learner gets it as a recording.
  const graceOver = pastGrace(b);
  // The learner said they can't make it (within 24 hours): it goes ahead as a recording for them.
  const away = !!b.learner_away_at;
  // When a learner asked now would have to send their free times by: the artist sees it before asking.
  const askTimesBy = askTimesByNow(b);
  // The artist can't make it (the user, 2026-12-12): the learner sends the times they're free, then the artist picks one.
  // The booked time stands until then.
  const moving = b.status === "confirmed" && !!b.move_asked_at;
  const timesDue = awaitingFreeTimes(b) ? freeTimesDeadline(b) : null;
  const pickDue = awaitingPick(b) ? pickDeadline(b) : null;
  const cutoff = when(new Date(Date.parse(b.starts_at) - CUTOFF_HOURS * 3_600_000).toISOString());
  // The learner wasn't free at another time, so the booked time stands: the artist keeps it or cancels it.
  const lapsed = b.status === "confirmed" && !!b.move_lapsed_at && !b.moved_at;
  // What the artist owes for this session (lib/bookings.ts): they cancelled, moved it and no new time was chosen, or
  // didn't join. Sessions from before 2026-12-12 had a deduction instead.
  const owes =
    (await one<{ c: number }>(
      "SELECT COALESCE(-SUM(amount_cents), 0) AS c FROM ledger WHERE type = 'charge' AND charge_key IN (?, ?, ?)",
      `cancel:${b.id}`, `not-rebooked:${b.id}`, `no-show:${b.id}`,
    ))!.c + ((await one<{ cents: number }>("SELECT amount_cents AS cents FROM deductions WHERE booking_id = ?", b.id))?.cents ?? 0);
  // A time the learner asked for that waits for the artist (the user, 2026-12-11): the card held until they confirm.
  const requested = b.status === "requested";
  const answerBy = requested ? requestDeadline(b) : null;
  const notBooked = b.status === "not_confirmed" || b.status === "withdrawn";
  // Not booked after all: whether the learner can choose another time with the same artist.
  const rebook =
    viewer === "learner" &&
    notBooked &&
    !!(await one(
      `SELECT 1 FROM expert_profiles e JOIN users u ON u.id = e.user_id WHERE e.user_id = ? AND e.live_enabled = 1 AND e.hidden_at IS NULL AND u.suspended_at IS NULL AND ${CARD_WORKS("e")} AND ${TAX_GIVEN("e")}`,
      b.expert_id,
    ));
  // Its look's booking page while it's taught live, else the artist's list of the looks they teach live.
  const rebookHref = rebook ? await bookAgainHref(b.id, b.expert_id) : "";
  // The learner wasn't free at another time (they said so), rather than not answering in time.
  const saidNotFree = !!b.move_lapsed_at && !!(await one("SELECT 1 FROM events WHERE subject = 'booking' AND subject_id = ? AND kind = 'learner_not_free'", b.id));
  // The artist confirmed, but the learner's card was declined when it was charged (answerRequest): not a no from the artist.
  const cardFailed = b.status === "not_confirmed" && !!(await one("SELECT 1 FROM events WHERE subject = 'booking' AND subject_id = ? AND kind = 'card_failed'", b.id));
  const total = payment ? formatUsd(payment.total_cents) : "";
  const segments = await all<{ file_id: string; path: string }>(
    "SELECT r.file_id, f.path FROM recordings r JOIN files f ON f.id = r.file_id WHERE r.booking_id = ? ORDER BY r.created_at",
    b.id,
  );
  // The artist's checklists (lib/checklists.ts): they say they're ready before joining, and tick off the session after.
  const sessionOn = upcoming;
  const ready = isExpert && sessionOn ? await readyToTeach(b.id) : true;
  const wentAhead = b.status === "completed" || b.status === "no_show_user";
  const afterDue = wentAhead && await afterChecklistDue(b.id);
  const afterSent = wentAhead && viewer !== "learner" ? await sessionChecklist(b.id, "session_after") : null;
  // Where the artist's pay for it stands (payouts.saleStates).
  const pay = isExpert && payment && (b.status === "completed" || b.status === "no_show_user") ? await shareState(b.expert_id, payment.id) : null;
  const payNote = pay ? shareWords(pay.state, when) : "";
  // The learner's REPORT_HOURS after the session to tell us something went wrong (lib/problem-reports.ts).
  const report = payment && viewer === "learner" ? await reportFor(payment.id) : undefined;
  const reportable = !!payment && viewer === "learner" && await canReport(payment, user.id);
  const reportBy = payment ? await reportDeadline(payment) : null;
  // The learner's checklist for it (lib/learner-checks.ts), once they've sent it.
  const checked = payment && viewer === "learner" ? await learnerCheck(payment.id) : null;
  const artistFault = b.status === "cancelled_by_expert" || b.status === "cancelled_by_expert_late" || b.status === "no_show_expert";
  // The look it's booked for (the user, 2026-12-12), and its products: the learner gets them once the session is
  // scheduled, that is confirmed by the artist, and keeps them after. Both as the learner booked it (lib/snapshots.ts;
  // the user, 2026-12-15, after Etsy): the artist may have changed the look since, and teaches the version booked.
  // Sessions booked before versions were kept show the look as it is now.
  const booked = await getSnapshot(b.snapshot_id);
  const current = b.look_id ? await one<{ id: string; title: string }>("SELECT id, title FROM looks WHERE id = ?", b.look_id) : undefined;
  const look = booked ? { id: booked.look_id, title: booked.title } : current;
  const scheduled = ["confirmed", "completed", "no_show_user"].includes(b.status);
  const products = !scheduled ? [] : booked ? booked.products : current ? await getProducts(current.id) : [];
  // Changed since: the artist (and our team) hear it's the booked version to teach, while the session is still to come.
  const changed = !!booked && viewer !== "learner" && (await changedSince(booked));
  const toCome = ["requested", "confirmed"].includes(b.status);

  return (
    <div className="container-page max-w-[760px] pt-6 md:pt-10">
      <BackLink href="/sessions">All sessions</BackLink>
      {sp.booked && viewer === "learner" && b.status === "confirmed" && (
        <p className="notice notice-success mb-6" role="status">
          It’s a date. You’re booked, and it’s saved under Sessions.
        </p>
      )}
      {sp.requested && requested && viewer === "learner" && (
        <p className="notice notice-success mb-6" role="status">
          Request sent. {total} is reserved on your card, not charged, until {other.name} confirms.
        </p>
      )}
      {sp.withdrawn && viewer === "learner" && (
        <p className="notice notice-success mb-6" role="status">
          Request withdrawn. Nothing was charged, and the amount reserved on your card has been released.
        </p>
      )}
      {sp.confirmed && isExpert && b.status === "confirmed" && (
        <p className="notice notice-success mb-6" role="status">
          Confirmed. It’s booked, and {other.name} has been told.
        </p>
      )}
      {sp.declined && isExpert && (
        <p className="notice notice-success mb-6" role="status">
          Declined. {other.name} has been told, and nothing was charged.
        </p>
      )}
      {sp.cancelled && viewer === "learner" && (
        <p className="notice notice-success mb-6" role="status">
          Session cancelled.
          {payment?.refunded_cents ? ` ${formatUsd(payment.refunded_cents)} is on its way back to you.` : ""}
        </p>
      )}
      {sp.cancelled && isExpert && (
        <p className="notice notice-success mb-6" role="status">
          Session cancelled. {other.name} has been told, and gets everything back.
        </p>
      )}
      {sp.asked && isExpert && moving && (
        <p className="notice notice-success mb-6" role="status">
          Done. {other.name} has been asked for the times they’re free, and has until {when(freeTimesDeadline(b) ?? askTimesBy)} to send them.
        </p>
      )}
      {sp.timesSent && viewer === "learner" && (
        <p className="notice notice-success mb-6" role="status">
          Sent. {other.name} has until {when(pickDeadline(b) ?? askTimesBy)} to pick one of your times.
        </p>
      )}
      {sp.notFree && viewer === "learner" && (
        <p className="notice notice-success mb-6" role="status">
          Done. Your session stays at {when(b.starts_at)}, and {other.name} has been told.
        </p>
      )}
      {sp.away && viewer === "learner" && away && (
        <p className="notice notice-success mb-6" role="status">
          Done. {other.name} has been told, and the session will be recorded for you.
        </p>
      )}
      {(sp.moved || sp.picked) && b.moved_at && (
        <p className="notice notice-success mb-6" role="status">
          Your session has moved to {when(b.starts_at)}. {other.name} has been told.
        </p>
      )}
      <span className={b.status === "confirmed" && !moving ? "chip chip-strong" : "chip"}>{bookingLabel(b, viewer)}</span>
      <h1 className="display display-2 mt-4 text-ink">{look ? `${look.title}, live with ${other.name}` : `Live session with ${other.name}`}</h1>
      <p className="lede mt-3">
        {when(b.starts_at)}, for {lengthWords(b.minutes)}
      </p>
      {changed && toCome && viewer === "artist" ? (
        <p className="notice notice-warn mt-5" role="note">
          You’ve changed this look since {other.name} booked it. Teach it as they booked it:{" "}
          <a href="#look-h" className="link font-semibold">
            see the look as booked
          </a>
          .
        </p>
      ) : null}

      <div className="mt-10 flex flex-col gap-10">
        {requested && answerBy && (
          <section className="card flex flex-col gap-4 p-6 md:p-8" aria-labelledby="ask-h">
            {isExpert ? (
              <>
                <h2 id="ask-h" className="display display-4 text-ink">
                  {other.name} asked for this time
                </h2>
                <Countdown until={answerBy} label="Time left to confirm or decline" className="self-start" />
                <p className="max-w-[36rem] text-body text-ink-2">
                  Confirm it by {when(answerBy)} and it’s booked: {other.name}’s card is charged then. If you decline, or don’t
                  answer in time, nothing is charged and they can choose another time.
                </p>
                <AnswerForms
                  bookingId={b.id}
                  learner={other.name}
                  declineConsequence={`${other.name} is told, nothing is charged, and they can choose another time.`}
                />
              </>
            ) : (
              <>
                <h2 id="ask-h" className="display display-4 text-ink">
                  Waiting for {viewer === "learner" ? other.name : "the artist"} to confirm
                </h2>
                <Countdown until={answerBy} label="Time left for the artist to confirm" className="self-start" />
                <p className="max-w-[36rem] text-body text-ink-2">
                  {viewer === "learner"
                    ? `${other.name} has until ${when(answerBy)} to confirm this time, and nobody else can book it meanwhile. ${total} is reserved on your card, not charged. If ${other.name} can’t make it, or doesn’t answer in time, it’s released and you can choose another time.`
                    : `${other.name} has until ${when(answerBy)} to confirm it. The payment is reserved on the learner’s card, not charged.`}
                </p>
                {viewer === "learner" && (
                  <CancelSessionForm bookingId={b.id} withdraw consequence="Nothing is charged, and the amount reserved on your card is released." />
                )}
              </>
            )}
          </section>
        )}

        {notBooked && (
          <section className="card flex flex-col gap-4 p-6 md:p-8" aria-labelledby="off-h">
            <h2 id="off-h" className="display display-4 text-ink">
              {b.status === "withdrawn"
                ? viewer === "learner"
                  ? "You withdrew this request"
                  : `${isExpert ? other.name : "The learner"} withdrew this request`
                : cardFailed
                  ? viewer === "learner"
                    ? "Your card couldn’t be charged"
                    : `${isExpert ? `${other.name}’s` : "The learner’s"} card couldn’t be charged`
                : viewer === "learner"
                  ? b.declined_reason === "look"
                    ? `${look ? `“${look.title}”` : "This look"} can’t be booked live right now`
                    : b.declined_reason === "artist"
                      ? `${other.name} isn’t taking live sessions right now`
                      : `${other.name} didn’t confirm this time`
                  : "Not confirmed"}
            </h2>
            <p className="max-w-[36rem] text-body text-ink-2">
              {viewer === "learner"
                ? `${cardFailed ? `${other.name} confirmed this time, but your card was declined when we charged it, so it isn’t booked. ` : ""}Nothing was charged, and the amount reserved on your card has been released. It can take a few days to disappear from your statement.`
                : isExpert
                  ? `It wasn’t booked, so ${other.name} wasn’t charged and the time is open again.`
                  : "It wasn’t booked, so the learner wasn’t charged."}
            </p>
            {viewer === "learner" &&
              (rebook ? (
                <Link href={rebookHref} className="btn btn-primary self-start">
                  {rebookHref.includes("?look=") ? "Choose another time" : `See what ${other.name} teaches live`}
                </Link>
              ) : (
                <Link href="/matches" className="btn btn-secondary self-start">
                  See my matches
                </Link>
              ))}
          </section>
        )}

        {/* The artist can't make it: the learner sends the times they're free (the user, 2026-12-12) or keeps the booked
            time, and only the artist can cancel while it's under way (the user, 2026-12-13). */}
        {timesDue && (
          <section className="card flex flex-col gap-4 p-6 md:p-8" aria-labelledby="move-h">
            {viewer === "learner" ? (
              <>
                <h2 id="move-h" className="display display-4 text-ink">
                  {other.name} can’t make this time
                </h2>
                <Countdown until={timesDue} label="Time left to send your free times" className="self-start" />
                <p className="max-w-[36rem] text-body text-ink-2">
                  Send the times you’re free over the next {BOOKING_WINDOW_DAYS} days by {when(timesDue)}. {other.name} picks one,
                  and that becomes your new time. Not free at another time? Keep the booked time. If {other.name} can’t make it, it’s
                  up to them to cancel, and you get everything back. If you don’t answer in time, your session stays as booked.
                </p>
                <div className="flex flex-wrap items-start gap-3">
                  <Link href={`/sessions/${b.id}/free-times`} className="btn btn-primary">
                    Send my free times
                  </Link>
                  <NotFreeForm
                    bookingId={b.id}
                    consequence={`Your session stays at ${when(b.starts_at)}, and ${other.name} is told. They can keep it or cancel it, and if they cancel, you get everything back.`}
                  />
                </div>
              </>
            ) : (
              <>
                <h2 id="move-h" className="display display-4 text-ink">
                  Waiting for {isExpert ? `${other.name}’s` : "the learner’s"} free times
                </h2>
                <Countdown until={timesDue} label="Time left for the learner to send free times" className="self-start" />
                <p className="max-w-[36rem] text-body text-ink-2">
                  {isExpert
                    ? `${other.name} has until ${when(timesDue)} to send the times they’re free. Then you have ${MOVE_ANSWER_HOURS} hours to pick one, never later than ${cutoff}. If they’re not free at another time, or don’t send any in time, the booked time stands, and you keep it or cancel it.`
                    : `The artist can’t make it. The learner has until ${when(timesDue)} to send the times they’re free.`}
                </p>
                {/* They can still cancel meanwhile, under the usual rules (cancelBooking): only more than 24 hours before. */}
                {isExpert && cancelPreview(b, "expert", payment).allowed && (
                  <div className="border-t border-line pt-5">
                    <CancelSessionForm bookingId={b.id} label="Cancel it instead" consequence={cancelPreview(b, "expert", payment).message} />
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* The learner sent their free times: the artist picks one, or cancels (the user, 2026-12-12). */}
        {pickDue && (
          <section className="card flex flex-col gap-5 p-6 md:p-8" aria-labelledby="pick-h">
            {isExpert ? (
              <>
                <div>
                  <h2 id="pick-h" className="display display-4 text-ink">
                    Pick a new time
                  </h2>
                  <Countdown until={pickDue} label="Time left to pick a new time" className="mt-3" />
                  <p className="mt-2 max-w-[36rem] text-body text-ink-2">
                    {other.name} sent the times they’re free. Pick one by {when(pickDue)} and the session moves there for good. If
                    none works, cancel it. If you don’t pick one in time, it counts as you cancelling: {other.name} gets everything
                    back, and you owe the cancellation fee.
                  </p>
                </div>
                <ZoneFirst current={user.timezone} confirmedBefore={!!user.timezone_set_at} before="before you pick a new time">
                  <PickTimeForm
                    bookingId={b.id}
                    timezone={user.timezone}
                    choices={(await pickChoices(b)).map((c) => ({ iso: c.startsAt, label: when(c.startsAt), free: c.free }))}
                  />
                </ZoneFirst>
                <div className="border-t border-line pt-5">
                  <CancelSessionForm bookingId={b.id} label="None work: cancel it" consequence={cancelPreview(b, "expert", payment).message} />
                </div>
              </>
            ) : (
              <>
                <h2 id="pick-h" className="display display-4 text-ink">
                  Waiting for {viewer === "learner" ? other.name : "the artist"} to pick a new time
                </h2>
                <Countdown until={pickDue} label="Time left for the artist to pick a new time" className="self-start" />
                <p className="max-w-[36rem] text-body text-ink-2">
                  {viewer === "learner"
                    ? `You sent ${freeTimesOf(b).length} time${freeTimesOf(b).length === 1 ? "" : "s"}. ${other.name} has until ${when(pickDue)} to pick one. If they don’t, the session is off and you get everything back.`
                    : `The learner sent their free times. The artist has until ${when(pickDue)} to pick one.`}
                </p>
              </>
            )}
          </section>
        )}

        {/* The artist reads the before-session checklist and says they're ready: they can't join until they have. */}
        {isExpert && sessionOn && !ready && (
          <section className="card flex flex-col gap-5 p-6 md:p-8" aria-labelledby="ready-h">
            <div>
              <h2 id="ready-h" className="display display-4 scroll-mt-24 text-ink">
                Before you join
              </h2>
              <p className="mt-2 max-w-[36rem] text-body text-ink-2">Read this, then say you’re ready. You can join once you have.</p>
            </div>
            <ul role="list" className="flex flex-col gap-2.5">
              {SESSION_BEFORE_CHECKLIST.map((i) => (
                <li key={i.id} className="flex gap-3 text-small text-ink">
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-rose-700" />
                  {i.text}
                </li>
              ))}
            </ul>
            <SessionReadyForm bookingId={b.id} />
          </section>
        )}

        {upcoming && !moving && (
          <section className="card flex flex-col gap-4 p-6 md:p-8" aria-label="Joining">
            {joinable && ready ? (
              <>
                <p className="display display-4 text-ink">{viewer === "other" ? "The session room is open." : "Your session room is open. Come on in."}</p>
                {overtime && (
                  <p className="max-w-[36rem] text-body text-ink-2">
                    {isExpert
                      ? "The booked time is up. If the look isn’t finished, come back in and finish it."
                      : `The booked time is up, but ${other.name} is still finishing the look.${viewer === "learner" ? " Come back in to see the rest." : ""}`}
                  </p>
                )}
                {away && (
                  <p className="max-w-[36rem] text-body text-ink-2">
                    {isExpert
                      ? `${other.name} can’t make it, so it’s recorded for them. Join and do the look as planned: recording starts at the start time.`
                      : viewer === "learner"
                        ? `You said you can’t make it, so ${other.name} records it for you. Made it after all? You can still join.`
                        : `The learner said they can’t make it, so ${other.name} records it for them.`}
                  </p>
                )}
                {isExpert && !away && graceOver && !b.user_joined_at && (
                  <p className="max-w-[36rem] text-body text-ink-2">
                    {`${other.name} didn’t join within ${JOIN_GRACE_MINUTES} minutes, so carry on with the look: it’s recorded for them, and you’re paid in full.`}
                  </p>
                )}
                {/* Only the two of them can go in: the room isn't open to our team (room/page.tsx). */}
                {viewer !== "other" && (
                  <Link href={`/sessions/${b.id}/room`} className="btn btn-primary btn-lg self-start">
                    Join session
                  </Link>
                )}
              </>
            ) : joinable ? (
              <p className="text-body text-ink">
                Your session room is open.{" "}
                <a href="#ready-h" className="link font-semibold">
                  Say you’re ready
                </a>{" "}
                to join.
              </p>
            ) : graceOver ? (
              <p className="text-body text-ink">
                {viewer === "learner"
                  ? `You didn’t join within ${JOIN_GRACE_MINUTES} minutes of the start, so ${other.name} is recording the session for you. It’ll be here once it’s over.`
                  : isExpert
                    ? `You didn’t join within ${JOIN_GRACE_MINUTES} minutes of the start, so you’ve missed this session.`
                    : `The ${JOIN_GRACE_MINUTES} minutes to join are over.`}
              </p>
            ) : (
              <>
                <p className="text-body text-ink">
                  {away && viewer === "learner"
                    ? `You said you can’t make it, so ${other.name} records the session for you. It’ll be here once it’s over.`
                    : `The room opens ${JOIN_EARLY_MINUTES} minutes before the start.${viewer === "other" ? "" : " Come back then and press Join session."}`}
                </p>
                {away && (
                  <p className="max-w-[36rem] text-small text-ink-2">
                    {isExpert
                      ? `${other.name} can’t make it, so it goes ahead as a recording for them. Join at the start time and do the look as planned: recording starts then, and you’re paid in full.`
                      : viewer === "learner"
                        ? `Made it after all? The room opens ${JOIN_EARLY_MINUTES} minutes before the start, and you can join in the first ${JOIN_GRACE_MINUTES} minutes.`
                        : `The learner said they can’t make it, so ${other.name} records it for them.`}
                  </p>
                )}
              </>
            )}
            {isExpert && ready && (
              <p className="flex items-center gap-2 text-small text-sage">
                <CheckCircle className="size-[18px] shrink-0" />
                You’ve said you’re ready.
              </p>
            )}
            <p className="text-small text-ink-2">
              {isExpert
                ? `You both have ${JOIN_GRACE_MINUTES} minutes from the start to join. If you’re not there and ${other.name} is, ${other.name} gets everything back and you owe the no-show fee. If ${other.name} isn’t, carry on with the look: it’s recorded for them, and you’re paid in full.`
                : viewer === "learner"
                  ? `You both have ${JOIN_GRACE_MINUTES} minutes from the start to join. If you’re not there, the session goes ahead as a recording for you, with no refund.`
                  : `Both have ${JOIN_GRACE_MINUTES} minutes from the start to join. A learner who isn’t there gets it as a recording.`}{" "}
              It’s recorded with both people’s consent, and {isExpert ? "the learner keeps the replay." : viewer === "learner" ? "you keep the replay, in your library." : "the learner keeps the replay."}
            </p>
            {viewer !== "other" && <TroubleJoining bookingId={b.id} other={other.name} open={!!sp.trouble} />}
          </section>
        )}

        {booked ? (
          <section className="card p-5 md:p-6" aria-labelledby="look-h">
            <h2 id="look-h" className="display display-4 text-ink">
              {viewer === "learner" ? "The look you booked" : viewer === "artist" ? `The look ${other.name} booked` : "The look as booked"}
            </h2>
            <p className="mt-1 text-small text-ink-2">
              {/* "Teach it" only while it's still to come; products show once it's confirmed. */}
              {viewer === "learner"
                ? `As it was when you booked.${toCome ? ` It’s the look ${other.name} teaches you, even if they change it later.` : ""}`
                : viewer === "artist"
                  ? !toCome
                    ? "As it was when they booked."
                    : changed
                      ? `You’ve changed this look since. Teach it as it was when they booked: these photos${products.length > 0 ? ", and the products below" : ""}.`
                      : "Teach it as it was when they booked, even if you change the look later."
                  : changed
                    ? "The artist has changed this look since it was booked."
                    : "As it was when the learner booked."}
            </p>
            <div className="mt-4 max-w-[22rem]">
              <BeforeAfter before={booked.photo_before} after={booked.photo_front} name={viewer === "learner" ? other.name : viewer === "artist" ? "You" : "The artist"} size="sm" />
            </div>
          </section>
        ) : null}

        {products.length > 0 && (
          <section className="card p-5 md:p-6" aria-labelledby="products-h">
            <h2 id="products-h" className="display display-4 text-ink">
              {viewer === "learner" ? `The products ${other.name} uses (${products.length})` : `Products for this look (${products.length})`}
            </h2>
            <p className="mt-1 text-small text-ink-2">
              {viewer === "learner"
                ? "Every product in the look, with its shade and where to buy it, so you can follow along."
                : "The learner has this list now the session is confirmed."}
            </p>
            <ul role="list" className="mt-2 divide-y divide-line">
              {products.map((p) => (
                <ProductRow key={p.id} p={p} />
              ))}
            </ul>
          </section>
        )}

        {b.status === "no_show_user" && segments.length === 0 && viewer !== "artist" && (
          <p className="notice notice-info">
            {viewer === "learner"
              ? "There’s no recording here yet. If it doesn’t appear soon, tell us in the checklist below, and our team will look into it."
              : "There’s no recording of this session."}
          </p>
        )}

        {segments.length > 0 && (
          <section className="flex flex-col gap-4" aria-labelledby="rec-h">
            <h2 id="rec-h" className="display display-4 text-ink">
              Replay
            </h2>
            {segments.map((s, i) => (
              <div key={s.file_id}>
                {segments.length > 1 && <p className="mb-2 text-small font-semibold">Part {i + 1}</p>}
                <StoredVideo
                  controls
                  watchOnly
                  preload="metadata"
                  className="aspect-video w-full rounded-[14px] bg-ink"
                  src={mediaUrl(s.file_id)!}
                  hls={isPlaylist(s.path)}
                />
              </div>
            ))}
          </section>
        )}

        {b.status === "no_show_both" && (
          <section className="card flex flex-col gap-4 p-6 md:p-8" aria-labelledby="missed-h">
            <h2 id="missed-h" className="display display-4 text-ink">
              {viewer === "other" ? "Neither of them joined" : "Neither of you joined"}
            </h2>
            <p className="max-w-[36rem] text-body text-ink-2">
              {viewer === "learner"
                ? "The session didn’t go ahead. What you paid is coming back to your card, less the card processing fee and the service fee: see Payment below."
                : isExpert
                  ? "The session didn’t go ahead, so you won’t be paid for it, and you won’t be charged a fee."
                  : "The session didn’t go ahead. The learner was refunded, less the card processing fee and their service fee, and the artist wasn’t charged."}
            </p>
            {viewer === "learner" && (
              <Link href={await bookAgainHref(b.id, b.expert_id)} className="btn btn-primary self-start">
                Book another time
              </Link>
            )}
          </section>
        )}

        {/* After the session the artist ticks off what they did; their pay for it waits for it (lib/checklists.ts). */}
        {isExpert && afterDue && (
          <section className="card flex flex-col gap-5 p-6 md:p-8" aria-labelledby="after-h">
            <div>
              <h2 id="after-h" className="display display-4 scroll-mt-24 text-ink">
                How did it go?
              </h2>
              <p className="mt-2 max-w-[36rem] text-body text-ink-2">
                {b.status === "no_show_user"
                  ? `${other.name} didn’t join, so it was recorded for them. Tick what you did in the session, and send it. You’re paid in full once it’s in and ${other.name}’s ${REPORT_HOURS} hours to report a problem are up.`
                  : `Tick what you did in the session, and send it. Your pay for it goes once it’s in and ${other.name}’s ${REPORT_HOURS} hours to report a problem are up.`}
              </p>
            </div>
            <SessionAfterForm bookingId={b.id} recorded={b.status === "no_show_user"} />
          </section>
        )}
        {afterSent && <SentAfter sent={afterSent} mine={isExpert} timezone={user.timezone} />}
        {viewer === "other" && afterDue && (
          <p className="notice notice-info">The artist hasn’t sent their checklist for this session yet. Their pay for it waits until they do.</p>
        )}

        {payment && (
          <section aria-labelledby="pay-h">
            <h2 id="pay-h" className="display display-4 mb-5 text-ink">
              Payment
            </h2>
            {/* Not booked after all: the hold was let go. */}
            {payment.status === "released" ? (
              <p className="max-w-[28rem] text-body text-ink-2">
                {isExpert
                  ? "It wasn’t booked, so there’s nothing to pay out."
                  : `Nothing was charged, and the amount reserved on ${viewer === "learner" ? "your" : "the learner’s"} card has been released.`}
              </p>
            ) : (
              <dl className="receipt max-w-[28rem]">
                {isExpert ? (
                  <>
                    <div>
                      <dt>Your price</dt>
                      <dd>{formatUsd(payment.price_cents)}</dd>
                    </div>
                    <div>
                      <dt>Service fee, {Math.round(EXPERT_FEE_RATE * 100)}%</dt>
                      <dd>−{formatUsd(payment.expert_fee_cents)}</dd>
                    </div>
                    {/* Your half of payment processing: what's left once the fee is off (none on payments made before it was shared). */}
                    {payment.price_cents - payment.expert_fee_cents - payment.expert_net_cents > 0 && (
                      <div>
                        <dt>Payment processing</dt>
                        <dd>−{formatUsd(payment.price_cents - payment.expert_fee_cents - payment.expert_net_cents)}</dd>
                      </div>
                    )}
                    {/* GST/HST on those two, for an artist living in Canada (payments.applyArtistFeeTax). */}
                    {(payment.expert_tax_cents ?? 0) > 0 && (
                      <div>
                        <dt>{payment.expert_tax_province ? taxLabel(payment.expert_tax_province) : "GST/HST"} on our fees</dt>
                        <dd>−{formatUsd(payment.expert_tax_cents ?? 0)}</dd>
                      </div>
                    )}
                    {/* Refunded or cancelled: the part of their share the learner got back, so the sum still adds up. */}
                    {payment.expert_net_cents - (payment.expert_tax_cents ?? 0) - Math.max(0, owed) > 0 && (
                      <div>
                        <dt>{owed > 0 ? "Refunded to the learner" : "Not paid: the learner was refunded"}</dt>
                        <dd>−{formatUsd(payment.expert_net_cents - (payment.expert_tax_cents ?? 0) - Math.max(0, owed))}</dd>
                      </div>
                    )}
                    <div className="receipt-total">
                      {/* Not "once you confirm": confirming charges the learner's card, and the artist's share is sent
                          after the session (the user, 2026-12-15: "they dont receive once they confirm"). */}
                      <dt>Your share</dt>
                      <dd>{formatUsd(Math.max(0, owed))}</dd>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <dt>Session</dt>
                      <dd>{formatUsd(payment.total_cents - payment.tax_cents)}</dd>
                    </div>
                    {payment.tax_cents > 0 && (
                      <div>
                        <dt>{payment.tax_province ? taxLabel(payment.tax_province) : "GST/HST"}</dt>
                        <dd>{formatUsd(payment.tax_cents)}</dd>
                      </div>
                    )}
                    <div className="receipt-total">
                      <dt>
                        {payment.status === "authorized"
                          ? `Reserved on ${viewer === "learner" ? "your" : "the learner’s"} card, not charged`
                          : viewer === "learner"
                            ? "You paid"
                            : "The learner paid"}
                      </dt>
                      <dd>{formatUsd(payment.total_cents)}</dd>
                    </div>
                  </>
                )}
              </dl>
            )}
            {/* When it's sent, until the payout status below takes over (shown once, not twice). */}
            {isExpert && owed > 0 && (payment.status === "authorized" || payment.status === "paid") && !artistFault && !payNote && (
              <p className="mt-3 max-w-[28rem] text-label text-ink-2">
                It’s sent to you {REPORT_HOURS} hours after the session ends, once you’ve sent your after-session checklist. If the
                learner reports a problem, it waits until our team has looked into it. Wise’s transfer fee comes off it.
              </p>
            )}
            {/* The artist cancelled, moved it and no new time was chosen, or didn't join: not paid, and they owe the fee
                (the user, 2026-12-12), charged to their saved card. */}
            {isExpert && artistFault ? (
              <p className="notice notice-warn mt-5 max-w-[28rem]">
                {b.status === "no_show_expert"
                  ? "You didn’t join, so this session won’t be paid"
                  : b.move_asked_at
                    ? "You didn’t pick one of the learner’s times after asking to move it, so this session won’t be paid"
                    : "You cancelled, so this session won’t be paid"}
                {/* The real amounts, as the cancel confirmation gave them (cancelPreview): the card is charged the fee with
                    what charging it costs (money.withCardFee); only the fee itself comes off payouts. */}
                {owes > 0
                  ? `, and you owe a ${formatUsd(withCardFee(owes))} ${b.status === "no_show_expert" ? "no-show" : "cancellation"} fee, charged to your saved card. If it can’t be charged, ${formatUsd(owes)} comes off your next payouts instead.`
                  : "."}
              </p>
            ) : (
              payment.refunded_cents > 0 &&
              (!isExpert || autoRefund || payment.status === "refunded" || staffTaken > 0) && (
                <p className="notice notice-success mt-5 max-w-[28rem]">
                  {isExpert
                    ? payment.status === "refunded"
                      ? "The learner was refunded in full, so nothing is paid out for this session."
                      : autoRefund && b.status === "no_show_both"
                        ? "Neither of you joined, so you aren’t paid for this session."
                        : autoRefund
                        ? `The learner cancelled more than ${CUTOFF_HOURS} hours ahead, so nothing is paid out for this session.`
                        : `The learner was refunded part of what they paid, and ${formatUsd(staffTaken)} of your pay for this session came back with it.`
                    : payment.status === "refunded"
                      ? `Refunded in full: ${formatUsd(payment.total_cents)}.`
                      : autoRefund && b.status === "no_show_both"
                        ? `Refunded: ${formatUsd(payment.refunded_cents)}, what ${viewer === "learner" ? "you" : "the learner"} paid less the card processing fee and the service fee.`
                        : autoRefund
                        ? `Refunded: ${formatUsd(payment.refunded_cents)}, what ${viewer === "learner" ? "you" : "the learner"} paid less the cancellation fee.`
                        : `Refunded: ${formatUsd(payment.refunded_cents)}.`}
                </p>
              )
            )}
            {/* Where the artist's pay for it stands: its 72 hours, on hold, waiting for their checklist, or sent. */}
            {isExpert && pay && payNote && owed > 0 && (
              <p className="mt-5 max-w-[28rem] text-small text-ink-2">
                {payNote}{" "}
                {pay.state.kind === "held" && pay.state.why === "checklist" ? (
                  <a href="#after-h" className="link font-semibold">
                    Send it
                  </a>
                ) : pay.state.kind === "account" || pay.state.kind === "tax" ? (
                  <Link href={`/studio/payouts?tab=${pay.state.kind}`} className="link font-semibold">
                    Go to Payouts
                  </Link>
                ) : null}
              </p>
            )}
          </section>
        )}

        {/* Artists can ask to move a session once, or cancel it, only more than 24 hours before (the user, 2026-12-12). */}
        {upcoming && !started && isExpert && !moving && (
          <section aria-labelledby="move-ask-h" className="border-t border-line pt-8">
            <h2 id="move-ask-h" className="text-title font-semibold text-ink">
              Can’t make it?
            </h2>
            {beforeCutoff(b) ? (
              <>
                <Countdown until={moveCutoff(b)} label={canAskToMove(b) ? "Time left to move or cancel it" : "Time left to cancel it"} className="mt-3" />
                {/* The rules in percentages, no dollar amounts (the owner, 2026-12-15: "keep this simple"); the cancel
                    confirmation (cancelPreview) shows the real amount before anything happens. */}
                <p className="mt-3 mb-5 max-w-[36rem] text-small text-ink-2">
                  {canAskToMove(b)
                    ? `Until ${cutoff} you can ask to move this session once: ${other.name} sends the times they’re free, and you pick one. If they’re not free, the booked time stands. `
                    : lapsed
                      ? `${saidNotFree ? `${other.name} isn’t free at another time` : `${other.name} didn’t send the times they’re free in time`}, so the session stays at ${when(b.starts_at)}. Keep it, or `
                      : "This session has been moved once already, so it can’t be moved again. "}
                  {canAskToMove(b) ? "Or cancel it" : lapsed ? `cancel it by ${cutoff}` : `Until ${cutoff} you can cancel it`}: {other.name} gets everything back, and you pay a
                  cancellation fee of {CANCEL_PERCENT}% of the session price, plus processing fees. After that it can’t be moved or cancelled. If
                  {other.name} joins and you don’t, you pay a no-show fee of {NO_SHOW_FEE_PERCENT}% of the session price, plus processing fees, and your profile is
                  hidden from learners until our team has looked into it.
                </p>
                <div className="flex flex-wrap items-start gap-3">
                  {canAskToMove(b) && (
                    <MoveSessionForm
                      bookingId={b.id}
                      learner={other.name}
                      consequence={`${other.name} has until ${when(askTimesBy)} to send the times they’re free, then you have ${MOVE_ANSWER_HOURS} hours to pick one (never later than ${cutoff}), or it counts as you cancelling. Until then the session stays as booked. If ${other.name} isn’t free at another time, or doesn’t send any in time, the booked time stands: keep it, or cancel it for the cancellation fee. You can only ask once.`}
                    />
                  )}
                  <CancelSessionForm bookingId={b.id} consequence={cancelPreview(b, "expert", payment).message} />
                </div>
              </>
            ) : (
              <p className="mt-2 max-w-[36rem] text-small text-ink-2">
                It starts within {CUTOFF_HOURS} hours, so it can’t be moved or cancelled now. If {other.name} joins and you don’t join within{" "}
                {JOIN_GRACE_MINUTES} minutes of the start, {other.name} gets everything back, you pay a no-show fee of {NO_SHOW_FEE_PERCENT}% of
                the session price, plus processing fees, and your profile is hidden from learners until our team has looked into it.
              </p>
            )}
          </section>
        )}

        {/* Learners can change plans only while the session is more than 24 hours away. */}
        {upcoming && !started && viewer === "learner" && !moving && !away && (
          <section aria-labelledby="change-h" className="border-t border-line pt-8">
            <h2 id="change-h" className="text-title font-semibold text-ink">
              Change of plans?
            </h2>
            {beforeCutoff(b) ? (
              <>
                <Countdown until={moveCutoff(b)} label={canReschedule(b) ? "Time left to move or cancel it" : "Time left to cancel it"} className="mt-3" />
                <p className="mt-3 mb-5 max-w-[36rem] text-small text-ink-2">
                  Until {cutoff} you can {canReschedule(b) ? "move this session to another time once, or " : ""}cancel it for a fee of{" "}
                  {CANCEL_PERCENT}% of the session price, plus processing fees and any applicable taxes, and the rest is refunded. After
                  that it’s too late to move or cancel: if you can’t make it, or don’t join within {JOIN_GRACE_MINUTES} minutes of the
                  start, {other.name} records the session for you, and there’s no refund.
                </p>
                <div className="flex flex-wrap items-start gap-3">
                  {canReschedule(b) && (
                    <Link href={`/sessions/${b.id}/reschedule`} className="btn btn-secondary">
                      Change the time
                    </Link>
                  )}
                  <CancelSessionForm bookingId={b.id} consequence={cancelPreview(b, "user", payment).message} />
                </div>
              </>
            ) : (
              <>
                <p className="mt-2 mb-5 max-w-[36rem] text-small text-ink-2">
                  {`It starts within ${CUTOFF_HOURS} hours, so it’s too late to move or cancel. If you can’t make it, ${other.name} records the session for you to watch whenever you like, and there’s no refund. The same goes if you don’t join within ${JOIN_GRACE_MINUTES} minutes of the start.`}
                </p>
                {canSayCantMakeIt(b) && (
                  <CantMakeItForm
                    bookingId={b.id}
                    consequence={`${other.name} is told, and records the look for you at the booked time. You can watch the recording here whenever you like. There’s no refund, and you can still join if you make it after all.`}
                  />
                )}
              </>
            )}
          </section>
        )}

        {/* The learner's checklist, and their REPORT_HOURS after the session to tell us something was missing
            (lib/learner-checks.ts); the artist's pay waits for our team. */}
        {viewer === "learner" && payment && (report || reportable || checked) ? (
          <section aria-labelledby="problem-h" className="border-t border-line pt-8">
            <h2 id="problem-h" className="text-title font-semibold text-ink">
              {b.status === "completed" ? "How was the session?" : b.status === "no_show_user" ? "How was the recording?" : "Something wrong with the session?"}
            </h2>
            {report ? (
              <p className="mt-2 max-w-[36rem] text-small text-ink-2">
                You reported a problem {when(report.created_at)}.{" "}
                {report.status === "open" ? "Our team is looking into it and will get back to you." : "Our team has decided what happens."}{" "}
                <Link href={`/payments/${payment.id}`} className="link font-semibold">
                  See the payment
                </Link>
              </p>
            ) : checked ? (
              <p className="mt-2 max-w-[36rem] text-small text-ink-2">
                You sent its checklist {when(checked.created_at)}: it had everything. Thank you.{" "}
                {reportable && (
                  <Link href={`/payments/${payment.id}#check`} className="link font-semibold">
                    Something wrong since?
                  </Link>
                )}
              </p>
            ) : (
              <>
                {reportBy && <Countdown until={reportBy} label={wentAhead ? "Time left to tick the checklist" : "Time left to report a problem"} className="mt-3" />}
                <p className="mt-3 mb-4 max-w-[36rem] text-small text-ink-2">
                  {wentAhead
                    ? `${b.status === "no_show_user" ? "Watch the recording, and tick" : "Tick"} its checklist by ${reportBy ? when(reportBy) : `${REPORT_HOURS} hours after it`}, so we know it had everything. If something was missing, tell us there, and the artist isn’t paid for the session until our team has looked into it.`
                    : `If something went wrong, tell us by ${reportBy ? when(reportBy) : `${REPORT_HOURS} hours after it`}, and our team will look into it.`}
                </p>
                <Link href={`/payments/${payment.id}#check`} className="btn btn-secondary">
                  {wentAhead ? "Open the checklist" : "Report a problem"}
                </Link>
              </>
            )}
          </section>
        ) : (
          <p className="border-t border-line pt-6 text-small text-ink-2">
            Something not right with this session?{" "}
            <Link href={`/contact?topic=live&from=/sessions/${b.id}`} className="link font-semibold">
              Tell us
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}

export default function SessionPage(props: PageProps<"/sessions/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SessionDetail params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
