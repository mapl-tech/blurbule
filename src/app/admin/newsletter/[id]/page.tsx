import { Suspense } from "react";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { adminZone, zoneAbbr } from "@/lib/zones";
import { requireUser } from "@/lib/auth";
import { nowIso, one, parseJson } from "@/lib/db";
import { renderEmailHtml } from "@/lib/email";
import {
  AUDIENCE_LABEL,
  AUDIENCES,
  DAILY_LIMIT,
  GROUP_SQL,
  issueEmpty,
  issueMessage,
  sampleReader,
  sendTo,
  waitingForAddress,
  type Audience,
  type IssueItem,
  type IssueRow,
} from "@/lib/newsletter";
import { approveIssue, deleteIssue, refreshIssueItems, removeIssueItem, withdrawIssue } from "@/app/actions/newsletter";
import { AddIssueItemForm, IssueForm, IssueRecipientsForm } from "@/components/AdminBlogForms";
import { BackLink, PageSkeleton } from "@/components/ui";

export const metadata = { title: "Newsletter issue" };

/** How each group's copy is described over its preview. */
const PREVIEW_FOR: Record<Audience, string> = {
  learners: "As a learner gets it",
  artists: "As an artist gets it",
  general: "As a subscriber with no profile gets it",
};

/**
 * One issue, like a blog post's page: edit it on the left (its words, what's in it, who gets it), approve it on the
 * right, and see it as it arrives for each group it goes to, since the end of it is made for each reader.
 */
