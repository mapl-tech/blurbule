import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { all, nowIso } from "@/lib/db";
import { adminZone, formatInZone } from "@/lib/zones";
import { PageSkeleton } from "@/components/ui";
import { PageIntro, Pills, SearchBox, Stats } from "@/components/admin/Dash";
import { CheckCircle } from "@/components/icons";
import { markAnswered } from "@/app/actions/admin";
import { CONTACT_EMAIL, CONTACT_TOPICS, ORDERS_EMAIL, describeBrowser, isContactTopic, type ContactTopic } from "@/lib/contact";

export const metadata = { title: "Admin: Messages" };

type Message = {
  id: string; name: string; email: string; topic: ContactTopic; message: string; created_at: string; page: string | null; browser: string | null;
  user_id: string | null; role: string | null; learns: number | null; teaches: number | null; account_name: string | null;
  /** Their account: the one they were signed in to, or one with the email they gave. Null for a guest. */
  account_id: string | null;
  answered_at: string | null; answered_by: string | null;
};

/** What they are on Blurbule: a learner, an artist, both, or a guest with no account (the user, 2026-12-13). */
function whoWords(m: Message) {
  if (!m.account_id || !m.role) return "Guest";
  if (m.role === "admin") return "Our team";
  return m.learns && m.teaches ? "Learner and artist" : m.teaches ? "Artist" : m.learns ? "Learner" : "Member";
}

/** "Member" or "Guest", as a chip, and whether a member was signed in when they wrote. */
function Membership({ m }: { m: Message }) {
  const member = !!m.account_id && !!m.role;
  return (
    <div className="flex flex-col items-start gap-1">
      <span className={`rounded-full px-2.5 py-0.5 text-tag font-semibold ${member ? "bg-tint-olive text-olive-ink" : "bg-paper-2 text-ink-2"}`}>{member ? "Member" : "Guest"}</span>
      <span className="text-tag text-ink-2">{member ? (m.user_id ? "Signed in when they wrote" : "Wrote while signed out, same email") : "No account with this email"}</span>
    </div>
  );
}

const DAY = 86_400_000;

/**
 * Every message sent with the Contact us form (the user, 2026-12-12: "all info from the contact form in each column
 * including the persons info, purpose/subject and message"): who wrote and how to reach them, what it's about, the message
 * in full, and where they wrote from. Filter by topic, search any of it.
 */
