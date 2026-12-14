import Link from "next/link";
import type { ReactNode } from "react";
import { formatUsd } from "@/lib/money";
import { formatInZone } from "@/lib/zones";
import { FIX_HOURS } from "@/lib/booking-rules";
import { MODERATION_NOTE_MAX } from "@/lib/report-reasons";
import type { Party } from "@/lib/case-file";
import type { PaidFacts, ReportItem } from "@/lib/admin-reports";
import { askReportFix, decideProblem, dismissOne, hideArtist, refundReporter } from "@/app/actions/admin";
import { ActionForm, RefundForm } from "./MoneyForms";
import { BadgeForm, ListingForm } from "./PersonActions";
import { ChevronDown } from "@/components/icons";

// ---------------------------------------------------------------------------------------------
// One report on the Reports tab (lib/admin-reports.ts): what was wrong, what it's about and where that stands, the artist
// and the person who reported it, what they paid and where the money went, and what our team can do about it.
// ---------------------------------------------------------------------------------------------

const when = (iso: string, tz: string) => formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const day = (iso: string, tz: string) => formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric" });
const linkClass = "font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700";

/** A labelled box on the card: the artist, the learner, the money. */
function Panel({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="rounded-[16px] border border-line bg-card p-4">
      <h4 id={id} className="text-label font-semibold text-ink-2">
        {title}
      </h4>
      {children}
    </section>
  );
}

