import Link from "next/link";
import type { ReactNode } from "react";
import { formatUsd } from "@/lib/money";
import { formatInZone } from "@/lib/zones";
import type { CaseDecision, CaseDispute, CaseFault, CaseLine, RefundCase, ToUsDispute } from "@/lib/admin-refunds";
import { mediaUrl } from "@/lib/media";
import { videoLength } from "@/lib/video";
import { Countdown } from "@/components/Countdown";
import { Pills } from "./Dash";
import { DisputeNextStep } from "./Money";

// The Cases tab's table of refunds and bank disputes (lib/admin-refunds.ts; the user, 2026-12-13): one row per sale or
// session, its columns grouped by what they answer, the buyer kept in view while it scrolls sideways. On a phone, a card
// per case with the same groups.

const FAULT: Record<CaseFault, { label: string; tone: string }> = {
  artist: { label: "Artist", tone: "bg-tint-pink text-fuchsia-ink" },
  learner: { label: "Learner", tone: "bg-amber-soft text-amber" },
  blurbule: { label: "Blurbule", tone: "bg-tint-peach text-tangerine-ink" },
  nobody: { label: "No one", tone: "bg-paper-2 text-ink-2" },
  undecided: { label: "Not decided yet", tone: "text-ink-2 ring-1 ring-line ring-inset" },
};

const DISPUTE: Record<CaseDispute["state"], { label: string; tone: string }> = {
  open: { label: "Open", tone: "bg-amber-soft text-amber" },
  won: { label: "Won", tone: "bg-sage-soft text-sage" },
  lost: { label: "Lost", tone: "bg-danger-soft text-danger" },
  closed: { label: "Closed", tone: "bg-paper-2 text-ink-2" },
};

const TONE: Record<NonNullable<CaseLine["tone"]>, string> = {
  plain: "text-ink",
  good: "text-sage",
  warn: "text-amber",
  bad: "text-danger",
  muted: "text-ink-2",
};

