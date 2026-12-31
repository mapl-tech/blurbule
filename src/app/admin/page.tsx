import Link from "next/link";
import { Suspense } from "react";
import { DateTime } from "luxon";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { affiliateStatus } from "@/lib/affiliate";
import { PAYMENT_PROVIDER } from "@/lib/payments";
import { WISE_LIVE, WISE_SANDBOX } from "@/lib/wise";
import { emailProvider } from "@/lib/email";
import { adminCounts } from "@/lib/admin-counts";
import { cashFigures, signedUsd } from "@/lib/cash-figures";
import { adminZone } from "@/lib/zones";
import { MonthCalendar, NextStep, PageIntro, Stats, dayKey } from "@/components/admin/Dash";
import { ACTIVITY_SELECT, ActivityTable, type ActivityEntry } from "@/components/admin/ActivityTable";
import { Countdown } from "@/components/Countdown";
import { CheckCircle, ChevronRight } from "@/components/icons";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { lengthWords } from "@/lib/booking-rules";

export const metadata = { title: "Admin" };

/** One kind of thing waiting for our team: how many, what, what to do about it, and the tab it's on. */
type Need = { n: number; what: string; next: string; href: string; tab: string };

/** Something set up for real money, or not yet: what it is, where it stands, and what's missing. */
type SetupItem = { label: string; ready: boolean; status: string; hint?: string };

/** A session for the "Next up" card. */
type NextSession = { id: string; starts_at: string; minutes: number; artist: string; learner: string; total_cents: number | null };

/** The bank dispute whose evidence is due soonest. */
type DueDispute = {
  id: string;
  amount_cents: number;
  evidence_due_at: string;
  payment_id: string | null;
  kind: string | null;
  ref_id: string | null;
  learner: string | null;
  artist: string | null;
  title: string | null;
  fixing: number;
};

const STRIPE_LIVE = !!process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_live_");

