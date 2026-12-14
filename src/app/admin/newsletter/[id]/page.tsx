import { Suspense } from "react";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { adminZone, zoneAbbr } from "@/lib/zones";
import { requireUser } from "@/lib/auth";
import { one, parseJson } from "@/lib/db";
import { renderEmailHtml } from "@/lib/email";
import { DAILY_LIMIT, issueMessage, type IssueItem, type IssueRow } from "@/lib/newsletter";
import { approveIssue, refreshIssueItems, withdrawIssue } from "@/app/actions/newsletter";
import { IssueForm } from "@/components/AdminBlogForms";
import { BackLink, PageSkeleton } from "@/components/ui";

export const metadata = { title: "Newsletter issue" };

/** One issue, like a blog post's page: edit it on the left, approve it on the right, and see it as it arrives. */
async function EditIssue({ params }: { params: PageProps<"/admin/newsletter/[id]">["params"] }) {
  const admin = await requireUser(["admin"], "/admin/newsletter");
  const { id } = await params;
  const issue = await one<IssueRow & { sent: number; total: number; approver: string | null; subscribed: number }>(
    `SELECT i.*, (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.issue_id = i.id AND d.status = 'sent') AS sent,
            (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.issue_id = i.id) AS total,
            (SELECT name FROM users WHERE id = i.approved_by) AS approver,
            (SELECT COUNT(*) FROM newsletter_subscribers WHERE status = 'subscribed') AS subscribed
       FROM newsletter_issues i WHERE i.id = ?`,
    id,
  );
  if (!issue) notFound();
  const zone = adminZone(admin.timezone);
  const zoneName = zoneAbbr(zone);
  // The zone's own short name (EST), which en-GB dates would print as "GMT-5".
  const when = (iso: string) => `${DateTime.fromISO(iso).setZone(zone).setLocale("en-GB").toFormat("ccc d LLLL 'at' HH:mm")} ${zoneAbbr(zone, iso)}`;
  const editable = issue.status === "ready" || issue.status === "paused";
  const approved = editable && !!issue.approved_at;
  const items = parseJson<IssueItem[]>(issue.items, []);

  return (
    <div className="container-page pt-8 pb-20">
      <BackLink href="/admin/newsletter">All issues</BackLink>
      <header className="max-w-[44rem]">
        <h2 className="display display-3 text-ink">{issue.subject}</h2>
        <p className="mt-3 text-small text-ink-2">
          {issue.status === "sent"
            ? `Sent ${issue.sent_at ? when(issue.sent_at) : ""} to ${issue.sent} subscriber${issue.sent === 1 ? "" : "s"}.`
            : issue.status === "sending"
              ? `Sending: ${issue.sent} of ${issue.total} sent so far, up to ${DAILY_LIMIT} a day.`
              : approved
                ? `Approved${issue.approver ? ` by ${issue.approver.split(" ")[0]}` : ""}: goes out ${when(issue.send_at)} to everyone subscribed then (${issue.subscribed} now).`
                : `Waiting for your approval: nothing has been sent. It would go to ${issue.subscribed} subscriber${issue.subscribed === 1 ? "" : "s"}.`}
        </p>
      </header>

      <div className="mt-10 grid gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-16">
        <section aria-label="Edit" className="flex flex-col gap-10">
          {editable ? (
            <IssueForm id={issue.id} subject={issue.subject} intro={issue.intro} />
          ) : (
            <div className="whitespace-pre-line text-ink">{issue.intro}</div>
          )}
          <div>
            <h3 className="text-small font-semibold text-ink">What&apos;s in it</h3>
            <p className="mt-1 text-small text-ink-2">Only things that are on Blurbule, each linked: posts that went out and tutorials on the site.</p>
            {items.length === 0 ? (
              <p className="mt-3 border-y border-line py-4 text-small text-ink-2">Nothing yet.</p>
            ) : (
              <ul role="list" className="mt-3 border-t border-line text-small">
                {items.map((i) => (
                  <li key={i.url} className="border-b border-line py-2.5">
                    <a href={i.url} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
                      {i.title}
                    </a>
                    <span className="block text-ink-2">{i.text}</span>
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <form action={refreshIssueItems.bind(null, issue.id)} className="mt-3">
                <button className="btn btn-ghost btn-sm -ml-3.5">Add anything newer</button>
              </form>
            )}
          </div>
        </section>

        <aside className="flex flex-col gap-8 lg:sticky lg:top-24 lg:self-start" aria-label="Approve">
          {editable && !approved && (
            <div className="flex flex-col gap-4">
              <h3 className="display display-4 text-ink">Approve it</h3>
              <form action={approveIssue.bind(null, issue.id, "planned", undefined)}>
                <button className="btn btn-primary w-full">Approve for {when(issue.send_at)}</button>
              </form>
              <form action={approveIssue.bind(null, issue.id, "now", undefined)}>
                <button className="btn btn-secondary w-full">Send now</button>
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
          {!editable && <p className="text-small text-ink-2">{issue.status === "sent" ? "This issue has gone out." : "This issue has started going out, so it can’t be changed."}</p>}
        </aside>
      </div>

      <section className="mt-16 border-t border-line pt-10" aria-labelledby="preview-h">
        <h3 id="preview-h" className="text-small font-semibold text-ink-2">
          How it looks in an inbox, as saved
        </h3>
        <iframe
          title={`Preview of “${issue.subject}”`}
          srcDoc={renderEmailHtml(issueMessage(issue, "you@example.com", "preview"))}
          sandbox=""
          className="mt-6 h-[44rem] w-full max-w-[44rem] rounded-[16px] border border-line bg-white"
        />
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
