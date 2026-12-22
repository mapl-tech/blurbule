import Link from "next/link";
import { REPORT_HOURS } from "@/lib/booking-rules";
import { canCheck, isRecordedSession, learnerCheck, paidLookKind } from "@/lib/learner-checks";
import { formatDay } from "@/lib/learner-payments";
import type { Payment } from "@/lib/payments";
import { canReport, reportDeadline, reportFor, reportStage } from "@/lib/problem-reports";
import { problemReasonLabel } from "@/lib/problem-reasons";
import { Countdown } from "./Countdown";
import { FocusAfterSend } from "./FocusAfterSend";
import { Cross } from "./icons";
import { LearnerCheckForm } from "./LearnerCheckForm";
import { ProblemReportForm } from "./ProblemReportForm";
import { formatWhen } from "./ui";

/**
 * The learner's checklist for something they bought (lib/learner-checks.ts), with every state it can be in: the form
 * while they can tick it (REPORT_HOURS after buying a tutorial, or after the session), what they sent, the problem they
 * reported and where it's got to. Anything not ticked goes to our team as a problem, and the artist's pay waits for it.
 *   where "receipt": its receipt (/payments/[id]#check), which always has the section.
 *   where "tutorial": straight after the tutorial on the look page (the user, 2026-12-13: "the video tutorials should also
 *   be followed by the checklist for the learner to fill for satisfaction"); nothing once there's nothing to do or say.
 */
