import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all } from "@/lib/db";
import { artistDebt, STRIPE_PUBLISHABLE_KEY } from "@/lib/payments";
import { accountProblem, accountWords, inSentence, payoutAccount } from "@/lib/payout-account";
import { artistCard, cardWords } from "@/lib/artist-card";
import { paymentIssues, type PaymentIssue } from "@/lib/payment-issues";
import { HELD_WORDS, payoutsFor, STOPPED_WORDS, type Payout } from "@/lib/payouts";
import { isCurrentTaxForm, taxProfile, taxReady, taxWords } from "@/lib/tax";
import { countryName } from "@/lib/payout-countries";
import { formatUsd } from "@/lib/money";
import { CANCEL_PERCENT, NO_SHOW_FEE_PERCENT, REPORT_HOURS } from "@/lib/booking-rules";
import { CARD_KEEP_DAYS } from "@/lib/profile-delete";
import { WISE_LIVE } from "@/lib/wise";
import { CardForm, PayoutAccountForm, TaxForm, type AccountDefaults, type TaxDefaults } from "@/components/PayoutForms";
import { HashTab } from "@/components/HashTab";
import { TABLE_ROW, TableCard } from "@/components/admin/Dash";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { Bank, CheckCircle, ChevronDown, Coins, Lock, PayCard, Receipt } from "@/components/icons";

export const metadata = { title: "Payouts" };

/*
 * How an artist is paid, and how they pay what they owe (the user, 2026-12-12): the account Wise sends their earnings to
 * (a US bank account, or a Wise account for artists without one), their tax information (before their first payout and
 * before they offer live sessions: the Seller Tax Information form, 2026-12-15), the card on file for anything they owe (nothing is ever taken from the account they're paid into), what they owe, and
 * every payout. One tab each, each its own page (the user, 2026-12-15: "design the page better so clicking each tab
 * shows that thing per page instead of sliding down the page"), with the first thing still to do open by default.
 */

const TABS = [
  { key: "account", label: "Payout account" },
  { key: "tax", label: "Tax information" },
  { key: "card", label: "Card on file" },
  { key: "history", label: "Payout history" },
] as const;
type Tab = (typeof TABS)[number]["key"];
const isTab = (v: unknown): v is Tab => typeof v === "string" && TABS.some((t) => t.key === v);
/** The page's sections before it had tabs, as links in emails people already have point to them (HashTab). */
const OLD_ANCHORS: Record<string, Tab> = { account: "account", tax: "tax", card: "card", owed: "card", history: "history" };

type Charge = { id: string; amount_cents: number; memo: string; created_at: string };

/** A chip's colours, as on the Earnings page. */
const TONE = {
  wait: "bg-amber-soft text-amber",
  soon: "bg-blush-100 text-rose-800",
  done: "bg-sage-soft text-sage",
  off: "bg-paper-2 text-ink-2",
  bad: "bg-danger-soft text-danger",
} as const;

/**
 * A payout's state: one that failed on our side is tried again (it hasn't been undone: no settled_at). One with a sale a
 * learner's bank disputed waits, and is stopped if the dispute was the artist's (payouts.stopPayoutFor).
 */
function payoutChip(p: Payout): { text: string; sub?: string; tone: string } {
  if (p.error === STOPPED_WORDS) return { text: "Stopped", sub: "A learner’s bank took the money back", tone: TONE.off };
  if (p.error === HELD_WORDS && !p.settled_at) return { text: "On hold", sub: "A learner’s bank disputed a sale in it", tone: TONE.wait };
  if (p.status === "failed" && !p.settled_at) return { text: "Trying again", sub: "It didn’t go through on our side", tone: TONE.wait };
  if (p.status === "failed") return { text: "Didn’t go through", tone: TONE.bad };
  if (p.status === "returned") return { text: "Sent back by your bank", tone: TONE.bad };
  if (p.status === "paid") return { text: "Paid out", tone: TONE.done };
  return { text: "On its way", tone: TONE.soon };
}

/** The payout history's columns once the card is wide enough; on a phone each row stacks, what arrived on its first line. */
const PAYOUT_GRID = "@3xl:grid @3xl:grid-cols-[7.5rem_minmax(0,1.3fr)_minmax(0,1fr)_5.5rem_6.5rem] @3xl:items-start @3xl:gap-x-5";

