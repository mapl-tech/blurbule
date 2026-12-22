import Link from "next/link";
import { Suspense } from "react";
import { DateTime } from "luxon";
import { adminZone, zoneAbbr } from "@/lib/zones";
import { requireUser } from "@/lib/auth";
import { all, nowIso, one, parseJson } from "@/lib/db";
import { emailProvider } from "@/lib/email";
import {
  AUDIENCE_LABEL,
  AUDIENCES,
  DAILY_LIMIT,
  GROUP_SQL,
  isAudience,
  issueEmpty,
  issueMonth,
  sendTo,
  senderLine,
  SOURCE_LABEL,
  waitingForAddress,
  type Audience,
  type IssueItem,
  type IssueRow,
  type Source,
} from "@/lib/newsletter";
import { timerState } from "@/lib/scheduled";
import { approveIssue, withdrawIssue } from "@/app/actions/newsletter";
import { BuildIssueButton, DeleteSubscriber } from "@/components/AdminBlogForms";
import { PageIntro, Pills, SearchBox, Stats } from "@/components/admin/Dash";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Newsletter" };

type Issue = IssueRow & { sent: number; failed: number; total: number };
type Subscriber = {
  id: string;
  email: string;
  status: "pending" | "subscribed" | "unsubscribed";
  created_at: string;
  confirmed_at: string | null;
  unsubscribed_at: string | null;
  source: Source;
  learns: boolean;
  teaches: boolean;
};

/** Who each newsletter is for, as the page says it. */
const WHO: Record<Audience, string> = {
  learners: "subscribers with a learner profile",
  artists: "subscribers with an artist profile",
  general: "subscribers with no profile on Blurbule",
};

const groupsOf = (s: Pick<Subscriber, "learns" | "teaches">) =>
  s.learns && s.teaches ? "Learners, Artists" : s.learns ? "Learners" : s.teaches ? "Artists" : "General";

