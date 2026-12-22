import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { caseFile, type CaseFile, type Party, type Who } from "@/lib/case-file";
import { adminZone, formatInZone, zoneLabel } from "@/lib/zones";
import { mediaUrl } from "@/lib/media";
import { videoLength } from "@/lib/video";
import { addCaseNote } from "@/app/actions/admin";
import { HandRefund } from "@/components/admin/Money";
import { ActionForm } from "@/components/admin/MoneyForms";
import { ChevronLeft } from "@/components/icons";
import { nowIso } from "@/lib/db";
import { nextSessionReminder } from "@/lib/bookings";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Case file" };

const WHO: Record<Who, { label: string; className: string }> = {
  learner: { label: "Learner", className: "bg-tint-peach text-tangerine-ink" },
  artist: { label: "Artist", className: "bg-tint-pink text-fuchsia-ink" },
  team: { label: "Our team", className: "bg-tint-olive text-olive-ink" },
  site: { label: "Blurbule", className: "bg-paper-2 text-ink-2" },
};

/** A small list of facts: the label, then what it is. */
function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="mt-3 divide-y divide-line text-small">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2">
          <dt className="text-ink-2">{k}</dt>
          <dd className="min-w-0 text-right font-medium break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function PartyCard({ side, p, tz, subject }: { side: "learner" | "artist"; p: Party; tz: string; subject: string }) {
  const first = p.name.split(" ")[0];
  return (
    <section className="card p-5" aria-labelledby={`${side}-h`}>
      <p className="text-label font-semibold text-ink-2">{side === "learner" ? "Learner" : "Artist"}</p>
      <h3 id={`${side}-h`} className="mt-1 text-title font-semibold text-ink">
        {p.name}
      </h3>
      {p.email ? (
        <a href={`mailto:${p.email}?subject=${encodeURIComponent(subject)}`} className="link text-small font-semibold break-all">
          {p.email}
        </a>
      ) : (
        <p className="text-small text-ink-2">No email: the account was deleted.</p>
      )}
      <p className="mt-2 text-label text-ink-2">
        {p.joined ? `Joined ${formatInZone(p.joined, tz, { month: "short", day: "numeric", year: "numeric" })}` : ""}
        {p.email ? (p.verified ? ", email confirmed" : ", email not confirmed") : ""}. Time zone {zoneLabel(p.timezone)}.
      </p>
      <ul role="list" className="mt-3 flex flex-col gap-1 border-t border-line pt-3 text-label text-ink">
        {p.history.map((h) => (
          <li key={h} className={h.startsWith("Owes") || h.startsWith("Hidden") ? "font-semibold text-rose-700" : ""}>
            {h}
          </li>
        ))}
      </ul>
      {side === "artist" && p.email && (
        <Link href={`/experts/${p.id}`} className="link mt-3 inline-block text-label font-semibold">
          {first}’s page
        </Link>
      )}
    </section>
  );
}