const Chip = ({ label, tone }: { label: string; tone: string }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-tag font-semibold whitespace-nowrap ${tone}`}>{label}</span>
);

const Muted = ({ children }: { children: ReactNode }) => <span className="text-ink-2">{children}</span>;

/** "Dec 8", or "Dec 8, 2025" from another year. */
function short(iso: string, tz: string) {
  const year = (d: string) => formatInZone(d, tz, { year: "numeric" });
  return formatInZone(iso, tz, { month: "short", day: "numeric", ...(year(iso) === year(new Date().toISOString()) ? {} : { year: "numeric" }) });
}

function Lines({ lines, tz, none }: { lines: CaseLine[]; tz: string; none: string }) {
  if (!lines.length) return <Muted>{none}</Muted>;
  return (
    <ul role="list" className="flex flex-col gap-1">
      {lines.map((l, i) => (
        <li key={i} className={TONE[l.tone ?? "plain"]}>
          {l.text}
          {l.at && <span className="text-ink-2">, {short(l.at, tz)}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Who a fault chip names: the person, or what it meant for Blurbule. */
function faultWho(f: CaseFault, c: RefundCase) {
  return f === "artist" ? c.artist.name : f === "learner" ? c.buyer.name : f === "blurbule" ? "Our mistake" : f === "nobody" ? "Nobody’s fault" : null;
}

const BY: Record<CaseDecision["by"], string | null> = { team: "Our team", rules: "Automatically", bank: null, ruling: null };

/** Each decision on whose fault it was: whose, who decided and when, what, and the note written with it. */
function Decisions({ c, tz }: { c: RefundCase; tz: string }) {
  if (!c.decisions.length) return <Muted>Not recorded</Muted>;
  return (
    <ul role="list" className="flex flex-col gap-3">
      {c.decisions.map((d, i) => {
        const who = d.fault ? faultWho(d.fault, c) : null;
        return (
          <li key={i} className="flex flex-col items-start gap-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Chip {...(d.fault ? FAULT[d.fault] : { label: "Not recorded", tone: FAULT.undecided.tone })} />
              {who && <span className="text-tag text-ink-2">{who}</span>}
            </span>
            {d.by === "ruling" ? (
              <a href={`#next-${c.paymentId}`} className="link text-tag font-semibold text-amber">
                {d.what}
              </a>
            ) : (
              <span className={`text-tag ${d.by === "bank" ? "text-ink-2" : "text-ink"}`}>
                {BY[d.by] && (
                  <span className="font-semibold">
                    {BY[d.by]}
                    {d.at ? `, ${short(d.at, tz)}` : ""}:{" "}
                  </span>
                )}
                {d.what}
              </span>
            )}
            {d.note && (
              <span className="text-tag text-ink-2" title={d.note.length > 160 ? d.note : undefined}>
                “{d.note.length > 160 ? `${d.note.slice(0, 159).trimEnd()}…` : d.note}”
              </span>
            )}
            {d.recovery && <span className="text-tag text-ink-2">{d.recovery}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Watch({ id, children }: { id: string; children: ReactNode }) {
  return (
    <a href={mediaUrl(id)!} target="_blank" rel="noreferrer" className="link font-semibold">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** The video in question: the tutorial video the learner bought (while it's kept), or the session's recordings. */
function VideoInQuestion({ c, tz }: { c: RefundCase; tz: string }) {
  const m = c.media;
  if (m.kind === "live") {
    if (!m.recordings.length) return <Muted>No recording</Muted>;
    return (
      <ul role="list" className="flex flex-col gap-1.5">
        {m.recordings.map((r, i) => (
          <li key={r.fileId} className="flex flex-col gap-0.5">
            <Watch id={r.fileId}>{m.recordings.length > 1 ? `Watch recording ${i + 1}` : "Watch the recording"}</Watch>
            <span className="text-tag text-ink-2">Saved {short(r.at, tz)}</span>
          </li>
        ))}
      </ul>
    );
  }
  if (m.fileId) {
    return (
      <span className="flex flex-col gap-0.5">
        <Watch id={m.fileId}>Watch the video they bought</Watch>
        {m.seconds ? <span className="text-tag text-ink-2">{videoLength(m.seconds)}</span> : null}
      </span>
    );
  }
  if (m.currentId) {
    return (
      <span className="flex flex-col gap-0.5">
        <span className="text-tag text-ink-2">
          {m.byFix ? "Replaced with the artist’s fix" : "Replaced by the artist"}
          {m.replacedAt ? `, ${short(m.replacedAt, tz)}` : ""}: the one they bought isn’t kept.
        </span>
        <Watch id={m.currentId}>Watch the video now</Watch>
      </span>
    );
  }
  return <Muted>No video kept</Muted>;
}

function Deadline({ c, tz }: { c: RefundCase; tz: string }) {
  const d = c.deadline;
  if (!d) return <Muted>No deadline</Muted>;
  return (
    <span className="flex flex-col gap-0.5">
      <span className={TONE[d.tone ?? "plain"]}>
        {d.text}
        {d.at && <span className="text-ink-2">, {short(d.at, tz)}</span>}
      </span>
      {d.due && (
        <>
          <Countdown until={d.due} label="Time left for the artist to fix it" className="text-tag" />
          <span className="text-tag text-ink-2">Due {formatInZone(d.due, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</span>
        </>
      )}
    </span>
  );
}

/** The dispute itself: where it stands, how much, when it was opened, and what the bank (and the learner) said. */
function DisputeAbout({ c, tz }: { c: RefundCase; tz: string }) {
  const d = c.dispute!;
  return (
    <span className="flex flex-col items-start gap-1.5">
      <Chip {...DISPUTE[d.state]} />
      <span className="text-tag text-ink-2">
        {formatUsd(d.amountCents)} disputed, opened {short(d.openedAt, tz)}.{" "}
        {d.state === "won"
          ? `We kept the ${formatUsd(d.amountCents)}.`
          : d.state === "lost"
            ? `Their bank refunded them ${formatUsd(d.amountCents)}.`
            : d.state === "closed"
              ? "The bank closed its inquiry: nothing was lost."
              : d.answered
                ? "We sent evidence."
                : "No evidence sent yet."}
      </span>
      <Issue c={c} />
    </span>
  );
}

function Charged({ d }: { d: CaseDispute }) {
  if (!d.charged) return <Muted>{d.held === "undecided" ? "Once you rule" : d.held === "waiting" ? "Once the bank decides" : "Nobody"}</Muted>;
  const who = d.charged.who === "artist" ? "The artist" : d.charged.who === "learner" ? "The learner" : "Blurbule";
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-semibold text-ink">
        {who}: <span className="tabular-nums">{formatUsd(d.charged.cents)}</span>
      </span>
      <span className="text-tag text-ink-2">{d.charged.note}</span>
    </span>
  );
}

const Money = ({ cents, note, tone = "plain" }: { cents: number; note?: ReactNode; tone?: "plain" | "good" | "bad" }) => (
  <span className="flex flex-col gap-0.5">
    <span className={`font-semibold tabular-nums ${!cents ? "text-ink-2" : tone === "good" ? "text-sage" : tone === "bad" ? "text-danger" : "text-ink"}`}>{formatUsd(cents)}</span>
    {note && <span className="text-tag text-ink-2">{note}</span>}
  </span>
);

function Buyer({ c }: { c: RefundCase }) {
  const gone = c.buyer.email.endsWith("@deleted.invalid");
  return (
    <span className="flex flex-col gap-0.5">
      <Link href={`/admin/people/${c.buyer.id}`} className="link font-semibold text-ink">
        {c.buyer.name}
      </Link>
      {!gone && (
        <a href={`mailto:${c.buyer.email}`} className="link text-tag text-ink-2 break-all">
          {c.buyer.email}
        </a>
      )}
    </span>
  );
}

function Item({ c }: { c: RefundCase }) {
  return (
    <span className="flex flex-col gap-0.5">
      <Link href={c.href} className="link font-semibold text-ink">
        {c.kind === "video" ? `“${c.title}”` : c.title}
      </Link>
      <span className="text-tag text-ink-2">
        {c.kind === "video" ? "Tutorial by " : "Session with "}
        <Link href={`/admin/people/${c.artist.id}`} className="link">
          {c.artist.name}
        </Link>
      </span>
    </span>
  );
}

function Issue({ c }: { c: RefundCase }) {
  if (!c.issue.length) return <Muted>None given</Muted>;
  return (
    <ul role="list" className="flex flex-col gap-1.5">
      {c.issue.map((i, n) => (
        <li key={n}>
          <span className="text-ink">{i.label}</span>
          {i.detail && <span className="block text-tag text-ink-2">“{i.detail}”</span>}
        </li>
      ))}
    </ul>
  );
}

const refunded = (c: RefundCase) => <Money cents={c.refunded.cents} note={c.refunded.lines.join("; ") || undefined} />;
/** Nothing collected: still open (the bank or our ruling to come), or nothing to collect. */
const nothing = (c: RefundCase) => (c.dispute?.held === "waiting" || c.dispute?.held === "undecided" ? "Nothing yet" : "Nothing to collect");
const recovered = (c: RefundCase) => <Money cents={c.recovered.cents} tone="good" note={c.recovered.from ? `from ${c.recovered.from}` : undefined} />;
const owed = (c: RefundCase) => <Money cents={c.owed.cents} tone="bad" note={c.owed.by ? `by ${c.owed.by}` : undefined} />;

// --- The two tables: one grid, its columns grouped by what they answer ---------------------------

type Col = {
  head: string;
  /** "d" on the wide table, "p" on a phone's card: ids inside it (form fields) must differ between the two. */
  cell: (c: RefundCase, where: "d" | "p") => ReactNode;
  width?: string;
  /** Shown in the card's heading on a phone, not as a line of it. */
  inHeading?: boolean;
  /** On a phone, the whole width of the card, above its lines (a dispute's next step, with its forms). */
  phoneWide?: boolean;
  total?: (cases: RefundCase[]) => ReactNode;
  /** An id for the cell on the wide table, to link to (a dispute's next step). */
  cellId?: (c: RefundCase) => string;
};
type Group = { head: string; cols: Col[] };

const sum = (cases: RefundCase[], pick: (c: RefundCase) => number) => cases.reduce((s, c) => s + pick(c), 0);
const totals = {
  paid: (cases: RefundCase[]) => <span className="tabular-nums">{formatUsd(sum(cases, (c) => c.paidCents))}</span>,
  recovered: (cases: RefundCase[]) => <span className="tabular-nums text-sage">{formatUsd(sum(cases, (c) => c.recovered.cents))}</span>,
  owed: (cases: RefundCase[]) => {
    const n = sum(cases, (c) => c.owed.cents);
    return <span className={`tabular-nums ${n ? "text-danger" : ""}`}>{formatUsd(n)}</span>;
  },
  refunded: (cases: RefundCase[]) => <span className="tabular-nums">{formatUsd(sum(cases, (c) => c.refunded.cents))}</span>,
};

/**
 * Cases as a table on wider screens (the buyer kept in view while it scrolls sideways, a rule down the side of each
 * group) and as a card per case on a phone and tablet, with the same groups.
 */
function CaseGrid({ label, cases, groups, tz }: { label: string; cases: RefundCase[]; groups: Group[]; tz: string }) {
  const edge = "border-l border-line";
  const th = "px-4 pt-1 pb-3 font-semibold whitespace-nowrap";
  const td = "px-4 py-3.5";
  const cols = groups.flatMap((g, gi) => g.cols.map((col, ci) => ({ col, edge: gi > 0 && ci === 0 })));
  const last = cols.length - 1;
  return (
    <>
      {/* Phone and tablet: a card per case. */}
      <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
        {cases.map((c) => (
          <li key={c.paymentId} className="flex flex-col gap-3 p-4 text-small">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Item c={c} />
                <span className="mt-1 block text-tag text-ink-2">
                  Bought by{" "}
                  <Link href={`/admin/people/${c.buyer.id}`} className="link">
                    {c.buyer.name}
                  </Link>
                  , {short(c.paidAt, tz)}
                </span>
              </div>
              <span className="shrink-0 font-semibold tabular-nums text-ink">{formatUsd(c.paidCents)}</span>
            </div>
            {cols
              .filter(({ col }) => col.phoneWide)
              .map(({ col }) => (
                <div key={col.head} className="rounded-[14px] bg-paper-2/60 p-3.5">
                  <p className="mb-2 text-label font-semibold text-ink-2">{col.head}</p>
                  {col.cell(c, "p")}
                </div>
              ))}
            <dl className="grid grid-cols-[minmax(7rem,9rem)_1fr] gap-x-4 gap-y-2.5">
              {cols
                .filter(({ col }) => !col.inHeading && !col.phoneWide)
                .map(({ col }) => (
                  <div key={col.head} className="contents">
                    <dt className="text-ink-2">{col.head}</dt>
                    <dd className="min-w-0">{col.cell(c, "p")}</dd>
                  </div>
                ))}
            </dl>
          </li>
        ))}
      </ul>

      {/* Wider screens: the table. */}
      <div role="region" aria-label={`${label}, scrolls sideways`} tabIndex={0} className="relative card scroll-shadows-x mt-4 hidden overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rose-700)] lg:block">
        <table className="w-max min-w-full border-separate border-spacing-0 text-small">
          <thead className="text-left align-bottom text-label text-ink-2">
            <tr>
              <th scope="col" rowSpan={2} className="sticky left-0 z-10 border-b border-line bg-card py-3 pr-4 pl-5 font-semibold whitespace-nowrap text-ink-2 shadow-[1px_0_0_var(--line)]">
                Buyer
              </th>
              {groups.map((g, gi) => (
                <th key={g.head} scope="colgroup" colSpan={g.cols.length} className={`${gi > 0 ? edge : ""} px-4 pt-3 pb-1 font-semibold text-ink`}>
                  {g.head}
                </th>
              ))}
            </tr>
            <tr className="[&>th]:border-b [&>th]:border-line">
              {cols.map(({ col, edge: e }, i) => (
                <th key={col.head} scope="col" className={`${e ? edge : ""} ${th} ${i === last ? "pr-5" : ""}`}>
                  {col.head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="align-top">
            {cases.map((c) => (
              <tr key={c.paymentId} className="[&>*]:border-b [&>*]:border-line">
                <th scope="row" className="sticky left-0 z-10 w-[12rem] max-w-[12rem] bg-card py-3.5 pr-4 pl-5 text-left font-normal shadow-[1px_0_0_var(--line)]">
                  <Buyer c={c} />
                </th>
                {cols.map(({ col, edge: e }, i) => (
                  <td key={col.head} id={col.cellId?.(c)} className={`${e ? edge : ""} ${td} ${col.width ?? ""} ${i === last ? "pr-5" : ""} scroll-mt-28`}>
                    {col.cell(c, "d")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot className="align-top font-semibold">
            <tr>
              <th scope="row" className="sticky left-0 z-10 bg-card py-3.5 pr-4 pl-5 text-left shadow-[1px_0_0_var(--line)]">
                {cases.length === 1 ? "1 case" : `${cases.length} cases`}
              </th>
              {cols.map(({ col, edge: e }, i) => (
                <td key={col.head} className={`${e ? edge : ""} ${td} ${i === last ? "pr-5" : ""}`}>
                  {col.total?.(cases)}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

/** The columns both tables share. */
const SALE = (tz: string): Col[] => [
  { head: "Video or session", cell: (c) => <Item c={c} />, width: "w-[14rem] min-w-[12rem]", inHeading: true },
  { head: "Video in question", cell: (c) => <VideoInQuestion c={c} tz={tz} />, width: "w-[13rem] min-w-[11rem]" },
  { head: "Paid", cell: (c) => <Money cents={c.paidCents} note={short(c.paidAt, tz)} />, width: "whitespace-nowrap", inHeading: true, total: totals.paid },
];
const DID = (tz: string): Group => ({
  head: "What we did",
  cols: [
    { head: "Card charged or balance", cell: (c) => <Lines lines={c.collected} tz={tz} none={nothing(c)} />, width: "w-[16rem] min-w-[14rem]" },
    { head: "Account action", cell: (c) => <Lines lines={c.actions} tz={tz} none="None" />, width: "w-[14rem] min-w-[12rem]" },
  ],
});
const MONEY = (refundedToo: boolean): Group => ({
  head: "Money",
  cols: [
    { head: "Recovered", cell: (c) => recovered(c), width: "min-w-[9rem]", total: totals.recovered },
    { head: "Owed to us", cell: (c) => owed(c), width: "min-w-[9rem]", total: totals.owed },
    ...(refundedToo ? [{ head: "Refunded", cell: (c: RefundCase) => refunded(c), width: "min-w-[10rem]", total: totals.refunded }] : []),
  ],
});

/**
 * A link to the Cases page with one thing changed, keeping the rest: the tab in view (bank disputes or refunds), each
 * table's filter and the search.
 */
export type CasesParams = { q: string; tab: CasesTab; d: string; r: string };
export type CasesTab = "disputes" | "refunds";
export function casesHref(params: CasesParams, change: Partial<CasesParams>, hash = "") {
  const p = new URLSearchParams();
  const next = { ...params, ...change };
  if (next.q) p.set("q", next.q);
  if (next.tab === "refunds") p.set("tab", "refunds");
  if (next.d && next.d !== "all") p.set("d", next.d);
  if (next.r && next.r !== "all") p.set("r", next.r);
  const qs = p.toString();
  return `/admin/cases${qs ? `?${qs}` : ""}${hash ? `#${hash}` : ""}`;
}
type Params = CasesParams;
const pillHref = casesHref;

export type DisputesShow = "all" | "waiting" | "owed";
export type RefundsShow = "all" | "owed";

/**
 * Bank disputes (the user, 2026-12-13: kept apart from refunds we made ourselves, with the list that was above folded
 * in): each one's status and next step beside the buyer, so it can be answered without scrolling, then the sale, what
 * the bank said, the artist's fix, the decision and the money. Those waiting for our team come first.
 */
export function DisputesTable({
  cases,
  toUs = [],
  counts,
  show,
  params,
  tz,
}: {
  cases: RefundCase[];
  /** Payments made to Blurbule itself that a bank disputed: listed under the table, as there's no sale in them. */
  toUs?: ToUsDispute[];
  counts: Record<DisputesShow, number>;
  show: DisputesShow;
  params: Params;
  tz: string;
}) {
  const groups: Group[] = [
    {
      head: "Dispute",
      cols: [
        {
          head: "Status and next step",
          cell: (c, where) => <DisputeNextStep disputeId={c.dispute!.id} timezone={tz} where={where} />,
          width: "w-[21rem] min-w-[19rem]",
          cellId: (c) => `next-${c.paymentId}`,
          phoneWide: true,
        },
        { head: "What it’s about", cell: (c) => <DisputeAbout c={c} tz={tz} />, width: "w-[17rem] min-w-[15rem]" },
      ],
    },
    { head: "Sale", cols: SALE(tz) },
    {
      head: "Fixing it",
      cols: [
        { head: "Contacted", cell: (c) => <Lines lines={c.contacted} tz={tz} none="Not contacted" />, width: "w-[16rem] min-w-[14rem]" },
        { head: "Responded by the deadline", cell: (c) => <Deadline c={c} tz={tz} />, width: "w-[12rem] min-w-[11rem]" },
      ],
    },
    {
      head: "Decision",
      cols: [
        { head: "Whose fault", cell: (c) => <Decisions c={c} tz={tz} />, width: "w-[18rem] min-w-[15rem]" },
        { head: "Charged", cell: (c) => <Charged d={c.dispute!} />, width: "w-[13rem] min-w-[11rem]" },
      ],
    },
    DID(tz),
    MONEY(true),
  ];
  return (
    <section id="disputes" className="mt-5 scroll-mt-24" aria-labelledby="disputes-h">
      <h3 id="disputes-h" className="sr-only">
        Bank disputes
      </h3>
      <p className="max-w-[48rem] text-small text-ink-2">
        A learner’s bank took a payment back, with a $15 fee. Answer each one with evidence in Stripe before its date; answering costs another $15, back if
        Blurbule wins. The artist’s pay waits meanwhile. When it’s about a tutorial, you can give the artist 72 hours to fix it first. Once the bank has decided,
        rule whose fault it was: if it’s the artist’s, their pay is stopped if it hasn’t been sent, then their card is charged, then anything left comes off their
        next payouts. The ones waiting for you come first.
      </p>
      <div className="mt-5">
        <Pills
          label="Show disputes"
          items={[
            { label: "Every dispute", count: counts.all, href: pillHref(params, { d: "all" }, "disputes"), current: show === "all" },
            { label: "Waiting for you", count: counts.waiting, href: pillHref(params, { d: "waiting" }, "disputes"), current: show === "waiting" },
            { label: "Still owed to us", count: counts.owed, href: pillHref(params, { d: "owed" }, "disputes"), current: show === "owed" },
          ]}
        />
      </div>
      {cases.length === 0 && toUs.length === 0 ? (
        <p className="mt-4 border-y border-line py-5 text-small text-ink-2">
          {show === "waiting" ? "No bank dispute is waiting for you." : show === "owed" ? "Nothing is owed to us on a bank dispute." : "No bank disputes yet."}
        </p>
      ) : (
        cases.length > 0 && <CaseGrid label="Table of bank disputes" cases={cases} groups={groups} tz={tz} />
      )}
      {toUs.length > 0 && <PaymentsToUs items={toUs} tz={tz} />}
    </section>
  );
}

/**
 * Bank disputes of payments made to Blurbule itself (lib/admin-refunds.disputesOfPaymentsToUs): an artist's own card
 * payment, or a learner paying what they owed. There's no sale in them, so a card each, with the table's next step.
 */
function PaymentsToUs({ items, tz }: { items: ToUsDispute[]; tz: string }) {
  return (
    <section aria-labelledby="to-us-h" className="mt-10">
      <h4 id="to-us-h" className="display display-4 text-ink">
        Payments made to Blurbule
      </h4>
      <p className="mt-2 max-w-[48rem] text-small text-ink-2">
        An artist’s own card payment (look spots, our team’s check, what they owed) or a learner paying what they owed, taken back by their bank. There’s no
        sale in these: once the bank has decided, rule it theirs, and what it took back and the bank’s fees are owed again, or rule it our mistake.
      </p>
      <ul role="list" className="card mt-4 divide-y divide-line">
        {items.map((o) => (
          <li key={o.disputeId} id={`to-us-${o.paymentId}`} className="grid scroll-mt-28 gap-4 p-4 text-small lg:grid-cols-[minmax(0,32rem)_minmax(20rem,26rem)] lg:gap-10 lg:p-5">
            <div className="min-w-0">
              <p className="font-semibold text-ink">{o.what}</p>
              <p className="mt-1 text-tag text-ink-2">
                Paid by the {o.side}{" "}
                <Link href={`/admin/people/${o.payer.id}`} className="link">
                  {o.payer.name}
                </Link>
                {o.paidAt ? `, ${short(o.paidAt, tz)}` : ""}
              </p>
              <dl className="mt-4 grid grid-cols-[minmax(7rem,9rem)_1fr] gap-x-4 gap-y-2.5">
                <dt className="text-ink-2">Paid</dt>
                <dd className="min-w-0">
                  <Money cents={o.paidCents} />
                </dd>
                <dt className="text-ink-2">The dispute</dt>
                <dd className="min-w-0">
                  <span className="flex flex-col items-start gap-1.5">
                    <Chip {...DISPUTE[o.state]} />
                    <span className="text-tag text-ink-2">
                      {formatUsd(o.amountCents)} disputed, opened {short(o.openedAt, tz)}. Bank: {o.reason}.
                    </span>
                  </span>
                </dd>
                <dt className="text-ink-2">Owed to us</dt>
                <dd className="min-w-0">{o.owedCents ? <Money cents={o.owedCents} tone="bad" /> : <Muted>Nothing</Muted>}</dd>
              </dl>
            </div>
            <div className="rounded-[14px] bg-paper-2/60 p-3.5">
              <p className="mb-2 text-label font-semibold text-ink-2">Status and next step</p>
              <DisputeNextStep disputeId={o.disputeId} timezone={tz} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Refunds made without the bank (the user, 2026-12-13): after a learner's report, by our team, or by the rules (a
 * session the artist missed, say). What went wrong, who was contacted and whether they answered in time, whose fault
 * it was, and the money: what we got back and what's still owed to us.
 */
export function RefundsTable({ cases, counts, show, params, tz }: { cases: RefundCase[]; counts: Record<RefundsShow, number>; show: RefundsShow; params: Params; tz: string }) {
  const groups: Group[] = [
    { head: "Sale", cols: SALE(tz) },
    {
      head: "What happened",
      cols: [
        { head: "Issue cited", cell: (c) => <Issue c={c} />, width: "w-[17rem] min-w-[15rem]" },
        { head: "Contacted", cell: (c) => <Lines lines={c.contacted} tz={tz} none="Not contacted" />, width: "w-[16rem] min-w-[14rem]" },
        { head: "Responded by the deadline", cell: (c) => <Deadline c={c} tz={tz} />, width: "w-[12rem] min-w-[11rem]" },
        { head: "Decision: whose fault", cell: (c) => <Decisions c={c} tz={tz} />, width: "w-[18rem] min-w-[15rem]" },
      ],
    },
    DID(tz),
    MONEY(true),
  ];
  return (
    <section id="refunds" className="mt-5 scroll-mt-24" aria-labelledby="refunds-h">
      <h3 id="refunds-h" className="sr-only">
        Refunds
      </h3>
      <p className="max-w-[48rem] text-small text-ink-2">
        Refunds we made without a bank involved, the latest first: after a learner’s report, by our team, or by the rules (a session the artist missed, say). The
        video in question, what went wrong, who was contacted and whether they answered in time, the decision on whose fault it was, and the money.{" "}
        <span className="hidden lg:inline">The table scrolls sideways, with the buyer kept in view. </span>Open a sale for its full case file.
      </p>
      <div className="mt-5">
        <Pills
          label="Show refunds"
          items={[
            { label: "Every refund", count: counts.all, href: pillHref(params, { r: "all" }, "refunds"), current: show === "all" },
            { label: "Still owed to us", count: counts.owed, href: pillHref(params, { r: "owed" }, "refunds"), current: show === "owed" },
          ]}
        />
      </div>
      {cases.length === 0 ? (
        <p className="mt-4 border-y border-line py-5 text-small text-ink-2">{show === "owed" ? "Nothing is owed to us on a refund." : "No refunds yet."}</p>
      ) : (
        <CaseGrid label="Table of refunds" cases={cases} groups={groups} tz={tz} />
      )}
    </section>
  );
}