async function Overview({ searchParams }: { searchParams: PageProps<"/admin">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const now = new Date().toISOString();
  const today = dayKey(now, tz);
  const month = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : today.slice(0, 7);

  // What needs us, most urgent first (a deadline with money on it, then money on hold, then the rest), so the top of
  // the list is what to open first.
  const c = await adminCounts();
  const say = (n: number, single: string, plural: string) => (n === 1 ? single : plural);
  const disputeFixes = c.fixes - c.reportFixes;
  const needs: Need[] = [
    {
      n: c.disputes,
      what: say(c.disputes, "Bank dispute to answer or rule on", "Bank disputes to answer or rule on"),
      next: "Send the bank evidence before its deadline, or rule whose fault it was",
      href: "/admin/cases?d=waiting#cases",
      tab: "Cases",
    },
    {
      n: c.reports,
      what: say(c.reports, "Problem report to decide", "Problem reports to decide"),
      next: "Refund the learner, pay the artist, or give them 72 hours to fix it",
      href: "/admin/reports",
      tab: "Reports",
    },
    {
      n: c.reportFixes,
      what: say(c.reportFixes, "Fix from an artist to check", "Fixes from artists to check"),
      next: "Watch the new video and say whether it’s right",
      href: "/admin/reports",
      tab: "Reports",
    },
    {
      n: disputeFixes,
      what: say(disputeFixes, "Fix to a disputed tutorial to check", "Fixes to disputed tutorials to check"),
      next: "Watch the fix, then send it to the bank as evidence",
      href: "/admin/cases?d=waiting#cases",
      tab: "Cases",
    },
    {
      n: c.payouts,
      what: say(c.payouts, "Payout that failed or came back", "Payouts that failed or came back"),
      next: "Check the artist’s account details, or top up Wise",
      href: "/admin/payments?show=attention#payouts",
      tab: "Payouts",
    },
    {
      n: c.checks,
      what: say(c.checks, "Tutorial check an artist paid for", "Tutorial checks artists paid for"),
      next: "Watch it and tick the checklist: pass it for the Verified badge, or say what to change",
      href: "/admin/tutorials?view=checks",
      tab: "Tutorials",
    },
    {
      n: c.reported,
      what: say(c.reported, "Report about a look or an artist", "Reports about looks or artists"),
      next: "Look at what was reported, then act on it or dismiss it",
      href: "/admin/reports",
      tab: "Reports",
    },
    {
      n: c.triesReported,
      what: say(c.triesReported, "Report about a Try or a comment", "Reports about Tries or comments"),
      next: "Hide it if it breaks the community rules, or leave it up",
      href: "/admin/reports#try-reports-h",
      tab: "Reports",
    },
    {
      n: c.hidden,
      what: say(c.hidden, "Hidden artist", "Hidden artists"),
      next: "Look into what happened, and show them again when they should be",
      href: "/admin/people?side=artist&show=hidden",
      tab: "People",
    },
    {
      n: c.drafts,
      what: say(c.drafts, "Blog post to approve", "Blog posts to approve"),
      next: "Read it, then approve it",
      href: "/admin/blog",
      tab: "Blog",
    },
    {
      n: c.issue,
      what: say(c.issue, "Newsletter issue to approve", "Newsletter issues to approve"),
      next: "Read it and approve it: nothing is sent until you do",
      href: "/admin/newsletter",
      tab: "Newsletter",
    },
    {
      n: c.links,
      what: say(c.links, "Store link to check by hand", "Store links to check by hand"),
      next: "Open the link and say whether it’s the product the artist named",
      href: "/admin/affiliates#by-hand",
      tab: "Affiliates",
    },
  ].filter((x) => x.n > 0);
  const waiting = needs.reduce((s, x) => s + x.n, 0);
  const tabs = new Set(needs.map((x) => x.tab)).size;

  // This month's money, as the Cash flow tab counts it, against the same days last month.
  const zoned = DateTime.fromISO(now).setZone(tz);
  const monthStart = zoned.startOf("month");
  const iso = (d: DateTime) => d.toUTC().toISO()!;
  const f = await cashFigures(iso(monthStart), now);
  const before = await cashFigures(iso(monthStart.minus({ months: 1 })), iso(monthStart.minus({ months: 1 }).plus(zoned.diff(monthStart))));
  // What Blurbule kept on the website and its share of the app's sales, together (the Cash flow tab's headline).
  const diff = f.keptAll - before.keptAll;
  // Sales and sessions: on the website, and tutorials sold in the app.
  const salesN = f.sales + f.app.tutorialsN;

  const booked = (await one<{ n: number; c: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(p.total_cents - p.refunded_cents), 0) AS c
       FROM bookings b LEFT JOIN payments p ON p.id = b.payment_id
      WHERE b.status = 'confirmed' AND b.ends_at > ?`,
    now,
  ))!;
  const awaiting = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM bookings WHERE status = 'requested' AND ends_at > ?", now))!.n;

  // The one thing to look at first: the bank evidence due soonest (a real deadline, with money on it), else the first
  // thing waiting for us, else the next session.
  const due = await one<DueDispute>(
    `SELECT d.id, d.amount_cents, d.evidence_due_at, d.payment_id, p.kind, p.ref_id, lu.name AS learner, au.name AS artist, l.title,
            EXISTS (SELECT 1 FROM fix_requests f WHERE f.dispute_id = d.id AND f.closed_at IS NULL AND f.ready_at IS NULL) AS fixing
       FROM disputes d LEFT JOIN payments p ON p.id = d.payment_id
       LEFT JOIN users lu ON lu.id = p.user_id LEFT JOIN users au ON au.id = p.expert_id
       LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
      WHERE d.ruling IS NULL AND d.outcome IS NULL AND d.status != 'warning_closed' AND d.answered = 0 AND d.provider = 'stripe'
        AND d.evidence_due_at > ?
      ORDER BY d.evidence_due_at LIMIT 1`,
    now,
  );
  const next = await one<NextSession>(
    `SELECT b.id, b.starts_at, b.minutes, a.name AS artist, le.name AS learner, p.total_cents
       FROM bookings b JOIN users a ON a.id = b.expert_id JOIN users le ON le.id = b.user_id LEFT JOIN payments p ON p.id = b.payment_id
      WHERE b.status = 'confirmed' AND b.starts_at > ? ORDER BY b.starts_at LIMIT 1`,
    now,
  );

  // A dot on each day of the month in view with a session booked or held, as on the Bookings tab.
  const [y, m] = month.split("-").map(Number);
  const dots = new Map<string, number>();
  for (const r of await all<{ starts_at: string }>(
    "SELECT starts_at FROM bookings WHERE status IN ('requested','confirmed','completed','no_show_user','no_show_expert') AND starts_at >= ? AND starts_at < ?",
    new Date(Date.UTC(y, m - 1, 1) - 86_400_000).toISOString(),
    new Date(Date.UTC(y, m, 1) + 86_400_000).toISOString(),
  )) {
    const k = dayKey(r.starts_at, tz);
    if (k.startsWith(month)) dots.set(k, (dots.get(k) ?? 0) + 1);
  }

  // The newest changes in the activity log, as a table like the Activity page's, and how many there are.
  const entries = await all<ActivityEntry>(`${ACTIVITY_SELECT} ORDER BY a.created_at DESC, a.seq DESC LIMIT 5`);
  const changes = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM admin_log"))!.n;

  // Ready for real money: card payments, payouts and email, each live or not, and what's missing.
  const mail = emailProvider();
  const setup: SetupItem[] = [
    PAYMENT_PROVIDER === "test"
      ? { label: "Card payments", ready: false, status: "Test mode", hint: "No money moves. Add STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY and STRIPE_WEBHOOK_SECRET." }
      : STRIPE_LIVE
        ? { label: "Card payments", ready: true, status: "Stripe, live" }
        : { label: "Card payments", ready: false, status: "Stripe test keys", hint: "No real money moves. Swap in the live keys to take payments." },
    !WISE_LIVE
      ? { label: "Payouts to artists", ready: false, status: "Test mode", hint: "Nothing is sent. Add WISE_API_TOKEN and WISE_PROFILE_ID." }
      : WISE_SANDBOX
        ? { label: "Payouts to artists", ready: false, status: "Wise sandbox", hint: "No real money moves. Set WISE_ENV to live to pay artists." }
        : { label: "Payouts to artists", ready: true, status: "Wise, live" },
    mail === "resend" || mail === "postmark"
      ? { label: "Email", ready: true, status: mail === "resend" ? "Resend" : "Postmark" }
      : {
          label: "Email",
          ready: false,
          status: "Not set up",
          hint:
            mail === "log"
              ? "Emails go to the server log instead. Add EMAIL_PROVIDER, its key and EMAIL_FROM."
              : "Nothing is emailed, so nobody can confirm their email or pay. Add EMAIL_PROVIDER, its key and EMAIL_FROM.",
        },
  ];
  const ready = setup.filter((s) => s.ready).length;
  const codes = affiliateStatus();
  const codesSet = codes.filter((a) => a.configured).length;

  const first = needs[0];
  const caseHref = (d: DueDispute) => (d.kind === "live" && d.ref_id ? `/admin/cases/${d.ref_id}` : d.payment_id ? `/admin/cases/${d.payment_id}` : "/admin/cases#cases");

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro title="Overview">
        What needs you, how this month’s money is doing, and what’s coming up. Every figure and row opens the tab it comes from.
      </PageIntro>

      <Stats
        label="Today at a glance"
        items={[
          {
            label: "Waiting for you",
            value: String(waiting),
            note: waiting ? `On ${tabs} tab${tabs === 1 ? "" : "s"}` : "Nothing to do",
            tone: waiting ? "warn" : "plain",
            href: first ? first.href : undefined,
          },
          {
            label: "Collected this month",
            value: formatUsd(f.collected + f.app.tutorials),
            note: `${salesN === 1 ? "1 sale or session" : `${salesN} sales and sessions`}${f.app.tutorialsN ? `, ${f.app.tutorialsN} of them in the app` : ""}`,
            href: "/admin/cash-flow",
          },
          {
            label: "Blurbule kept this month",
            value: signedUsd(f.keptAll),
            // An estimate: card processing counts the card fee charged, not what Stripe took (the Cash flow tab says so).
            note: `Estimated. ${diff === 0 ? "The same as the same days last month" : `${diff < 0 ? "Down" : "Up"} ${formatUsd(Math.abs(diff))} on the same days last month`}`,
            href: "/admin/cash-flow",
          },
          {
            label: "Sessions coming up",
            value: String(booked.n),
            note: awaiting ? `${formatUsd(booked.c)} paid, ${awaiting} waiting for the artist` : `${formatUsd(booked.c)} paid`,
            href: "/admin/bookings",
          },
        ]}
      />

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {/* The one dark card on the page: what to look at first. */}
          {due ? (
            <Link href={caseHref(due)} className="block rounded-[24px] bg-ink p-6 text-white transition-colors hover:bg-cocoa">
              <p className="text-label font-semibold text-white/70">Next up: bank evidence</p>
              <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">
                {due.fixing ? "Wait for the artist’s fix, then send the bank evidence" : "Send the bank evidence in Stripe"}
              </p>
              <p className="mt-1 text-white/80">
                {formatUsd(due.amount_cents)} disputed
                {due.learner ? ` by ${due.learner}` : ""}
                {due.kind === "video" ? ` for “${due.title ?? "a tutorial"}”` : due.artist ? ` for a session with ${due.artist}` : ""}. Due {formatWhen(due.evidence_due_at, tz)}.
              </p>
              <span className="mt-4 inline-block [&_.chip]:bg-white/15 [&_.chip]:text-white">
                <Countdown until={due.evidence_due_at} label="Time left to send the bank evidence" />
              </span>
            </Link>
          ) : first ? (
            <Link href={first.href} className="block rounded-[24px] bg-ink p-6 text-white transition-colors hover:bg-cocoa">
              <p className="text-label font-semibold text-white/70">Next up, on {first.tab}</p>
              <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">
                {first.n} {first.what.charAt(0).toLowerCase()}
                {first.what.slice(1)}
              </p>
              <p className="mt-1 text-white/80">{first.next}.</p>
            </Link>
          ) : next ? (
            <Link href={`/admin/cases/${next.id}`} className="block rounded-[24px] bg-ink p-6 text-white transition-colors hover:bg-cocoa">
              <p className="text-label font-semibold text-white/70">Next session</p>
              <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">
                {next.artist} with {next.learner}
              </p>
              <p className="mt-1 text-white/80">
                {formatWhen(next.starts_at, tz)}, {lengthWords(next.minutes)}{next.total_cents ? `, ${formatUsd(next.total_cents)}` : ""}
              </p>
              <span className="mt-4 inline-block [&_.chip]:bg-white/15 [&_.chip]:text-white">
                <Countdown until={next.starts_at} label="Until it starts" />
              </span>
            </Link>
          ) : (
            <div className="rounded-[24px] bg-ink p-6 text-white">
              <p className="text-label font-semibold text-white/70">Next up</p>
              <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">Nothing’s due</p>
              <p className="mt-1 text-white/80">New reports, disputes and sessions show up here first.</p>
            </div>
          )}

          <section className="mt-10" aria-labelledby="needs-h">
            <h3 id="needs-h" className="display display-4 text-ink">
              Needs you
            </h3>
            {needs.length === 0 ? (
              <p className="mt-4 flex items-center gap-2 border-y border-line py-5 text-small text-ink-2">
                <CheckCircle className="size-5 shrink-0 text-sage" />
                Nothing right now. Anything waiting for you shows up here, and on its tab.
              </p>
            ) : (
              <ul role="list" className="mt-4 border-t border-line">
                {needs.map((x) => (
                  <li key={x.what} className="border-b border-line">
                    <Link href={x.href} className="group flex min-h-[72px] items-center gap-4 py-3">
                      <span className="display grid size-12 shrink-0 place-items-center rounded-[14px] bg-blush-100 text-[22px] leading-none tabular-nums text-rose-800">{x.n}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 group-hover:decoration-rose-700">{x.what}</span>
                        <span className="mt-0.5 block">
                          <NextStep>{x.next}</NextStep>
                        </span>
                      </span>
                      <span className="chip hidden shrink-0 text-[13px] sm:inline-flex">{x.tab}</span>
                      <ChevronRight className="size-5 shrink-0 text-ink-2" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="mt-10" aria-labelledby="latest-h">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h3 id="latest-h" className="display display-4 text-ink">
                Latest changes
              </h3>
              <Link href="/admin/activity" className="link inline-flex min-h-11 items-center text-small">
                See all activity
              </Link>
            </div>
            {entries.length === 0 ? (
              <p className="mt-4 border-y border-line py-5 text-small text-ink-2">Nothing yet. Every change made on these pages is listed here, with who made it.</p>
            ) : (
              <div className="mt-3">
                <ActivityTable
                  entries={entries}
                  tz={tz}
                  now={now}
                  label="Latest changes"
                  footer={changes > entries.length ? `The ${entries.length} newest of ${changes.toLocaleString("en-US")} changes.` : `${changes === 1 ? "1 change" : `${changes} changes`} so far.`}
                />
              </div>
            )}
          </section>
        </div>

        <aside aria-label="Calendar and set-up" className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <MonthCalendar
              month={month}
              today={today}
              selected={null}
              dots={dots}
              href={(d) => `/admin/bookings?day=${d}&month=${d.slice(0, 7)}`}
              monthHref={(mm) => (mm === today.slice(0, 7) ? "/admin" : `/admin?month=${mm}`)}
            />
            <p className="px-1 text-label text-ink-2">A dot marks a day with a session requested, booked or held. Pick a day to see it on Bookings.</p>
          </div>

          <section aria-labelledby="setup-h" className="card p-5">
            <h3 id="setup-h" className="font-semibold text-ink">
              Ready for real money
            </h3>
            <p className="mt-1 text-label text-ink-2">
              {ready === setup.length ? "Everything’s live." : `${ready} of ${setup.length} live. Keys go in Netlify’s environment variables, then redeploy the site.`}
            </p>
            <ul role="list" className="mt-4 flex flex-col gap-3.5">
              {setup.map((s) => (
                <li key={s.label} className="flex gap-3">
                  <span aria-hidden className={`mt-1.5 size-2.5 shrink-0 rounded-full ${s.ready ? "bg-sage" : "bg-amber"}`} />
                  <div className="min-w-0 text-small">
                    <p className="text-ink">
                      <span className="font-semibold">{s.label}</span>
                      <span className={s.ready ? "text-sage" : "text-amber"}>: {s.status}</span>
                    </p>
                    {s.hint && <p className="mt-0.5 text-label text-ink-2 [overflow-wrap:anywhere]">{s.hint}</p>}
                  </div>
                </li>
              ))}
            </ul>
            <Link href="/admin/affiliates" className="group mt-4 flex min-h-11 items-center justify-between gap-3 border-t border-line pt-3 text-small">
              <span>
                <span className="font-semibold text-ink">Affiliate codes</span>
                <span className="text-ink-2">
                  : {codesSet} of {codes.length} stores
                </span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-ink-2 group-hover:text-ink" />
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Overview searchParams={searchParams} />
    </Suspense>
  );
}