async function EditIssue({ params }: { params: PageProps<"/admin/newsletter/[id]">["params"] }) {
  const admin = await requireUser(["admin"], "/admin/newsletter");
  const { id } = await params;
  const issue = await one<IssueRow & { sent: number; total: number; approver: string | null }>(
    `SELECT i.*, (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.issue_id = i.id AND d.status = 'sent') AS sent,
            (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.issue_id = i.id) AS total,
            (SELECT name FROM users WHERE id = i.approved_by) AS approver
       FROM newsletter_issues i WHERE i.id = ?`,
    id,
  );
  if (!issue) notFound();
  const groups = sendTo(issue);
  const counts = (await one<Record<Audience, number> & { reach: number }>(
    `SELECT ${AUDIENCES.map((a) => `COUNT(CASE WHEN ${GROUP_SQL[a]} THEN 1 END) AS "${a}"`).join(", ")},
            COUNT(CASE WHEN ${groups.map((g) => GROUP_SQL[g]).join(" OR ")} THEN 1 END) AS reach
       FROM newsletter_subscribers s WHERE s.status = 'subscribed'`,
  ))!;
  const zone = adminZone(admin.timezone);
  const zoneName = zoneAbbr(zone);
  // The zone's own short name (EST), which these dates would print as "GMT-5".
  const when = (iso: string) => `${DateTime.fromISO(iso).setZone(zone).setLocale("en-US").toFormat("ccc, LLLL d 'at' h:mm a")} ${zoneAbbr(zone, iso)}`;
  const editable = issue.status === "ready" || issue.status === "paused";
  const approved = editable && !!issue.approved_at;
  const empty = issueEmpty(issue);
  const items = parseJson<IssueItem[]>(issue.items, []);
  const label = AUDIENCE_LABEL[issue.audience];
  const groupList = groups.map((g) => AUDIENCE_LABEL[g]).join(" and ");
  const people = (n: number) => `${n} subscriber${n === 1 ? "" : "s"}`;

  return (
    <div className="container-page pt-8 pb-20">
      <BackLink href={issue.audience === "learners" ? "/admin/newsletter" : `/admin/newsletter?for=${issue.audience}`}>Newsletter</BackLink>
      <header className="max-w-[44rem]">
        <p className="text-small font-semibold text-ink-2">
          <span className="rounded-full bg-paper-2 px-2.5 py-0.5 text-tag font-semibold text-ink">{label} newsletter</span>
        </p>
        <h1 className="display display-3 mt-3 text-ink">{issue.subject}</h1>
        <p className="mt-3 text-small text-ink-2">
          {issue.status === "sent"
            ? `Sent ${issue.sent_at ? when(issue.sent_at) : ""} to ${people(issue.sent)}.`
            : issue.status === "sending"
              ? `Sending: ${issue.sent} of ${issue.total} sent so far, up to ${DAILY_LIMIT} a day.`
              : approved
                ? `Approved${issue.approver ? ` by ${issue.approver.split(" ")[0]}` : ""}: goes out ${when(issue.send_at)} to everyone subscribed then in ${groupList} (${counts.reach} now).`
                : `Waiting for your approval: nothing has been sent. It would go to ${people(counts.reach)} in ${groupList}.`}
        </p>
        {issue.status !== "sent" && waitingForAddress() && (
          <p className="notice mt-4">
            It can’t go out until Blurbule’s mailing address is set (BUSINESS_ADDRESS): Canada’s anti-spam law asks every
            newsletter for one. You can still approve it, and it waits until then.
          </p>
        )}
      </header>

      <div className="mt-10 grid gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-16">
        <section aria-label="Edit" className="flex flex-col gap-10">
          {editable ? (
            <IssueForm id={issue.id} subject={issue.subject} intro={issue.intro} />
          ) : (
            <div className="whitespace-pre-line text-ink">{issue.intro}</div>
          )}
          <div>
            <h3 className="text-small font-semibold text-ink">What’s in it</h3>
            <p className="mt-1 text-small text-ink-2">
              {issue.audience === "artists"
                ? "Your own news and tips for artists, each with a link if there’s somewhere to go."
                : "Your own news first, then what’s new on Blurbule since the last issue: posts that went out and looks that were published, each linked."}
            </p>
            {items.length === 0 ? (
              <p className="mt-3 border-y border-line py-4 text-small text-ink-2">Nothing yet.</p>
            ) : (
              <ul role="list" className="mt-3 border-t border-line text-small">
                {items.map((i, n) => (
                  <li key={`${n}-${i.title}`} className="flex items-start justify-between gap-4 border-b border-line py-2.5">
                    <div className="min-w-0">
                      {i.url ? (
                        <a href={i.url} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                          {i.title}
                        </a>
                      ) : (
                        <span className="font-semibold text-ink">{i.title}</span>
                      )}
                      {i.own && <span className="ml-2 rounded-full bg-tint-olive px-2 py-0.5 text-tag font-semibold text-olive-ink">Your news</span>}
                      {i.text && <span className="block text-ink-2">{i.text}</span>}
                    </div>
                    {editable && (
                      <form action={removeIssueItem.bind(null, issue.id, n, i.title)} className="shrink-0">
                        <button className="link text-small" aria-label={`Take “${i.title}” out`}>
                          Take out
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && issue.audience !== "artists" && (
              <form action={refreshIssueItems.bind(null, issue.id)} className="mt-3">
                <button className="btn btn-ghost btn-sm -ml-3.5">Collect what’s new again</button>
              </form>
            )}
          </div>
          {editable && <AddIssueItemForm id={issue.id} />}
          {editable ? (
            <IssueRecipientsForm id={issue.id} audience={issue.audience} sendTo={groups} counts={counts} />
          ) : (
            <p className="text-small text-ink-2">It went to {groupList}.</p>
          )}
        </section>

        <aside className="flex flex-col gap-8 lg:sticky lg:top-24 lg:self-start" aria-label="Approve">
          {editable && !approved && empty && (
            <div className="flex flex-col gap-3">
              <h3 className="display display-4 text-ink">Approve it</h3>
              <p className="notice">There’s nothing in it yet. Add your news, or change the opening words, before you approve it.</p>
            </div>
          )}
          {editable && !approved && !empty && (
            <div className="flex flex-col gap-4">
              <h3 className="display display-4 text-ink">Approve it</h3>
              {/* Once its suggested time has passed, approving it sends it at once: Send now says that (design review,
                  2026-12-19: "Approve for" a time already gone). */}
              {issue.send_at > nowIso() && (
                <form action={approveIssue.bind(null, issue.id, "planned", undefined)}>
                  <button className="btn btn-primary w-full">Approve for {when(issue.send_at)}</button>
                </form>
              )}
              <form action={approveIssue.bind(null, issue.id, "now", undefined)}>
                <button className={`btn w-full ${issue.send_at > nowIso() ? "btn-secondary" : "btn-primary"}`}>Send now</button>
              </form>
              <form action={approveIssue.bind(null, issue.id, "at")} className="flex flex-col gap-2 border-t border-line pt-4">
                <label htmlFor="n-at" className="field-label">
                  Or choose a time ({zoneName})
                </label>
                <input id="n-at" name="at" type="datetime-local" required className="input" />
                <button className="btn btn-ghost btn-sm self-start">Approve for that time</button>
              </form>
            </div>
          )}
          {approved && (
            <form action={withdrawIssue.bind(null, issue.id)} className="flex flex-col gap-3">
              <p className="text-small text-ink-2">Withdrawing it takes back the approval. It waits for approval again, and nothing is sent.</p>
              <button className="btn btn-secondary self-start">Withdraw</button>
            </form>
          )}
          {editable && !approved && (
            <details className="border-t border-line pt-4">
              <summary className="cursor-pointer text-small font-semibold text-ink">Skip this month</summary>
              <form action={deleteIssue.bind(null, issue.id)} className="mt-3 flex flex-col gap-3">
                <p className="text-small text-ink-2">
                  Nothing has been sent. Skipping it means no {label.toLowerCase()} issue this month, and it isn’t made again by
                  itself. You can still make it from the Newsletter page.
                </p>
                <button className="btn btn-secondary btn-sm self-start">Skip it</button>
              </form>
            </details>
          )}
          {!editable && (
            <p className="text-small text-ink-2">
              {issue.status === "sent"
                ? "This issue has gone out."
                : issue.status === "skipped"
                  ? "You skipped this issue, so it won’t be sent. Make this month’s again from the Newsletter page if you change your mind."
                  : "This issue has started going out, so it can’t be changed."}
            </p>
          )}
        </aside>
      </div>

      <section className="mt-16 border-t border-line pt-10" aria-labelledby="preview-h">
        <h3 id="preview-h" className="text-small font-semibold text-ink-2">
          How it looks in an inbox, as saved
        </h3>
        <p className="mt-1 max-w-[44rem] text-small text-ink-2">The end of it is made for each reader, so here it is for each group it goes to.</p>
        <div className="mt-6 flex flex-col gap-10">
          {groups.map((g) => (
            <div key={g}>
              <h4 className="text-small font-semibold text-ink">{PREVIEW_FOR[g]}</h4>
              <iframe
                title={`Preview of “${issue.subject}”: ${PREVIEW_FOR[g].toLowerCase()}`}
                srcDoc={renderEmailHtml(issueMessage(issue, sampleReader(g)))}
                sandbox=""
                className="mt-3 h-[44rem] w-full max-w-[44rem] rounded-[16px] border border-line bg-white"
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function EditIssuePage(props: PageProps<"/admin/newsletter/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EditIssue params={props.params} />
    </Suspense>
  );
}