/** Who someone is: their name and email, when they joined, and their history on Blurbule. */
function Person({ p, tz, id, title, subject }: { p: Party | null; tz: string; id: string; title: string; subject: string }) {
  return (
    <Panel title={title} id={id}>
      {!p ? (
        <p className="mt-1 text-small text-ink-2">A deleted account.</p>
      ) : (
        <>
          <p className="mt-1 font-semibold text-ink">
            <Link href={`/admin/people/${p.id}`} className={linkClass}>
              {p.name}
            </Link>
          </p>
          {p.email ? (
            <a href={`mailto:${p.email}?subject=${encodeURIComponent(subject)}`} className="link text-small font-semibold break-all">
              {p.email}
            </a>
          ) : (
            <p className="text-small text-ink-2">No email: the account was deleted.</p>
          )}
          <p className="mt-1 text-tag text-ink-2">
            {p.joined ? `Joined ${day(p.joined, tz)}` : ""}
            {p.email ? (p.verified ? ", email confirmed" : ", email not confirmed") : ""}
          </p>
          <ul role="list" className="mt-2 flex flex-col gap-0.5 border-t border-line pt-2 text-tag text-ink">
            {p.history.map((h) => (
              <li key={h} className={h.startsWith("Owes") || h.startsWith("Hidden") ? "font-semibold text-rose-700" : ""}>
                {h}
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** What the reporter paid, and where every cent of it went. */
function Paid({ paid, tz, id }: { paid: PaidFacts | null; tz: string; id: string }) {
  return (
    <Panel title="What they paid" id={id}>
      {!paid ? (
        <p className="mt-1 text-small text-ink">Nothing: they didn’t buy it, so there’s no refund to decide.</p>
      ) : (
        <>
          <p className="mt-1 text-small text-ink-2">Paid {when(paid.paidAt, tz)}</p>
          <dl className="mt-2 divide-y divide-line text-small">
            {paid.rows.map((r) => (
              <div key={r.label} className="flex justify-between gap-4 py-1.5">
                <dt className={r.strong ? "font-semibold text-ink" : "text-ink-2"}>{r.label}</dt>
                <dd className={`tabular-nums ${r.strong ? "font-semibold text-ink" : "text-ink"}`}>{r.value}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 py-1.5">
              <dt className="text-ink-2">Refunded so far</dt>
              <dd className={`tabular-nums ${paid.refunded ? "font-semibold text-rose-700" : "text-ink"}`}>{paid.refunded ? formatUsd(paid.refunded) : "Nothing"}</dd>
            </div>
            <div className="flex justify-between gap-4 py-1.5">
              <dt className="text-ink-2">Artist’s share</dt>
              <dd className="text-right text-ink">{paid.artistPay}</dd>
            </div>
          </dl>
          <Link href={`/admin/cases/${paid.id}`} className="link mt-2 inline-block text-small font-semibold">
            Open the case file
          </Link>
        </>
      )}
    </Panel>
  );
}

/** Where a report stands, as a chip: on its row in the Reports table (ReportsTable.tsx). */
export function stageChip(r: ReportItem, tz: string) {
  if (!r.open) return { text: r.decided?.text ?? "Decided", tone: "bg-paper-2 text-ink-2" };
  if (r.stage === "missed") return { text: "Fix time over: decide", tone: "bg-danger-soft text-danger" };
  if (r.stage === "checking") return { text: "The artist’s fix to check", tone: "bg-amber-soft text-amber" };
  if (r.stage === "fixing") return { text: `The artist is fixing it, until ${when(r.fix!.dueAt, tz)}`, tone: "bg-tint-olive text-olive-ink" };
  return { text: "Waiting for you", tone: "bg-tint-pink text-fuchsia-ink" };
}

/** A text box in a decision form. */
function NoteBox({ id, label, hint, required = false }: { id: string; label: string; hint?: string; required?: boolean }) {
  return (
    <>
      <label htmlFor={id} className="text-label font-semibold text-ink">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="-mt-1 text-tag text-ink-2">
          {hint}
        </p>
      )}
      <textarea
        id={id}
        name="note"
        required={required}
        minLength={required ? 10 : undefined}
        maxLength={600}
        rows={2}
        className="input text-small"
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
    </>
  );
}

/** One thing our team can do, folded away until it's opened, so every choice shows at a glance. */
function ActionBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group rounded-[14px] border border-line bg-card open:pb-4">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-small font-semibold text-ink [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-4 shrink-0 text-ink-2 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="px-4 pt-1">{children}</div>
    </details>
  );
}

/** What our team can do about a report: the video, the money, the report itself. */
function Actions({ r }: { r: ReportItem }) {
  const paid = r.paid;
  const canRefund = !!paid && paid.limits.left > 0;
  const blocks: ReactNode[] = [];

  if (r.about.videoChoices.length > 0 && r.about.lookId) {
    blocks.push(
      <ActionBlock key="video" title="The video">
        <ListingForm lookId={r.about.lookId} choices={r.about.videoChoices} />
      </ActionBlock>,
    );
  }

  // A tutorial's Verified badge stays when someone complains (the user, 2026-12-13), but our team can remove it.
  const badge = r.about.lookId ? r.about.badge : null;
  if (badge && badge.state !== "not") {
    blocks.push(
      <ActionBlock key="badge" title={badge.state === "removed" ? "Put the Verified badge back" : "Remove the Verified badge"}>
        <BadgeForm lookId={r.about.lookId!} removed={badge.state === "removed"} open />
      </ActionBlock>,
    );
  }

  if (r.open && r.type === "problem") {
    if (r.stage === "looking" && r.about.kind === "tutorial") {
      blocks.push(
        <ActionBlock key="fix" title="Ask the artist to fix it">
          <ActionForm action={askReportFix.bind(null, r.id)} submit={`Give them ${FIX_HOURS} hours`}>
            <NoteBox id={`fix-${r.id}`} label="What’s wrong, in words for them" hint="They upload a new video, or tell us why it was right, and you check it. No answer in time: we email you to decide, and the terms give the learner everything back." required />
          </ActionForm>
        </ActionBlock>,
      );
    }
    blocks.push(
      <ActionBlock key="paid" title={r.stage === "checking" ? "It’s fixed" : "Nothing’s wrong"}>
        <ActionForm action={decideProblem.bind(null, r.id)} submit="Pay the artist, no refund">
          <input type="hidden" name="outcome" value="paid" />
          <NoteBox id={`paid-${r.id}`} label="Your words to them both (optional)" />
        </ActionForm>
      </ActionBlock>,
    );
    if (canRefund) {
      blocks.push(
        <ActionBlock key="refund" title="Refund the learner">
          <RefundForm
            action={decideProblem.bind(null, r.id)}
            hidden={{ outcome: "refunded" }}
            idPrefix={`refund-${r.id}`}
            {...paid!.limits}
            video={paid!.kind === "video"}
            noteLabel="Your words to them both (optional)"
          />
        </ActionBlock>,
      );
    }
  }

  if (r.open && r.type === "content") {
    if (canRefund && !paid!.artistPay.startsWith("On hold")) {
      blocks.push(
        <ActionBlock key="refund" title="Refund the learner">
          <RefundForm action={refundReporter.bind(null, r.id)} idPrefix={`refund-${r.id}`} {...paid!.limits} video />
        </ActionBlock>,
      );
    } else if (canRefund) {
      blocks.push(
        <p key="refund" className="px-1 text-small text-ink-2">
          They’ve also sent a problem report about this sale: decide the refund there.
        </p>,
      );
    }
    if (r.about.kind === "artist" && !r.about.artistHidden) {
      blocks.push(
        <ActionBlock key="hide-artist" title={`Hide ${r.artist.name.split(" ")[0]} from learners`}>
          <form action={hideArtist.bind(null, r.artist.id)} className="flex flex-col gap-2">
            <label htmlFor={`hide-${r.id}`} className="text-label font-semibold text-ink">
              What to tell them (sent by email)
            </label>
            <textarea id={`hide-${r.id}`} name="note" required maxLength={MODERATION_NOTE_MAX} rows={2} className="input text-small" />
            <p className="text-tag text-ink-2">Their page and tutorials are hidden until you show them again. Booked sessions still go ahead.</p>
            <button className="btn btn-secondary btn-sm self-start">Hide them</button>
          </form>
        </ActionBlock>,
      );
    }
    blocks.push(
      <form key="dismiss" action={dismissOne.bind(null, r.id)} className="pt-1">
        <button className="btn btn-ghost btn-sm -ml-3.5">Dismiss: nothing’s wrong</button>
      </form>,
    );
  }

  if (!blocks.length) return <p className="text-small text-ink-2">Nothing left to do here.</p>;
  return (
    <div className="flex flex-col gap-2.5">
      <h4 className="text-label font-semibold text-ink-2">What you can do</h4>
      {blocks}
    </div>
  );
}

/**
 * Everything about one report, under its row in the Reports table (the user, 2026-12-13: "someone can open each one for
 * more info"): what it's about and where that stands, what was wrong, the artist's fix, how it ended, the artist and the
 * person who reported it, what they paid and where the money went, and what our team can do about it.
 */
export function ReportDetails({ r, tz }: { r: ReportItem; tz: string }) {
  const key = `${r.type}-${r.id}`;
  const subject = r.about.kind === "artist" ? "A report about your Blurbule page" : `About ${r.about.title} on Blurbule`;
  return (
    <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0">
          <p className="text-tag font-semibold text-ink-2">
            {r.type === "problem" ? "Problem report" : "Report"}, sent <time dateTime={r.createdAt}>{when(r.createdAt, tz)}</time>, about{" "}
            {r.about.kind === "tutorial" ? "a video tutorial" : r.about.kind === "live" ? "a live session" : "an artist"}
          </p>
          <h3 className="text-title font-semibold text-ink">
            {r.about.href ? (
              <Link href={r.about.href} className={linkClass}>
                {r.about.title}
              </Link>
            ) : (
              r.about.title
            )}
          </h3>
          <p className="text-small text-ink-2">
            {r.about.kind !== "artist" && <>By {r.artist.name}. </>}
            {r.about.state && <>Now: {r.about.state}.</>}
            {r.othersOpen > 0 && (
              <>
                {" "}
                {r.othersOpen} other report{r.othersOpen === 1 ? "" : "s"} waiting about it.
              </>
            )}
          </p>

          <div className="mt-4 rounded-[12px] bg-blush-100 px-4 py-3 text-small">
            <p className="text-tag font-semibold text-ink-2">What was wrong</p>
            <p className="mt-0.5 font-semibold text-ink">{r.reason}</p>
            {r.details ? <p className="mt-1 whitespace-pre-line text-ink">{r.details}</p> : <p className="mt-1 text-ink-2">They didn’t add any details.</p>}
          </div>

          {r.fix && r.open && (
            <div className={`notice mt-4 text-small ${r.stage === "checking" || r.stage === "missed" ? "notice-warn" : "notice-info"}`}>
              {r.stage === "checking" ? (
                <p className="font-semibold">
                  The artist says it’s fixed{r.fix.newVideo ? ", with a new video" : ", without a new video"} ({when(r.fix.readyAt!, tz)}). Watch it, then decide.
                </p>
              ) : r.stage === "missed" ? (
                <p className="font-semibold">
                  The artist didn’t fix it by {when(r.fix.dueAt, tz)}. Nothing has been refunded: decide it below. The terms give the learner a full refund, with the
                  artist paying the card payment’s cost.
                </p>
              ) : (
                <p className="font-semibold">The artist has until {when(r.fix.dueAt, tz)} to fix it. If they don’t, we email you to decide, and the terms give the learner everything back.</p>
              )}
              {r.fix.readyNote && <p className="mt-1 whitespace-pre-line">They said: {r.fix.readyNote}</p>}
              <p className="mt-1">You told them: {r.fix.note}</p>
            </div>
          )}

          {r.decided && (
            <p className="notice notice-success mt-4 text-small">
              <span className="font-semibold">{r.decided.text}</span>
              {r.decided.by ? `, by ${r.decided.by}` : ", automatically"}, {when(r.decided.at, tz)}.
              {r.decided.note && <span className="mt-1 block">{r.decided.note}</span>}
            </p>
          )}

          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Person p={r.artist} tz={tz} id={`${key}-artist`} title="Artist" subject={subject} />
            <Person p={r.reporter} tz={tz} id={`${key}-learner`} title={r.paid ? "Learner (reported it)" : "Reported by"} subject="Your report on Blurbule" />
            <Paid paid={r.paid} tz={tz} id={`${key}-paid`} />
          </div>
        </div>

        <aside aria-label="What you can do" className="lg:border-l lg:border-line lg:pl-8">
          <Actions r={r} />
        </aside>
    </div>
  );
}