export async function LearnerCheckSection({
  payment,
  userId,
  timezone,
  where,
  upcoming = false,
}: {
  payment: Payment;
  userId: string;
  timezone: string;
  where: "receipt" | "tutorial";
  /** A live session still to come: its checklist opens afterwards. */
  upcoming?: boolean;
}) {
  const kind = payment.kind === "video" ? "video" : "live";
  // A session the learner wasn't at, recorded for them (the user, 2026-12-13): they check the recording.
  const recorded = await isRecordedSession(payment);
  // The checklist names what the look covers, as it was bought or booked (lib/learner-checks.ts).
  const lookKind = await paidLookKind(payment);
  const report = await reportFor(payment.id);
  const reportable = await canReport(payment, userId);
  const until = await reportDeadline(payment);
  const check = await learnerCheck(payment.id);
  const fromCheck = !!check && check.items.some((i) => !i.ticked);
  const checkable = await canCheck(payment, userId);
  const title = check || checkable ? (kind === "video" ? "Check your tutorial" : "Check your session") : "Something wrong?";

  const reported = report && (
    <div className="mt-4 text-ink-2">
      <p id="check-result">
        {fromCheck
          ? `You told us something was missing, on ${formatDay(report.created_at, timezone)}:`
          : `You reported: “${problemReasonLabel(kind, report.reason)}”, on ${formatDay(report.created_at, timezone)}.`}
      </p>
      {fromCheck && (
        <ul role="list" className="mt-3 flex flex-col gap-2 text-small text-ink">
          {check!.items
            .filter((i) => !i.ticked)
            .map((i) => (
              <li key={i.id} className="flex gap-2.5">
                <Cross className="mt-0.5 size-4 shrink-0 text-rose-700" />
                {i.text}
              </li>
            ))}
        </ul>
      )}
      <p id="check-next" className="mt-3">
        {
          {
            looking: "Our team is looking into it, as soon as we can. The artist isn’t paid for it until we have.",
            fixing: "Our team has asked the artist to fix it. We’ll check their fix and let you know.",
            checking: "The artist has sent a fix, and our team is checking it.",
            decided: report.outcome === "refunded" ? "It’s settled: you were refunded." : "It’s settled. Our team has written to you about it.",
          }[(await reportStage(report))]
        }
      </p>
    </div>
  );

  const sent = check && !report && (
    <>
      <p id="check-result" className="mt-3 text-ink-2">You sent its checklist on {formatDay(check.created_at, timezone)}: it had everything. Thank you.</p>
      {/* Sending it was their say on it (the user, 2026-12-17): no problem report after, so anything else is a message. */}
      <p className="mt-3 text-small text-ink-2">
        Anything else?{" "}
        <Link href={`/contact?topic=payment&from=/payments/${payment.id}`} className="link font-semibold">
          Contact us
        </Link>
        .
      </p>
    </>
  );

  const heading = (
    <h2 id="check-title" className="display display-4 text-ink">
      {title}
    </h2>
  );
  // What they sent or reported, which takes the focus just after they send it (FocusAfterSend), named by its result line
  // (the section around it already carries the title). Keyed by state, so a problem reported after a checklist is
  // focused too.
  const result = (className: string) => (
    <FocusAfterSend
      key={report ? "reported" : "sent"}
      paymentId={payment.id}
      labelledBy="check-result"
      describedBy={report ? "check-next" : undefined}
      className={className}
    >
      {heading}
      {reported || sent}
    </FocusAfterSend>
  );

  if (where === "tutorial") {
    if (!report && !check && !(checkable && until)) return null;
    // While it can be ticked: why and by when on the left, the checklist on the right (one column on a phone).
    if (!report && !check) {
      return (
        <section id="check" className="mt-16 scroll-mt-24 md:mt-24" aria-labelledby="check-title">
          <div className="card grid gap-6 p-6 md:p-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)] lg:gap-14">
            {/* On a laptop the deadline stays beside the list while it's ticked. */}
            <div className="lg:sticky lg:top-28 lg:self-start">
              {heading}
              <p className="mt-3 max-w-[30rem] text-ink-2">
                Once you’ve watched it, tick each one that’s true, by {formatWhen(until!, timezone)}, so we know it had everything.
              </p>
              <Countdown until={until!} label="Time left to tick the checklist" className="mt-4" />
              {/* What happens to a problem: beside the list on a laptop, before it on a phone. */}
              <p className="mt-4 max-w-[30rem] text-small text-ink-2 lg:mt-6">
                If something’s missing, our team looks into it as soon as we can, and writes to you with what we’ve decided.
              </p>
            </div>
            <LearnerCheckForm paymentId={payment.id} kind={kind} recorded={recorded} lookKind={lookKind} />
          </div>
        </section>
      );
    }
    return (
      <section id="check" className="mt-16 scroll-mt-24 md:mt-24" aria-labelledby="check-title">
        {result("card max-w-[44rem] scroll-mt-28 p-6 md:p-8")}
      </section>
    );
  }

  return (
    <section id="check" className="mt-10 scroll-mt-24 border-t border-line pt-8" aria-labelledby="check-title">
      {report || check ? result("scroll-mt-28") : heading}
      {report || check ? null : checkable && until ? (
        <>
          <Countdown until={until} label="Time left to tick the checklist" className="mt-3" />
          <p className="mt-3 mb-6 text-ink-2">
            {kind === "video" ? "Once you’ve watched it, tick" : recorded ? "You weren’t there, so the session was recorded for you. Once you’ve watched it, tick" : "Tick"} each one that’s true, by{" "}
            {formatWhen(until, timezone)}. If something isn’t, tell us what: the artist isn’t paid for it until our team has looked into it.
          </p>
          <LearnerCheckForm paymentId={payment.id} kind={kind} recorded={recorded} lookKind={lookKind} />
        </>
      ) : reportable && until ? (
        // A session the learner didn't join, by our records: no checklist, but they can tell us what happened.
        <>
          <p className="mt-3 mb-5 text-ink-2">
            Our records show you didn’t join this session. If something went wrong, tell us by {formatWhen(until, timezone)}, and the
            artist isn’t paid for it until our team has looked into it.
          </p>
          <ProblemReportForm paymentId={payment.id} kind={kind} />
        </>
      ) : (
        <p className="mt-3 text-ink-2">
          {upcoming ? `After your session, you’ll have ${REPORT_HOURS} hours to tick its checklist here, and tell us if anything was missing. ` : ""}
          Anything else?{" "}
          <Link href={`/contact?topic=payment&from=/payments/${payment.id}`} className="link font-semibold">
            Contact us
          </Link>
          .
        </p>
      )}
    </section>
  );
}