function Timeline({ cf, tz }: { cf: CaseFile; tz: string }) {
  return (
    <section aria-labelledby="timeline-h" className="mt-10">
      <h3 id="timeline-h" className="display display-4 text-ink">
        Everything that happened
      </h3>
      <p className="mt-1 text-small text-ink-2">Newest first. Times in your time zone, {zoneLabel(tz)}.</p>
      {cf.timeline.length === 0 ? (
        <p className="mt-5 border-y border-line py-5 text-small text-ink-2">Nothing recorded yet.</p>
      ) : (
        <ol role="list" className="mt-5 border-l-2 border-line pl-5">
          {/* Newest first (the user, 2026-12-13): the case file keeps it oldest first, so this is its mirror image. */}
          {[...cf.timeline].reverse().map((e, i) => (
            <li key={i} className="relative pb-5 last:pb-0">
              <span
                className={`absolute top-1.5 -left-[27px] size-3 rounded-full ring-4 ring-cream ${e.tone === "bad" ? "bg-rose-700" : e.tone === "good" ? "bg-sage" : "bg-line-strong"}`}
                aria-hidden
              />
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label text-ink-2">
                <time dateTime={e.at}>{formatInZone(e.at, tz, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</time>
                <span className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${WHO[e.who].className}`}>{WHO[e.who].label}</span>
              </p>
              <p className={`mt-1 text-small font-semibold ${e.tone === "bad" ? "text-rose-700" : "text-ink"}`}>{e.title}</p>
              {e.detail && <p className="mt-0.5 text-small whitespace-pre-line text-ink-2">{e.detail}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

async function Case({ params }: { params: PageProps<"/admin/cases/[id]">["params"] }) {
  const { id } = await params;
  const me = await requireUser(["admin"], `/admin/cases/${id}`);
  const cf = await caseFile(id, adminZone(me.timezone));
  if (!cf) notFound();
  const tz = adminZone(me.timezone);
  const ref = cf.booking?.id ?? cf.payment!.id;
  const subject = cf.booking ? "Your Blurbule session" : "Your Blurbule tutorial";
  const p = cf.payment;
  const canRefund = !!p && p.status === "paid" && p.total_cents - p.refunded_cents > 0;
  const page = cf.booking ? { href: `/sessions/${cf.booking.id}`, label: "Open the session page" } : p ? { href: `/looks/${p.ref_id}`, label: "Open the tutorial page" } : null;

  return (
    <div className="container-page pt-8 pb-20">
      <Link href="/admin/cases" className="inline-flex items-center gap-1 text-small font-semibold text-rose-700">
        <ChevronLeft className="size-4" /> Cases
      </Link>
      <header className="mt-4 flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="min-w-0">
          <h1 className="display display-3 text-ink">{cf.title}</h1>
          <p className="mt-2 text-ink-2">
            Everything about this {cf.kind === "live" ? "session" : "sale"} in one place: who, the money, what was agreed, what each of them
            did and was told, and the evidence. Decide from here, and add a note for the records.
          </p>
          <p className="mt-2 text-label text-ink-2">
            Reference <span className="font-mono text-ink select-all">{ref}</span>
            {cf.booking && (
              <>
                {" "}
                · {formatInZone(cf.booking.starts_at, tz, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
              </>
            )}
          </p>
        </div>
        <span className="chip chip-strong">{cf.status}</span>
      </header>

      {(cf.open.reports > 0 || cf.open.disputes > 0) && (
        <p className="notice notice-warn mt-6 text-small">
          {cf.open.disputes > 0
            ? `A bank dispute is open on this.${cf.open.reports > 0 ? " The learner’s report is settled with it, when you rule on the dispute." : ""} `
            : "The learner reported a problem that’s waiting for a decision. "}
          <Link href={cf.open.disputes > 0 ? "/admin/cases#disputes" : "/admin/reports"} className="link font-semibold">
            {cf.open.disputes > 0 ? "Decide it on the Cases tab" : "Decide it on the Reports tab"}
          </Link>
        </p>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <div className="grid gap-4 sm:grid-cols-2">
            <PartyCard side="learner" p={cf.learner} tz={tz} subject={subject} />
            <PartyCard side="artist" p={cf.artist} tz={tz} subject={subject} />
          </div>

          {cf.evidence.length > 0 || cf.recordings.length > 0 || cf.video ? (
            <section aria-labelledby="evidence-h" className="mt-10">
              <h3 id="evidence-h" className="display display-4 text-ink">
                Evidence
              </h3>
              <ul role="list" className="mt-4 flex flex-col gap-3">
                {cf.video && (
                  // The video in question (the user, 2026-12-13): the one the learner bought, while it's kept.
                  <li className="card-tint card p-4 text-small">
                    {cf.video.fileId ? (
                      <>
                        <a href={mediaUrl(cf.video.fileId)!} target="_blank" rel="noreferrer" className="link font-semibold">
                          Watch the video they bought
                          <span className="sr-only"> (opens in a new tab)</span>
                        </a>
                        {cf.video.seconds ? <span className="ml-2 text-ink-2">{videoLength(cf.video.seconds)}</span> : null}
                      </>
                    ) : cf.video.currentId ? (
                      <>
                        <p className="text-ink-2">
                          {cf.video.byFix ? "Replaced with the artist’s fix" : "Replaced by the artist"}
                          {cf.video.replacedAt ? `, ${formatInZone(cf.video.replacedAt, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}` : ""}: the one they
                          bought isn’t kept.
                        </p>
                        <a href={mediaUrl(cf.video.currentId)!} target="_blank" rel="noreferrer" className="link mt-1 inline-block font-semibold">
                          Watch the video now
                          <span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      </>
                    ) : (
                      <p className="text-ink-2">No video is kept for this tutorial.</p>
                    )}
                  </li>
                )}
                {cf.recordings.map((r, i) => (
                  <li key={r.file_id} className="card-tint card p-4 text-small">
                    <a href={mediaUrl(r.file_id)!} target="_blank" rel="noreferrer" className="link font-semibold">
                      Watch recording {cf.recordings.length > 1 ? i + 1 : ""}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                    <span className="ml-2 text-ink-2">saved {formatInZone(r.created_at, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</span>
                  </li>
                ))}
                {cf.evidence.map((e, i) => (
                  <li key={i} className="card-tint card p-4 text-small">
                    <p className="font-semibold text-ink">{e.title}</p>
                    {e.at && <p className="text-label text-ink-2">{formatInZone(e.at, tz, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</p>}
                    <p className="mt-2 whitespace-pre-line text-ink">{e.body}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <ReminderEmails cf={cf} tz={tz} />

          <Timeline cf={cf} tz={tz} />
        </div>

        <aside className="flex flex-col gap-4">
          {cf.money.length > 0 && (
            <section className="card p-5" aria-labelledby="money-h">
              <h3 id="money-h" className="font-semibold text-ink">
                Money
              </h3>
              <Facts rows={cf.money} />
            </section>
          )}
          {cf.joining.length > 0 && (
            // When it was meant to start and when each of them came in (the user, 2026-12-19), in the admin's time zone.
            <section className="card p-5" aria-labelledby="joining-h">
              <h3 id="joining-h" className="font-semibold text-ink">
                Joining the room
              </h3>
              <Facts rows={cf.joining} />
            </section>
          )}
          <section className="card p-5" aria-labelledby="agreed-h">
            <h3 id="agreed-h" className="font-semibold text-ink">
              What was agreed
            </h3>
            <Facts rows={cf.agreement} />
          </section>
          <section className="card p-5" aria-labelledby="act-h">
            <h3 id="act-h" className="font-semibold text-ink">
              Act on it
            </h3>
            <div className="mt-3 flex flex-col gap-2 text-small">
              {page && (
                <Link href={page.href} className="link font-semibold">
                  {page.label}
                </Link>
              )}
            </div>
            <ActionForm action={addCaseNote.bind(null, ref)} submit="Add the note" className="mt-4 border-t border-line pt-4">
              <label htmlFor="case-note" className="text-label font-semibold text-ink">
                A note for the records
              </label>
              <p id="case-note-hint" className="-mt-1 text-tag text-ink-2">
                What was said, what you checked, why you decided. Only our team sees it.
              </p>
              <textarea id="case-note" name="note" rows={3} minLength={3} maxLength={2000} required aria-describedby="case-note-hint" className="input text-small" />
            </ActionForm>
            {canRefund && p && (
              <details className="mt-4 border-t border-line pt-4">
                <summary className="cursor-pointer text-small font-semibold text-rose-700">Refund the learner by hand</summary>
                <HandRefund p={p} className="mt-3" />
              </details>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

/** Whether a reminder's email reached the email service: one kept in the server log (no service set up) didn't go. */
function reminderState(r: CaseFile["reminders"][number]): { label: string; tone: string; sent: boolean } {
  if (r.status === "sent" && r.provider !== "log") return { label: "Sent", tone: "bg-sage-soft text-sage", sent: true };
  if (r.status === "failed") return { label: "Turned down by the email service", tone: "bg-danger-soft text-danger", sent: false };
  if (r.status === "not_sent") return { label: "Not sent: no email service", tone: "bg-amber-soft text-amber", sent: false };
  // Kept in the server log instead: no service yet, a sample or test address, or held back on a test copy (EMAIL_ONLY_TO).
  if (r.status === "sent") return { label: "Not sent: server log only", tone: "bg-amber-soft text-amber", sent: false };
  return { label: "No copy kept", tone: "bg-paper-2 text-ink-2", sent: false };
}

/**
 * Every reminder emailed about this sale or session, and how many (the user, 2026-12-13: "keep log of how many reminder
 * emails were sent ... this would be used as evidence against any refund claims and bank disputes"), with the email
 * each one was, and the next one a session will get.
 */
function ReminderEmails({ cf, tz }: { cf: CaseFile; tz: string }) {
  const next = cf.booking ? nextSessionReminder(cf.booking, Date.parse(nowIso())) : null;
  if (!cf.reminders.length && !next) return null;
  const at = (iso: string) => formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const states = cf.reminders.map(reminderState);
  const sent = (to: "learner" | "artist" | "team") => cf.reminders.filter((r, i) => r.to === to && states[i].sent).length;
  const unsent = states.filter((st) => !st.sent).length;
  const total = sent("learner") + sent("artist") + sent("team");
  const people = [
    sent("learner") ? `${sent("learner")} to ${cf.learner.name}` : "",
    sent("artist") ? `${sent("artist")} to ${cf.artist.name}` : "",
    sent("team") ? `${sent("team")} to our team` : "",
  ].filter(Boolean);
  return (
    <section aria-labelledby="reminders-h" className="mt-10">
      <h3 id="reminders-h" className="display display-4 text-ink">
        Reminder emails
      </h3>
      <p className="mt-1 text-ink">
        {total ? `${total} sent: ${people.length > 2 ? `${people.slice(0, -1).join(", ")} and ${people.at(-1)}` : people.join(" and ")}.` : "None sent yet."}
        {unsent ? <span className="font-semibold text-danger">{` ${unsent} didn’t go.`}</span> : null}
        {next ? ` Next: ${next.days} day${next.days === 1 ? "" : "s"} before the session, to both, ${Date.parse(next.at) <= Date.parse(nowIso()) ? "going out now" : at(next.at)}.` : ""}
      </p>
      {cf.reminders.length > 0 && (
        <>
          <p className="mt-1 text-small text-ink-2">Each is kept with the email it was, as the record for a refund claim or a bank dispute. The email service’s own id finds it in its records too.</p>
          <ul role="list" className="mt-4 border-t border-line">
            {cf.reminders.map((r, i) => (
              <li key={i} className="border-b border-line py-4">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-[16rem]">
                    <p className="font-semibold text-ink">{r.what}</p>
                    <p className="text-label text-ink-2">
                      To {r.to === "team" ? "our team" : `the ${r.to}`}, {at(r.at)}
                    </p>
                    {r.deadline && (
                      <p className="text-label text-ink-2">
                        {r.kind === "session" ? "Session time it gave" : "Deadline it gave"}: {at(r.deadline)}
                      </p>
                    )}
                    {r.providerId && (
                      <p className="break-all text-tag text-ink-2">
                        {r.provider === "resend" ? "Resend" : r.provider === "postmark" ? "Postmark" : "Email service"} id: {r.providerId}
                      </p>
                    )}
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1 text-tag font-semibold ${states[i].tone}`}>{states[i].label}</span>
                </div>
                {r.body && (
                  <details className="mt-1">
                    <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-rose-700">Read the email</summary>
                    <div className="rounded-[16px] bg-paper p-4 text-small">
                      <p className="font-semibold text-ink">{r.subject}</p>
                      <p className="mt-1 whitespace-pre-line text-ink-2">{r.body}</p>
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export default function CasePage({ params }: PageProps<"/admin/cases/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Case params={params} />
    </Suspense>
  );
}