async function AdminMessages({ searchParams }: { searchParams: PageProps<"/admin/messages">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/messages");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const topic = isContactTopic(sp.topic) ? sp.topic : "";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const answered = sp.answered === "no" || sp.answered === "yes" ? sp.answered : "";

  const messages = await all<Message>(
    `SELECT m.id, m.name, m.email, m.topic, m.message, m.created_at, m.page, m.browser, m.user_id,
            u.id AS account_id, u.role, u.learner_since IS NOT NULL AS learns, u.artist_since IS NOT NULL AS teaches, u.name AS account_name,
            m.answered_at, a.name AS answered_by
       FROM contact_messages m
       LEFT JOIN users u ON u.id = COALESCE(m.user_id, (SELECT x.id FROM users x WHERE lower(x.email) = lower(m.email) AND x.password_hash != 'deleted' LIMIT 1))
       LEFT JOIN users a ON a.id = m.answered_by
      WHERE (?1 = '' OR m.topic = ?1)
        AND (?2 = '' OR m.name LIKE '%' || ?2 || '%' OR m.email LIKE '%' || ?2 || '%' OR m.message LIKE '%' || ?2 || '%')
        AND (?3 = '' OR (?3 = 'no' AND m.answered_at IS NULL) OR (?3 = 'yes' AND m.answered_at IS NOT NULL))
      ORDER BY m.created_at DESC LIMIT 500`,
    topic,
    q,
    answered,
  );
  const byTopic = new Map((await all<{ topic: ContactTopic; n: number }>("SELECT topic, COUNT(*) AS n FROM contact_messages GROUP BY topic")).map((r) => [r.topic, r.n]));
  const total = [...byTopic.values()].reduce((a, b) => a + b, 0);
  const now = Date.parse(nowIso());
  const since = (days: number) => new Date(now - days * DAY).toISOString();
  const week = (await all<{ n: number }>("SELECT COUNT(*) AS n FROM contact_messages WHERE created_at >= ?", since(7)))[0].n;
  // Members: signed in when they wrote, or writing with the email of an account. Everyone else is a guest.
  const members = (await all<{ n: number }>(
    `SELECT COUNT(*) AS n FROM contact_messages m
      WHERE m.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM users x WHERE lower(x.email) = lower(m.email) AND x.password_hash != 'deleted')`,
  ))[0].n;
  const waiting = (await all<{ n: number }>("SELECT COUNT(*) AS n FROM contact_messages WHERE answered_at IS NULL"))[0].n;
  const money = (byTopic.get("payment") ?? 0) + (byTopic.get("payout") ?? 0) + (byTopic.get("live") ?? 0);
  const top = [...byTopic.entries()].sort((a, b) => b[1] - a[1])[0];

  const href = (o: { topic?: string; q?: string; answered?: string }) => {
    const p = new URLSearchParams();
    const t = o.topic ?? topic;
    if (t) p.set("topic", t);
    const query = o.q ?? q;
    if (query) p.set("q", query);
    const a = o.answered ?? answered;
    if (a) p.set("answered", a);
    const s = p.toString();
    return `/admin/messages${s ? `?${s}` : ""}`;
  };
  const when = (iso: string) => formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

  const empty =
    answered === "no" && !q && !topic
      ? "Every message has had a reply."
      : q || topic || answered
        ? "No messages match. Try fewer or different words."
        : "No messages yet. They appear here, newest first, as soon as someone uses the Contact us form.";
  return (
    <div className="container-page pt-8">
      <PageIntro
        title="Messages"
        aside={<SearchBox action="/admin/messages" q={q} keep={{ ...(topic ? { topic } : {}), ...(answered ? { answered } : {}) }} clearHref={href({ q: "" })} label="Search messages" placeholder="Name, email or words in the message" />}
      >
        Everything sent with the Contact us form, newest first. Reply by email: the address opens a reply with their subject. Then mark it responded, so nobody is missed or answered twice. The Contact us page shows {CONTACT_EMAIL}
        {CONTACT_EMAIL.endsWith(".example") ? ", a placeholder until CONTACT_EMAIL is set." : "."}
        {ORDERS_EMAIL !== CONTACT_EMAIL && ` Messages about payments, refunds, bookings and payouts are copied to ${ORDERS_EMAIL}, the rest to ${CONTACT_EMAIL}.`}
      </PageIntro>

      <Stats
        label="Messages in figures"
        items={[
          { label: "Messages", value: String(total), note: `${week} in the last 7 days` },
          {
            label: "Not responded to",
            value: String(waiting),
            note: waiting ? "Mark each one once you’ve replied" : "Everyone has had a reply",
            tone: waiting ? "warn" : "plain",
            href: waiting ? href({ answered: "no" }) : undefined,
          },
          { label: "From members", value: String(members), note: `${total - members} from guests` },
          { label: "About money or bookings", value: String(money), note: top ? `Most asked: ${CONTACT_TOPICS[top[0]].toLowerCase()}` : "Nothing yet" },
        ]}
      />

      <div className="mt-8">
        <Pills
          label="Show messages"
          items={[
            { label: "Everything", count: total, href: href({ answered: "" }), current: !answered },
            { label: "Not responded to", count: waiting, href: href({ answered: "no" }), current: answered === "no" },
            { label: "Resolved", count: total - waiting, href: href({ answered: "yes" }), current: answered === "yes" },
          ]}
        />
      </div>

      {q && (
        <p role="status" className="mt-3 text-small text-ink-2">
          {messages.length === 0 ? "No messages" : `${messages.length} message${messages.length === 1 ? "" : "s"}`} matching “{q}”.
        </p>
      )}

      {/* Phones: one block per message. Wider screens: a table, a column for each part of the form, shown with its
          headings even before the first message. Same facts. */}
      {messages.length === 0 ? (
        <p className="card mt-4 p-6 text-ink-2 lg:hidden">{empty}</p>
      ) : (
          <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
            {messages.map((m) => (
              <li key={m.id} className="flex flex-col gap-2 p-4">
                <From m={m} />
                <Membership m={m} />
                <p className="text-small font-semibold text-ink">{CONTACT_TOPICS[m.topic]}</p>
                <p className="text-small whitespace-pre-line [overflow-wrap:anywhere] text-ink">{m.message}</p>
                <p className="text-tag text-ink-2">
                  <time dateTime={m.created_at}>{when(m.created_at)}</time>
                </p>
                <SentFrom m={m} />
                <Answered m={m} when={when} />
              </li>
            ))}
          </ul>
      )}
          <div className="relative card mt-4 hidden overflow-x-auto lg:block">
            <table className="w-full text-small">
              <thead className="border-b border-line text-left text-label text-ink-2">
                <tr>
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold whitespace-nowrap">Received</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">From</th>
                  <th scope="col" className="py-3 pr-4 font-semibold whitespace-nowrap">Guest or member</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">Topic</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">Message</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">Sent from</th>
                  <th scope="col" className="py-3 pr-5 font-semibold">Responded</th>
                </tr>
              </thead>
              <tbody>
                {messages.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 pr-5 pl-5 text-ink-2">
                      {empty}
                    </td>
                  </tr>
                )}
                {messages.map((m) => (
                  <tr key={m.id} className="border-b border-line align-top last:border-0">
                    <td className="py-4 pr-4 pl-5 whitespace-nowrap text-ink-2">
                      <time dateTime={m.created_at}>{when(m.created_at)}</time>
                    </td>
                    <td className="w-[15rem] py-4 pr-4">
                      <From m={m} />
                    </td>
                    <td className="w-[10rem] py-4 pr-4">
                      <Membership m={m} />
                    </td>
                    <td className="w-[13rem] py-4 pr-4 font-medium text-ink">{CONTACT_TOPICS[m.topic]}</td>
                    <td className="min-w-[20rem] py-4 pr-4">
                      <p className="max-w-[44rem] whitespace-pre-line [overflow-wrap:anywhere] text-ink">{m.message}</p>
                    </td>
                    <td className="w-[14rem] py-4 pr-4">
                      <SentFrom m={m} />
                    </td>
                    <td className="w-[11rem] py-4 pr-5">
                      <Answered m={m} when={when} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
    </div>
  );
}

/** Their name and email (a reply with their topic as the subject), and who they were on Blurbule, linked to their file. */
function From({ m }: { m: Message }) {
  const side = m.teaches && !m.learns ? "artist" : "learner";
  return (
    <div className="min-w-0">
      <p className="font-semibold text-ink">{m.name}</p>
      <a
        href={`mailto:${m.email}?subject=${encodeURIComponent(`Re: ${CONTACT_TOPICS[m.topic]}`)}`}
        className="block text-small break-all text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700"
      >
        {m.email}
      </a>
      {m.account_id && m.role && (
      <p className="mt-1 text-tag text-ink-2">
        {m.role !== "admin" ? (
          <Link href={`/admin/people/${m.account_id}?side=${side}`} className="link">
            {whoWords(m)}: open their file
          </Link>
        ) : (
          whoWords(m)
        )}
      </p>
      )}
    </div>
  );
}

/** Whether our team has replied: a tick with who and when (resolved), or a button to mark it once someone has. */
function Answered({ m, when }: { m: Message; when: (iso: string) => string }) {
  if (m.answered_at) {
    return (
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-1.5 font-semibold text-sage">
          <CheckCircle className="size-5" />
          Responded
        </p>
        <p className="text-tag text-ink-2">
          {when(m.answered_at)}
          {m.answered_by ? `, by ${m.answered_by.split(" ")[0]}` : ""}
        </p>
        <form action={markAnswered.bind(null, m.id, false)}>
          <button className="text-tag font-semibold text-rose-700 underline underline-offset-4" aria-label={`Mark the message from ${m.name} as not responded to`}>
            Undo
          </button>
        </form>
      </div>
    );
  }
  return (
    <form action={markAnswered.bind(null, m.id, true)}>
      <button className="btn btn-secondary btn-sm whitespace-nowrap" aria-label={`Mark the message from ${m.name} as responded to`}>
        Mark responded
      </button>
    </form>
  );
}

/** The page they wrote from and their browser, to help with bugs. */
function SentFrom({ m }: { m: Message }) {
  const browser = describeBrowser(m.browser);
  if (!m.page && !browser) return <span className="text-tag text-ink-3">Not known</span>;
  return (
    <p className="text-tag text-ink-2">
      {m.page && (
        <a href={m.page} className="block underline decoration-rose-700/40 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-rose-700">
          {m.page.replace(/^https?:\/\/[^/]+/, "") || "/"}
        </a>
      )}
      {browser && <span className="mt-1 block">{browser}</span>}
    </p>
  );
}

export default function AdminMessagesPage(props: PageProps<"/admin/messages">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminMessages searchParams={props.searchParams} />
    </Suspense>
  );
}