async function Payouts({ searchParams }: { searchParams: PageProps<"/studio/payouts">["searchParams"] }) {
  const user = await requireArtist("/studio/payouts");
  const sp = await searchParams;
  const asked = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const cardResult = Array.isArray(sp.card) ? sp.card[0] : sp.card;
  const account = await payoutAccount(user.id);
  const tax = await taxProfile(user.id);
  const card = await artistCard(user.id);
  const issues = await paymentIssues(user.id);
  const owed = await artistDebt(user.id);
  // Fees charged, and pay taken back for a sale refunded after it was sent (as payments.artistDebtItems counts them).
  const charges = await all<Charge>(
    `SELECT l.id, -l.amount_cents AS amount_cents, l.memo, l.created_at FROM ledger l LEFT JOIN payments p ON p.id = l.payment_id
      WHERE l.expert_id = ? AND l.amount_cents < 0
        AND (l.type = 'charge' OR (l.type = 'reversal' AND p.transfer_ref IS NOT NULL AND p.transfer_ref != 'none'))
      ORDER BY l.created_at DESC LIMIT 20`,
    user.id,
  );
  const payouts = await payoutsFor(user.id, 30);
  const day = (iso: string) => formatWhen(iso, user.timezone, { weekday: undefined, hour: undefined, minute: undefined, timeZoneName: undefined, year: "numeric" });
  const issue = (about: PaymentIssue["about"]) => issues.find((i) => i.about === about);

  // Each setting is done once nothing on it holds payouts or selling up. Tax: given on the current form (tax.taxWait).
  const done: Record<Exclude<Tab, "history">, boolean> = {
    account: !!account && !accountProblem(account),
    tax: await taxReady(user.id),
    card: !!card && !issue("card")?.urgent,
  };
  const setUp = Object.values(done).filter(Boolean).length;
  const firstToDo = (["account", "tax", "card"] as const).find((k) => !done[k]);
  // The tab asked for; else the card's, coming back from saving one; else the first thing still to do; else the payouts.
  const tab: Tab = isTab(asked) ? asked : cardResult ? "card" : (firstToDo ?? "history");

  const accountDefaults: AccountDefaults | null = account
    ? {
        method: account.method,
        holder: account.holder_name,
        type: account.account_type,
        country: account.country,
        state: account.state ?? "",
        city: account.city,
        street: account.street,
        postCode: account.post_code,
      }
    : null;
  // What they gave before, to change it (the tax number and date of birth are typed again). An old W-9 or W-8BEN
  // starts the new form with its address.
  const taxDefaults: TaxDefaults | null = tax
    ? {
        firstName: tax.first_name ?? "",
        lastName: tax.last_name ?? "",
        country: tax.country,
        street: tax.street,
        city: tax.city,
        region: tax.region ?? "",
        postCode: tax.post_code,
        gst: tax.gst_number ? "registered" : "none",
        gstNumber: tax.gst_number ?? "",
      }
    : null;
  // The form starts with the names on their account.
  const givenFirst = user.first_name;
  const givenLast = user.last_name;

  return (
    <div className="container-page max-w-[900px] pt-8 md:pt-14">
      <HashTab path="/studio/payouts" current={tab} tabs={OLD_ANCHORS} />
      <header>
        <h1 className="display display-2 text-ink">Payouts</h1>
        <p className="lede mt-4 max-w-[40rem]">Where we send what you earn, your tax information, and your card on file.</p>
        {!WISE_LIVE && <p className="mt-3 text-small text-ink-2">Test mode: no real money moves.</p>}
      </header>

      {/* One tab per setting, each its own page: a tick once it's done, the number of payouts on the last. */}
      <nav aria-label="Payout settings" className="mt-8">
        <p className="mb-3 text-small text-ink-2">
          {setUp === 3 ? "All set up: you’re ready to be paid." : `${setUp} of 3 set up. Finish the rest to be paid.`}
        </p>
        <ul role="list" className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {TABS.map((t) => {
            const state = t.key === "history" ? null : done[t.key];
            const owes = t.key === "card" && owed > 0;
            return (
              <li key={t.key}>
                <Link
                  href={`/studio/payouts?tab=${t.key}`}
                  scroll={false}
                  aria-current={t.key === tab ? "page" : undefined}
                  className="flex h-full min-h-14 items-center gap-3 rounded-[16px] border border-line bg-white px-4 py-3 transition-colors hover:border-rose-700 aria-[current=page]:border-rose-700 aria-[current=page]:bg-blush-100 aria-[current=page]:shadow-[inset_0_0_0_1px_var(--rose-700)]"
                >
                  {state === null ? (
                    <Coins className="size-6 shrink-0 text-ink-3" />
                  ) : state ? (
                    <CheckCircle className="size-6 shrink-0 text-sage" />
                  ) : (
                    <span aria-hidden className="size-6 shrink-0 rounded-full border-2 border-line-strong" />
                  )}
                  <span className="min-w-0 text-small font-semibold text-ink">{t.label}</span>
                  {t.key === "history" && (
                    <span className="ml-auto rounded-full bg-paper-2 px-2 text-tag tabular-nums text-ink-2">
                      {payouts.length}
                      <span className="sr-only"> payouts</span>
                    </span>
                  )}
                  {owes && <span aria-hidden className="ml-auto size-2.5 shrink-0 rounded-full bg-rose-700" />}
                  {(state !== null || owes) && (
                    <span className="sr-only">
                      {state === true ? "(done)" : state === false ? "(to do)" : ""}
                      {owes ? " (you owe something)" : ""}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {owed > 0 && tab !== "card" && (
        <div className="notice notice-warn mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p>
            <span className="font-semibold">You owe Blurbule {formatUsd(owed)}.</span> It’s charged to your card on file, or comes off your future
            earnings.
          </p>
          <Link href="/studio/payouts?tab=card#owed" className="link -my-2.5 py-2.5 whitespace-nowrap">
            See what you owe
          </Link>
        </div>
      )}

      {tab === "account" && (
        <Panel id="account" title="Where we pay you" icon={<Bank className="size-6 text-rose-700" />}>
          <p className="max-w-[40rem] text-ink-2">
            Wise sends each sale to you {REPORT_HOURS} hours after it, unless the learner reports a problem. For a live session,
            that’s {REPORT_HOURS} hours after it ends, once you’ve filled in its after-session checklist. Wise’s fee comes off
            each payout, so a sale too small to cover it on its own goes with your next one.
          </p>
          {account ? (
            <>
              <Saved title={accountWords(account)} detail={`${account.holder_name}, ${countryName(account.country)}`} />
              <Problem issue={issue("account")} />
              <details className="group mt-6 border-t border-line pt-5" open={!!accountProblem(account)}>
                <summary className={FOLD}>
                  Change account
                  <ChevronDown className={FOLD_ARROW} />
                </summary>
                <div className="mt-4">
                  <PayoutAccountForm key={account.updated_at} current={accountDefaults} />
                </div>
              </details>
            </>
          ) : (
            <div className="mt-6">
              <Problem issue={issue("account")} className="mb-6" />
              <PayoutAccountForm current={null} />
            </div>
          )}
        </Panel>
      )}

      {tab === "tax" && (
        <Panel id="tax" title="Your tax information" icon={<Receipt className="size-6 text-rose-700" />}>
          <p className="max-w-[40rem] text-ink-2">
            Blurbule is run by MAPL TECH Inc., a Canadian company. Canada asks platforms like ours for this information
            from the people selling on them, and we report what artists earn from live sessions to the Canada Revenue
            Agency each year. Fill it in before your first payout and before you offer live sessions. You report and pay
            your own taxes on what you earn. We seal your tax number and date of birth, and only ever show the last four
            characters of the number.
          </p>
          {tax && isCurrentTaxForm(tax) ? (
            <>
              <Saved title={taxWords(tax, user.timezone)} detail={tax.legal_name} />
              <Problem issue={issue("tax")} />
              <details className="group mt-6 border-t border-line pt-5">
                <summary className={FOLD}>
                  Update your tax information
                  <ChevronDown className={FOLD_ARROW} />
                </summary>
                <p className="mt-2 max-w-[40rem] text-small text-ink-2">If anything changes, update it within 30 days. Your tax number and date of birth are typed again each time.</p>
                <div className="mt-4">
                  <TaxForm key={tax.updated_at} current={taxDefaults} firstName={givenFirst} lastName={givenLast} />
                </div>
              </details>
            </>
          ) : (
            <div className="mt-6">
              <Problem issue={issue("tax")} className="mb-6" />
              <TaxForm current={taxDefaults} firstName={givenFirst} lastName={givenLast} />
            </div>
          )}
        </Panel>
      )}

      {tab === "card" && (
        <Panel id="card" title="Your card on file" icon={<PayCard className="size-6 text-rose-700" />}>
          {cardResult === "saved" && (
            <p className="notice notice-success mb-5" role="status">
              Card saved. It’s only charged if you owe Blurbule something.
            </p>
          )}
          {cardResult === "failed" && (
            <p className="notice notice-error mb-5" role="alert">
              Your card wasn’t saved. Please try again.
            </p>
          )}
          <p className="max-w-[40rem] text-ink-2">
            {/* Fees by percentage only, with no amounts (the user, 2026-12-15: "keep this simple, it shouldnt have exact
                numbers"): what's really charged is listed under What you owe. */}
            You need one to publish looks and offer live sessions. It’s only charged if you owe Blurbule something: a fee for
            cancelling a live session ({CANCEL_PERCENT}% of the session price) or not joining one ({NO_SHOW_FEE_PERCENT}%), the
            card fee of a refund that was your fault, what you were paid for a sale refunded after your payout when the refund
            was your fault, or a bank dispute that was your fault, plus processing fees. Anything it doesn’t cover comes off your
            future earnings. If you delete your artist profile, we keep it with Stripe for {CARD_KEEP_DAYS} days, in case a
            learner’s bank disputes a payment late, then remove it.
          </p>
          {card ? (
            <>
              <Saved title={cardWords(card)} detail="Charged only for what you owe" />
              <Problem issue={issue("card")} />
              <details className="group mt-6 border-t border-line pt-5" open={!!issue("card")?.urgent}>
                <summary className={FOLD}>
                  Replace card
                  <ChevronDown className={FOLD_ARROW} />
                </summary>
                <div className="mt-4">
                  <CardForm stripeKey={STRIPE_PUBLISHABLE_KEY} replacing />
                </div>
              </details>
            </>
          ) : (
            <div className="mt-6">
              <Problem issue={issue("card")} className="mb-6" />
              <CardForm stripeKey={STRIPE_PUBLISHABLE_KEY} replacing={false} />
            </div>
          )}

          <section id="owed" className="mt-10 scroll-mt-24 border-t border-line pt-8" aria-labelledby="owed-h">
            <h3 id="owed-h" className="text-title font-semibold text-ink">
              What you owe
            </h3>
            {owed > 0 ? (
              <p className="mt-2 max-w-[40rem] text-ink-2">
                You owe <span className="font-semibold text-ink tabular-nums">{formatUsd(owed)}</span>. It’s charged to your card on
                file; anything the card doesn’t cover comes off your future earnings.
              </p>
            ) : (
              <p className="mt-2 flex items-center gap-2 font-semibold text-sage">
                <CheckCircle className="size-5" /> You don’t owe anything.
              </p>
            )}
            {charges.length > 0 && (
              <div className="mt-5">
                <TableCard
                  grid="@xl:grid @xl:grid-cols-[7.5rem_minmax(0,1fr)_6.5rem] @xl:items-start @xl:gap-x-5"
                  label="Fees and pay taken back"
                  columns={[{ name: "Date" }, { name: "What for" }, { name: "Amount", end: true }]}
                  footer={charges.length >= 20 ? "The 20 newest. The History table on your Earnings page has every one." : "Newest first."}
                >
                  {charges.map((c) => (
                    <li key={c.id} className={`${TABLE_ROW} @xl:grid @xl:grid-cols-[7.5rem_minmax(0,1fr)_6.5rem] @xl:items-start @xl:gap-x-5`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-ink-2">
                          <span className="sr-only">Date: </span>
                          {day(c.created_at)}
                        </span>
                        <span className="tabular-nums text-ink @xl:hidden">
                          <span className="sr-only">Amount: </span>
                          {formatUsd(c.amount_cents)}
                        </span>
                      </div>
                      <div className="min-w-0 text-ink [overflow-wrap:anywhere]">
                        <span className="sr-only">What for: </span>
                        {c.memo}
                      </div>
                      <div className="hidden text-right tabular-nums text-ink @xl:block">
                        <span className="sr-only">Amount: </span>
                        {formatUsd(c.amount_cents)}
                      </div>
                    </li>
                  ))}
                </TableCard>
              </div>
            )}
          </section>
        </Panel>
      )}

      {tab === "history" && (
        <Panel id="history" title="Your payouts" icon={<Coins className="size-6 text-rose-700" />}>
          <p className="max-w-[40rem] text-ink-2">
            {/* Not "Money Wise has sent you": it read as a product called Money Wise (the user, 2026-12-15). */}
            Every payout Wise has sent you, newest first. Your{" "}
            <Link href="/studio/earnings" className="link">
              Earnings
            </Link>{" "}
            page shows where each sale stands before it’s sent.
          </p>
          <div className="mt-6">
            {payouts.length === 0 ? (
              <div className="card p-5 text-ink-2 sm:p-6">
                None yet. Each sale is sent {REPORT_HOURS} hours after it (for a live session, after it ends and you’ve sent its
                checklist), unless the learner reports a problem.
              </div>
            ) : (
              <TableCard
                grid={PAYOUT_GRID}
                label="Your payouts"
                columns={[{ name: "Date" }, { name: "Sent to" }, { name: "Status" }, { name: "Wise’s fee", end: true }, { name: "You receive", end: true }]}
                footer={payouts.length >= 30 ? "Your 30 newest payouts." : "Wise’s fee comes off each payout before it reaches you."}
              >
                {payouts.map((p) => {
                  const chip = payoutChip(p);
                  const fee = p.fee_cents !== null ? formatUsd(p.fee_cents) : "–";
                  const received = p.received_cents !== null && p.status !== "returned" && !(p.status === "failed" && p.settled_at) ? formatUsd(p.received_cents) : "–";
                  const to = inSentence(p.destination);
                  return (
                    <li key={p.id} className={`${TABLE_ROW} ${PAYOUT_GRID}`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-ink-2">
                          <span className="sr-only">Date: </span>
                          {day(p.created_at)}
                        </span>
                        <span className="font-semibold tabular-nums text-ink @3xl:hidden">
                          <span className="sr-only">You receive: </span>
                          {received}
                        </span>
                      </div>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-ink [overflow-wrap:anywhere]">
                          <span className="sr-only">Sent to: </span>
                          {formatUsd(p.amount_cents)} to your {to}
                        </span>
                        <span className="text-tag text-ink-2 @3xl:hidden">Wise’s fee: {fee}</span>
                      </div>
                      <div className="flex flex-col items-start gap-1">
                        <span className="sr-only">Status: </span>
                        <span className={`max-w-full rounded-full px-2.5 py-0.5 text-tag font-semibold ${chip.tone}`}>{chip.text}</span>
                        {chip.sub && <span className="text-tag text-ink-2">{chip.sub}</span>}
                      </div>
                      <div className="hidden text-right tabular-nums text-ink-2 @3xl:block">
                        <span className="sr-only">Wise’s fee: </span>
                        {fee}
                      </div>
                      <div className="hidden text-right font-semibold tabular-nums text-ink @3xl:block">
                        <span className="sr-only">You receive: </span>
                        {received}
                      </div>
                    </li>
                  );
                })}
              </TableCard>
            )}
          </div>
        </Panel>
      )}

      <section className="mt-12 border-t border-line pt-8" aria-label="Good to know">
        <p className="flex max-w-[40rem] gap-3 text-small text-ink-2">
          <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <span>
            {/* Not where the account form is open: its account-number hint says it at the field (Sentinel, 2026-12-15). */}
            {tab === "account" && !account ? "" : "Your full account number goes to Wise and isn’t kept by Blurbule: we keep its last four digits. "}
            Card details go straight to Stripe. Your tax number is sealed, and only its last four digits are shown.
          </span>
        </p>
        <p className="mt-4 text-small text-ink-2">
          A question about a payout?{" "}
          <Link href="/contact?topic=payout&from=/studio/payouts" className="link font-semibold">
            Ask us
          </Link>
        </p>
      </section>
    </div>
  );
}

/** A fold's summary on this page (Change account, Update your tax information, Replace card), its arrow turning as it opens. */
const FOLD = "inline-flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold text-ink [&::-webkit-details-marker]:hidden";
const FOLD_ARROW = "size-4 text-rose-700 transition-transform group-open:rotate-180 motion-reduce:transition-none";

/** The tab's content under its own heading, the old anchor (#account, #tax…) on it. */
function Panel({ id, title, icon, children }: { id: string; title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-8 scroll-mt-24 md:mt-10" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="display display-4 mb-3 flex items-center gap-3 text-ink">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

/** What's saved, in a line, with the tick that says so. */
function Saved({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="mt-6 flex items-start gap-3 rounded-[16px] border border-line bg-white p-4">
      <CheckCircle className="mt-0.5 size-6 text-sage" />
      <div className="min-w-0">
        <p className="font-semibold text-ink [overflow-wrap:anywhere]">{title}</p>
        <p className="text-small text-ink-2 [overflow-wrap:anywhere]">{detail}</p>
      </div>
    </div>
  );
}

/** What needs fixing here (lib/payment-issues.ts), as the notes at the top of other Artist portal pages say it. */
function Problem({ issue, className = "mt-4" }: { issue?: PaymentIssue; className?: string }) {
  if (!issue) return null;
  return (
    <div className={`notice ${issue.urgent ? "notice-warn" : "notice-info"} ${className}`}>
      <p className="font-semibold">{issue.title}</p>
      <p className="mt-1">{issue.body}</p>
    </div>
  );
}

export default function PayoutsPage(props: PageProps<"/studio/payouts">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Payouts searchParams={props.searchParams} />
    </Suspense>
  );
}