/** How many are subscribed in any of these groups now: who an issue would go to. */
async function readers(groups: Audience[]) {
  return (await one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM newsletter_subscribers s WHERE s.status = 'subscribed' AND (${groups.map((g) => GROUP_SQL[g]).join(" OR ")})`,
  ))!.n;
}

const STATUS_CHIP: Record<Subscriber["status"], { label: string; tone: string }> = {
  subscribed: { label: "Subscribed", tone: "bg-tint-olive text-olive-ink" },
  unsubscribed: { label: "Unsubscribed", tone: "bg-paper-2 text-ink-2" },
  pending: { label: "Not confirmed yet", tone: "bg-amber-soft text-amber" },
};

/**
 * The newsletters, laid out like the Blog tab (the user, 2026-12-13: "copy the blogs format into the newsletter tab. still
 * record number, people that are subscribed and their email"), one group at a time (the user, 2026-12-15: "separate
 * newsletters that will go to artists vs those that will go to learners"): its issues waiting for approval, those coming
 * up, those sent, then everyone in the group who asked for it: subscribed since when, and those who unsubscribed and
 * when (the user, 2026-12-13). Nothing goes out until it's approved.
 */
async function AdminNewsletter({ searchParams }: { searchParams: PageProps<"/admin/newsletter">["searchParams"] }) {
  const admin = await requireUser(["admin"], "/admin/newsletter");
  const sp = await searchParams;
  const zone = adminZone(admin.timezone);
  // The zone's own short name (EST), which these dates would print as "GMT-5".
  const when = (iso: string) => `${DateTime.fromISO(iso).setZone(zone).setLocale("en-US").toFormat("ccc, LLLL d 'at' h:mm a")} ${zoneAbbr(zone, iso)}`;
  const day = (iso: string) => DateTime.fromISO(iso).setZone(zone).setLocale("en-US").toFormat("LLL d, yyyy");
  const now = nowIso();
  const group: Audience = isAudience(sp.for) ? sp.for : "learners";
  const label = AUDIENCE_LABEL[group];
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const list = sp.list === "subscribed" || sp.list === "unsubscribed" || sp.list === "pending" ? sp.list : "";

  const sizes = (await one<Record<Audience, number>>(
    `SELECT ${AUDIENCES.map((a) => `COUNT(CASE WHEN s.status = 'subscribed' AND ${GROUP_SQL[a]} THEN 1 END) AS "${a}"`).join(", ")}
       FROM newsletter_subscribers s`,
  ))!;
  const people = (await one<{ subscribed: number; unsubscribed: number; pending: number; month: number; left: number }>(
    `SELECT COUNT(CASE WHEN s.status = 'subscribed' THEN 1 END) AS subscribed, COUNT(CASE WHEN s.status = 'unsubscribed' THEN 1 END) AS unsubscribed,
            COUNT(CASE WHEN s.status = 'pending' THEN 1 END) AS pending,
            COUNT(CASE WHEN s.status = 'subscribed' AND s.confirmed_at >= ?1 THEN 1 END) AS month,
            COUNT(CASE WHEN s.status = 'unsubscribed' AND s.unsubscribed_at >= ?1 THEN 1 END) AS "left"
       FROM newsletter_subscribers s WHERE ${GROUP_SQL[group]}`,
    new Date(Date.parse(nowIso()) - 30 * 86_400_000).toISOString(),
  ))!;
  const issues = await all<Issue>(
    `SELECT i.*, (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.issue_id = i.id AND d.status = 'sent') AS sent,
            (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.issue_id = i.id AND d.status = 'failed') AS failed,
            (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.issue_id = i.id) AS total
       FROM newsletter_issues i WHERE i.audience = ? ORDER BY i.created_at DESC LIMIT 40`,
    group,
  );
  const waiting = issues.filter((i) => (i.status === "ready" || i.status === "paused") && !i.approved_at);
  const coming = issues.filter((i) => (i.status === "ready" && i.approved_at) || i.status === "sending").sort((a, b) => a.send_at.localeCompare(b.send_at));
  const sent = issues.filter((i) => i.status === "sent");
  const thisMonth = issueMonth(new Date());
  const madeThisMonth = issues.some((i) => i.month === thisMonth && i.status !== "skipped");
  const skippedThisMonth = issues.some((i) => i.month === thisMonth && i.status === "skipped");
  const reach = new Map(await Promise.all(waiting.map(async (i) => [i.id, await readers(sendTo(i))] as const)));
  const subscribers = await all<Subscriber>(
    `SELECT s.id, s.email, s.status, s.created_at, s.confirmed_at, s.unsubscribed_at, s.source, ${GROUP_SQL.learners} AS learns, ${GROUP_SQL.artists} AS teaches
       FROM newsletter_subscribers s
      WHERE ${GROUP_SQL[group]} AND (?1 = '' OR s.status = ?1) AND (?2 = '' OR s.email LIKE '%' || ?2 || '%')
      ORDER BY COALESCE(s.unsubscribed_at, s.confirmed_at, s.created_at) DESC LIMIT 1000`,
    list,
    q,
  );
  const mail = emailProvider();
  const timer = await timerState();
  const href = (o: { list?: string; q?: string }) => {
    const p = new URLSearchParams();
    if (group !== "learners") p.set("for", group);
    const l = o.list ?? list;
    if (l) p.set("list", l);
    const s = o.q ?? q;
    if (s) p.set("q", s);
    const str = p.toString();
    return `/admin/newsletter${str ? `?${str}` : ""}#subscribers-h`;
  };
  const items = (i: Issue) => parseJson<IssueItem[]>(i.items, []).length;
  const groupList = (i: Issue) => sendTo(i).map((a) => AUDIENCE_LABEL[a]).join(" and ");

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro title="Newsletter">
        Three newsletters, each for its own readers: Learners goes to {WHO.learners}, Artists to {WHO.artists} (someone
        with both gets both), and General to {WHO.general}. You can send any issue to more groups too. In the first week of
        each month the Learners and General issues are made from what’s new, and the Artists one is made empty for
        your news. Nothing is sent until you approve it.
      </PageIntro>

      <div className="mt-8">
        <Pills
          label="Which newsletter"
          items={AUDIENCES.map((a) => ({
            label: AUDIENCE_LABEL[a],
            count: sizes[a],
            href: a === "learners" ? "/admin/newsletter" : `/admin/newsletter?for=${a}`,
            current: a === group,
          }))}
        />
        <p className="mt-2 text-small text-ink-2">
          The {label} newsletter goes to {WHO[group]}: {sizes[group]} subscribed now.
        </p>
      </div>

      <Stats
        label={`The ${label} newsletter in figures`}
        items={[
          { label: "Subscribed", value: String(people.subscribed), note: `${people.month} joined in the last 30 days`, href: href({ list: "subscribed", q: "" }) },
          { label: "Unsubscribed", value: String(people.unsubscribed), note: `${people.left} in the last 30 days`, href: href({ list: "unsubscribed", q: "" }) },
          { label: "Waiting for approval", value: String(waiting.length), note: waiting.length ? "Nothing goes out until you approve it" : "Nothing to approve", tone: waiting.length ? "warn" : "plain" },
          { label: "Issues sent", value: String(sent.length), note: sent[0]?.sent_at ? `Last one ${day(sent[0].sent_at)}` : "None yet" },
        ]}
      />

      <section className="mt-12" aria-labelledby="drafts-h">
        <h2 id="drafts-h" className="display display-4 text-ink">
          Waiting for approval
        </h2>
        {waiting.length === 0 ? (
          <div className="mt-4 flex flex-col gap-4 border-y border-line py-5">
            <p className="text-small text-ink-2">
              {madeThisMonth
                ? `Nothing to approve. The next ${label.toLowerCase()} issue is made in the first week of next month.`
                : skippedThisMonth
                  ? `You skipped this month’s ${label.toLowerCase()} issue. The next one is made in the first week of next month, or make this month’s now if you change your mind.`
                  : group === "artists"
                  ? "Nothing to approve. The artists’ issue is made empty in the first week of the month for your news, or make this month’s now."
                  : "Nothing to approve. An issue is made in the first week of the month when there’s something new, or make this month’s now and add your own news."}
            </p>
            {!madeThisMonth && <BuildIssueButton audience={group} label={label} />}
          </div>
        ) : (
          <ul role="list" className="mt-4 border-t border-line">
            {waiting.map((i) => (
              <li key={i.id} className="flex flex-col gap-4 border-b border-line py-6 lg:flex-row lg:items-start lg:justify-between lg:gap-10">
                <div className="min-w-0 max-w-[40rem]">
                  <Link href={`/admin/newsletter/${i.id}`} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                    {i.subject}
                  </Link>
                  <p className="mt-1 text-small text-ink-2">{i.intro.split(/\n/)[0]}</p>
                  {issueEmpty(i) ? (
                    <p className="mt-2 text-small font-semibold text-amber">Empty: add your news before you approve it</p>
                  ) : (
                    <p className="mt-2 text-small font-semibold text-sage">
                      Ready to approve: {items(i)} thing{items(i) === 1 ? "" : "s"} in it, going to {reach.get(i.id)} subscriber
                      {reach.get(i.id) === 1 ? "" : "s"} ({groupList(i)})
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-3">
                  <Link href={`/admin/newsletter/${i.id}`} className={`btn btn-sm ${issueEmpty(i) ? "btn-secondary" : "btn-ghost"}`}>
                    {issueEmpty(i) ? "Add your news" : "Read and edit"}
                  </Link>
                  {!issueEmpty(i) && (
                    <form action={approveIssue.bind(null, i.id, "planned", undefined)}>
                      {/* Its suggested time has passed: approving it sends it within minutes (design review, 2026-12-19). */}
                      <button
                        className="btn btn-secondary btn-sm"
                        aria-label={i.send_at <= now ? `Approve “${i.subject}” and send it now` : `Approve “${i.subject}” for ${when(i.send_at)}`}
                      >
                        {i.send_at <= now ? "Approve and send now" : `Approve for ${when(i.send_at)}`}
                      </button>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-14" aria-labelledby="queued-h">
        <h2 id="queued-h" className="display display-4 text-ink">
          Coming up
        </h2>
        {coming.length === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">Nothing approved yet.</p>
        ) : (
          <ul role="list" className="mt-4 border-t border-line">
            {coming.map((i) => (
              <li key={i.id} className="flex flex-col gap-3 border-b border-line py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                <div className="min-w-0">
                  <Link href={`/admin/newsletter/${i.id}`} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                    {i.subject}
                  </Link>
                  <p className="mt-1 text-small text-ink-2">
                    {i.status === "sending"
                      ? !mail
                        ? "Approved, waiting for an email service: nothing has been sent yet (see Setup below)."
                        : waitingForAddress()
                          ? "Approved, waiting for Blurbule’s mailing address: nothing has been sent yet (see Setup below)."
                          : `Sending: ${i.sent} of ${i.total} sent so far, up to ${DAILY_LIMIT} a day.${i.failed ? ` ${i.failed} couldn’t be sent and will be tried again.` : ""}`
                      : `Approved: goes out ${when(i.send_at)} to ${groupList(i)}`}
                  </p>
                </div>
                {i.status === "ready" && (
                  <form action={withdrawIssue.bind(null, i.id)} className="shrink-0">
                    <button className="btn btn-ghost btn-sm" aria-label={`Withdraw: “${i.subject}”`}>
                      Withdraw
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-14" aria-labelledby="out-h">
        <h2 id="out-h" className="display display-4 text-ink">
          Sent
        </h2>
        {sent.length === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">Nothing sent yet.</p>
        ) : (
          <ul role="list" className="mt-4 border-t border-line">
            {sent.map((i) => (
              <li key={i.id} className="flex flex-col gap-3 border-b border-line py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                <div className="min-w-0">
                  <Link href={`/admin/newsletter/${i.id}`} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                    {i.subject}
                  </Link>
                  <p className="mt-1 text-small text-ink-2">
                    {i.sent_at ? `Sent ${when(i.sent_at)}` : "Sent"}, to {i.sent} subscriber{i.sent === 1 ? "" : "s"}
                    {i.failed ? `, ${i.failed} couldn’t be delivered` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-14 scroll-mt-24" aria-labelledby="subscribers-h">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div>
            <h2 id="subscribers-h" className="display display-4 scroll-mt-24 text-ink">
              Subscribers
            </h2>
            <p className="mt-2 max-w-[44rem] text-small text-ink-2">
              Everyone in the {label} group who asked for the newsletter, the latest first: {WHO[group]}. Only those subscribed
              get it. Anyone who unsubscribes stops getting every newsletter straight away and stays here with the day they left,
              until they ask us to delete their record: use Delete on their row. Source is where they subscribed: the newsletter
              form on the site, or the box they ticked when making an account or at checkout. Not confirmed yet: from the form,
              they haven’t clicked the link in our email, and are removed after a week; from an account sign-up, they haven’t
              confirmed their account’s email yet.
            </p>
          </div>
          <SearchBox action="/admin/newsletter#subscribers-h" q={q} keep={{ ...(group !== "learners" ? { for: group } : {}), ...(list ? { list } : {}) }} clearHref={href({ q: "" })} label="Search subscribers" placeholder="An email address" />
        </div>
        <div className="mt-5">
          <Pills
            label={`Show ${label} subscribers`}
            items={[
              { label: "Everyone", count: people.subscribed + people.unsubscribed + people.pending, href: href({ list: "" }), current: !list },
              { label: "Subscribed", count: people.subscribed, href: href({ list: "subscribed" }), current: list === "subscribed" },
              { label: "Unsubscribed", count: people.unsubscribed, href: href({ list: "unsubscribed" }), current: list === "unsubscribed" },
              { label: "Not confirmed yet", count: people.pending, href: href({ list: "pending" }), current: list === "pending" },
            ]}
          />
        </div>
        <div className="relative card mt-4 overflow-x-auto">
          <table className="w-full text-small">
            <thead className="border-b border-line text-left text-label text-ink-2">
              <tr>
                <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Email</th>
                <th scope="col" className="py-3 pr-4 font-semibold">Status</th>
                <th scope="col" className="py-3 pr-4 font-semibold whitespace-nowrap">Groups</th>
                <th scope="col" className="py-3 pr-4 font-semibold">Source</th>
                <th scope="col" className="py-3 pr-4 font-semibold">Subscribed</th>
                <th scope="col" className="py-3 pr-4 font-semibold">Unsubscribed</th>
                <th scope="col" className="py-3 pr-5 font-semibold">
                  <span className="sr-only">Delete on request</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {subscribers.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 pr-5 pl-5 text-ink-2">
                    {q || list
                      ? "Nobody matches. Try another address."
                      : `Nobody in the ${label} group has subscribed yet. The newsletter form is at the foot of every page, and there’s a box to tick when making an account and at checkout.`}
                  </td>
                </tr>
              )}
              {subscribers.map((s) => (
                <tr key={s.id} className="border-b border-line align-top last:border-0">
                  {/* Wide enough to read an address whole: on a phone the table scrolls sideways instead. */}
                  <td className="min-w-[14rem] py-3 pr-4 pl-5">
                    <a href={`mailto:${s.email}`} className="font-medium break-all text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                      {s.email}
                    </a>
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap">
                    <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${STATUS_CHIP[s.status].tone}`}>{STATUS_CHIP[s.status].label}</span>
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap text-ink-2">{groupsOf(s)}</td>
                  <td className="py-3 pr-4 whitespace-nowrap text-ink-2">{SOURCE_LABEL[s.source] ?? s.source}</td>
                  <td className="py-3 pr-4 whitespace-nowrap text-ink-2">
                    {s.confirmed_at ? (
                      day(s.confirmed_at)
                    ) : (
                      <>
                        Not yet
                        <span className="block text-tag">Signed up {day(s.created_at)}</span>
                      </>
                    )}
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap text-ink-2">{s.unsubscribed_at ? day(s.unsubscribed_at) : "–"}</td>
                  <td className="py-3 pr-5 text-right whitespace-nowrap">
                    <DeleteSubscriber id={s.id} email={s.email} subscribed={s.status === "subscribed"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-14 border-t border-line pt-8" aria-labelledby="nl-setup-h">
        <h2 id="nl-setup-h" className="display display-4 text-ink">
          Setup
        </h2>
        <ul className="mt-3 flex max-w-[46rem] list-disc flex-col gap-2 pl-5 text-ink-2">
          <li>
            {mail === "resend" || mail === "postmark"
              ? `Sending through ${mail === "resend" ? "Resend" : "Postmark"}, up to ${DAILY_LIMIT} newsletters a day (NEWSLETTER_DAILY_LIMIT), so account emails always have room.`
              : mail === "log"
                ? "No email service yet: newsletters are written to the server log instead of sent. Set EMAIL_PROVIDER, its key and EMAIL_FROM."
                : "No email service yet, so nothing is sent: approved issues wait until one is set up (EMAIL_PROVIDER, its key and EMAIL_FROM)."}
          </li>
          <li>
            {senderLine()
              ? `Each newsletter ends with “${senderLine()}”, as Canada’s anti-spam law asks.`
              : "Newsletters can’t go out until Blurbule’s mailing address is set (BUSINESS_ADDRESS): Canada’s anti-spam law asks every newsletter for the sender’s name, a mailing address and a way to get in touch. Approved issues wait until then."}
          </li>
          <li>
            {timer.running
              ? `Scheduled jobs are on: Netlify’s timer runs them every 5 minutes. Last run: ${when(timer.seenAt!)}.`
              : timer.set
                ? `Netlify’s timer ${timer.seenAt ? `hasn’t run the scheduled jobs since ${when(timer.seenAt)}` : "hasn’t run the scheduled jobs yet"}, so visits to the site run them until it does. Check the scheduled-jobs function in Netlify.`
                : "Scheduled jobs run while people use the site. For reliable timing, set CRON_SECRET in Netlify: its timer then runs them every 5 minutes."}
          </li>
        </ul>
      </section>
    </div>
  );
}

export default function AdminNewsletterPage(props: PageProps<"/admin/newsletter">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminNewsletter searchParams={props.searchParams} />
    </Suspense>
  );
}
