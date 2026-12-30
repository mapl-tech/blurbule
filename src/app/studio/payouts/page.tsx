import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { openedByApp } from "@/lib/auth";
import { appCardWords } from "@/lib/card-words";
import { all } from "@/lib/db";
import { artistDebt, STRIPE_PUBLISHABLE_KEY } from "@/lib/payments";
import { accountProblem, accountWords, bankWords, payoutAccount } from "@/lib/payout-account";
import { artistCard, cardWords } from "@/lib/artist-card";
import { coversSpotsAndChecks } from "@/lib/legal";
import { paymentIssues, type PaymentIssue } from "@/lib/payment-issues";
import { isCurrentTaxForm, taxProfile, taxReady, taxWords } from "@/lib/tax";
import { countryName } from "@/lib/payout-countries";
import { formatUsd } from "@/lib/money";
import { REPORT_HOURS } from "@/lib/booking-rules";
import { WISE_LIVE } from "@/lib/wise";
import { CardForm, PayoutAccountForm, TaxForm, type AccountDefaults, type TaxDefaults } from "@/components/PayoutForms";
import { HashTab } from "@/components/HashTab";
import { TABLE_ROW, TableCard } from "@/components/admin/Dash";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { Bank, CheckCircle, ChevronDown, Lock, PayCard, Receipt } from "@/components/icons";

export const metadata = { title: "Payouts" };

/*
 * How an artist is paid, and how they pay what they owe (the user, 2026-12-12): the account Wise sends their earnings to
 * (a bank account in their own currency, or a Wise account; 2026-12-17), their tax information (the Seller Tax Information
 * form, 2026-12-15: learners can't find their looks and nothing is paid out until it's in), and the card on file for their
 * look spots and anything they owe (nothing is ever taken from the account they're paid into), with what they owe. One
 * tab each, each its own page (the user, 2026-12-15: "design the page better so clicking each tab shows that thing per
 * page instead of sliding down the page"), with the first thing still to do open by default. Their payouts are in the
 * History table on the Earnings page (the user, 2026-12-15: "payout tab is redundant to the earnings page so remove?"),
 * where /studio/payouts?tab=history now goes (next.config.ts), and #history with it.
 */

const TABS = [
  { key: "account", label: "Payout account" },
  { key: "tax", label: "Tax information" },
  { key: "card", label: "Card on file" },
] as const;
type Tab = (typeof TABS)[number]["key"];
const isTab = (v: unknown): v is Tab => typeof v === "string" && TABS.some((t) => t.key === v);
/**
 * The page's sections before it had tabs, as links in emails people already have point to them (HashTab). Their payouts
 * moved to the Earnings page's History table.
 */
const OLD_ANCHORS: Record<string, string> = { account: "account", tax: "tax", card: "card", owed: "card", history: "/studio/earnings#history" };

type Charge = { id: string; amount_cents: number; memo: string; created_at: string };

async function Payouts({ searchParams }: { searchParams: PageProps<"/studio/payouts">["searchParams"] }) {
  const user = await requireArtist("/studio/payouts");
  const sp = await searchParams;
  const asked = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const cardResult = Array.isArray(sp.card) ? sp.card[0] : sp.card;
  const account = await payoutAccount(user.id);
  const tax = await taxProfile(user.id);
  const card = await artistCard(user.id);
  // Opened inside the iPhone app (auth.openedByApp), which sends them here to save the card (the US and Canadian App
  // Stores; the user, 2026-12-28): look spots and team checks are bought in the app through Apple, so the card's words
  // say only what it pays here, what's owed (lib/card-words.ts).
  const inApp = await openedByApp();
  const issues = (await paymentIssues(user.id)).map((i) => (inApp ? { ...i, body: appCardWords(i.body) } : i));
  const owed = await artistDebt(user.id);
  // Fees charged, and pay taken back for a sale refunded after it was sent (as payments.artistDebtItems counts them).
  const charges = await all<Charge>(
    `SELECT l.id, -l.amount_cents AS amount_cents, l.memo, l.created_at FROM ledger l LEFT JOIN payments p ON p.id = l.payment_id
      WHERE l.expert_id = ? AND l.amount_cents < 0
        AND (l.type = 'charge' OR (l.type = 'reversal' AND p.transfer_ref IS NOT NULL AND p.transfer_ref != 'none'))
      ORDER BY l.created_at DESC LIMIT 20`,
    user.id,
  );
  const day = (iso: string) => formatWhen(iso, user.timezone, { weekday: undefined, hour: undefined, minute: undefined, timeZoneName: undefined, year: "numeric" });
  const issue = (about: PaymentIssue["about"]) => issues.find((i) => i.about === about);

  // Each setting is done once nothing on it holds payouts or selling up. Tax: given on the current form (tax.taxWait).
  const done: Record<Tab, boolean> = {
    account: !!account && !accountProblem(account),
    tax: await taxReady(user.id),
    card: !!card && !issue("card")?.urgent,
  };
  const setUp = Object.values(done).filter(Boolean).length;
  const firstToDo = (["account", "tax", "card"] as const).find((k) => !done[k]);
  // The tab asked for; else the card's, coming back from saving one; else the first thing still to do; else the account.
  const tab: Tab = isTab(asked) ? asked : cardResult ? "card" : (firstToDo ?? "account");
  // What they owe and what's holding things up on this tab, in one amber note at the top, not two down the page (the user,
  // 2026-12-19: on phones they stacked, the Wise text between them). The tab's own note then stays out of its panel; a
  // heads-up that isn't urgent keeps its own softer note there.
  const owedNote = owed > 0 && tab !== "card";
  const topIssue = owedNote && issue(tab)?.urgent ? issue(tab) : undefined;
  const panelIssue = (about: PaymentIssue["about"]) => (topIssue?.about === about ? undefined : issue(about));

  const accountDefaults: AccountDefaults | null = account
    ? {
        method: account.method,
        currency: account.method === "local" ? account.currency : "",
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
  // When the share is due (payments.ts: a tutorial's 72 hours after it's bought; bookings.ts: a live session's 72 hours
  // after it ends, while its after-session checklist is in), or sooner: the learner's checklist sent with everything ticked
  // makes it due at once (lib/learner-checks.ts, the user, 2026-12-17).
  const howPaid = (
    <>
      Wise sends you each tutorial sale once the learner sends its checklist with everything ticked, or {REPORT_HOURS} hours
      after it’s bought if they don’t send one. For a live session, it’s sent once you’ve sent your after-session checklist
      and the learner has sent theirs, or {REPORT_HOURS} hours after the session ends if they don’t. If the learner reports a
      problem, it waits for our team. Wise’s fee comes off each payout, so a sale too small to cover it on its own goes with your next one.
      Every payout is in the History table on your{" "}
      <Link href="/studio/earnings#history" className="link">
        Earnings
      </Link>{" "}
      page.
    </>
  );
  // The form starts with the names on their account.
  const givenFirst = user.first_name;
  const givenLast = user.last_name;

  return (
    <div className="container-page max-w-[900px] pt-8 md:pt-14">
      <HashTab path="/studio/payouts" current={tab} tabs={OLD_ANCHORS} />
      <header>
        <h1 className="display display-2 text-ink">Payouts</h1>
        <p className="lede mt-4 max-w-[40rem]">Choose where we pay you, add your tax information, and keep a card on file.</p>
        {!WISE_LIVE && <p className="mt-3 text-small text-ink-2">Test mode: no real money moves.</p>}
      </header>

      {/* One tab per setting, each its own page, with a tick once it's done. */}
      <nav aria-label="Payout settings" className="mt-8">
        <p className="mb-3 text-small text-ink-2">
          {setUp === 3 ? "All set up: you’re ready to be paid." : `${setUp} of 3 set up. Finish the rest to sell and be paid.`}
        </p>
        <ul role="list" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {TABS.map((t) => {
            const state = done[t.key];
            const owes = t.key === "card" && owed > 0;
            return (
              <li key={t.key}>
                <Link
                  href={`/studio/payouts?tab=${t.key}`}
                  scroll={false}
                  aria-current={t.key === tab ? "page" : undefined}
                  className="flex h-full min-h-14 items-center gap-3 rounded-[16px] border border-line bg-white px-4 py-3 transition-colors hover:border-rose-700 aria-[current=page]:border-rose-700 aria-[current=page]:bg-blush-100 aria-[current=page]:shadow-[inset_0_0_0_1px_var(--rose-700)]"
                >
                  {state ? (
                    <CheckCircle className="size-6 shrink-0 text-sage" />
                  ) : (
                    <span aria-hidden className="size-6 shrink-0 rounded-full border-2 border-line-strong" />
                  )}
                  <span className="min-w-0 text-small font-semibold text-ink">{t.label}</span>
                  {owes && <span aria-hidden className="ml-auto size-2.5 shrink-0 rounded-full bg-rose-700" />}
                  <span className="sr-only">
                    {state ? "(done)" : "(to do)"}
                    {owes ? " (you owe something)" : ""}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {owedNote && (
        <div className="notice notice-warn mt-6">
          {topIssue && (
            <div className="mb-3 border-b border-amber/25 pb-3">
              <p className="font-semibold">{topIssue.title}</p>
              <p className="mt-1">{topIssue.body}</p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <p>
              <span className="font-semibold">You owe Blurbule {formatUsd(owed)}.</span> It’s charged to your card on file, or comes off your
              future earnings.
            </p>
            <Link href="/studio/payouts?tab=card#owed" className="link -my-3 py-3 whitespace-nowrap">
              See what you owe
            </Link>
          </div>
        </div>
      )}

      {tab === "account" && (
        <Panel id="account" title="Where we pay you" icon={<Bank className="size-6 text-rose-700" />}>
          {/* On phones it's folded under How payouts work, so the form comes first (the user, 2026-12-19). */}
          <p className="max-w-[40rem] text-ink-2 max-md:hidden">{howPaid}</p>
          <details className="group md:hidden">
            <summary className={FOLD}>
              How payouts work
              <ChevronDown className={FOLD_ARROW} />
            </summary>
            <p className="mt-2 text-ink-2">{howPaid}</p>
          </details>
          {account ? (
            <>
              <Saved
                title={accountWords(account)}
                detail={`${account.holder_name}, ${countryName(account.country)}${bankWords(account) ? ` · ${bankWords(account)}` : ""}`}
              />
              <Problem issue={panelIssue("account")} />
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
              <Problem issue={panelIssue("account")} className="mb-6" />
              <PayoutAccountForm current={null} suggestedCountry={tax?.country} />
            </div>
          )}
        </Panel>
      )}

      {tab === "tax" && (
        <Panel id="tax" title="Your tax information" icon={<Receipt className="size-6 text-rose-700" />}>
          <p className="max-w-[40rem] text-ink-2">
            You report and pay your own taxes on what you earn. Until your tax information is in, learners can’t find your
            looks and we can’t pay you out. Your tax number and date of birth are sealed, and only the last 4 characters of
            the tax number are shown.
          </p>
          {tax && isCurrentTaxForm(tax) ? (
            <>
              <Saved title={taxWords(tax, user.timezone)} detail={tax.legal_name} />
              <Problem issue={panelIssue("tax")} />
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
              <Problem issue={panelIssue("tax")} className="mb-6" />
              <TaxForm current={taxDefaults} firstName={givenFirst} lastName={givenLast} />
            </div>
          )}
        </Panel>
      )}

      {tab === "card" && (
        <Panel id="card" title="Your card on file" icon={<PayCard className="size-6 text-rose-700" />}>
          {cardResult === "saved" && (
            <p className="notice notice-success mb-5" role="status">
              Card saved.
            </p>
          )}
          {cardResult === "failed" && (
            <p className="notice notice-error mb-5" role="alert">
              Your card wasn’t saved. Please try again.
            </p>
          )}
          {/* What it's for, and charged for, is the agreement ticked beside the card form (lib/legal.ts DEBIT_CONSENT_TEXT;
              the user, 2026-12-17: the blurb that was here said it again). What's really charged is under What you owe. */}
          {card ? (
            <>
              {/* A card saved in the app under its shorter agreement is for what's owed until they agree to the website's
                  (the user approved the card agreement proposal, 2026-12-29). */}
              <Saved title={cardWords(card)} detail={inApp || !coversSpotsAndChecks(card.debit_consent_version) ? "For anything you owe Blurbule" : "For your look spots, team checks and anything you owe Blurbule"} />
              <Problem issue={issue("card")} />
              <details className="group mt-6 border-t border-line pt-5" open={!!issue("card")?.urgent}>
                <summary className={FOLD}>
                  Replace card
                  <ChevronDown className={FOLD_ARROW} />
                </summary>
                <div className="mt-4">
                  <CardForm stripeKey={STRIPE_PUBLISHABLE_KEY} replacing inApp={inApp} />
                </div>
              </details>
            </>
          ) : (
            <div className="mt-6">
              <Problem issue={issue("card")} className="mb-6" />
              <CardForm stripeKey={STRIPE_PUBLISHABLE_KEY} replacing={false} inApp={inApp} />
            </div>
          )}

          <section id="owed" className="mt-10 scroll-mt-24 border-t border-line pt-8" aria-labelledby="owed-h">
            <h3 id="owed-h" className="text-title font-semibold text-ink">
              What you owe
            </h3>
            {/* In a white box, as the card on file above it is (the user, 2026-12-20: "put this in a white box", of "You don’t
                owe anything."); what's owed gets the same box, so the section looks the same either way. */}
            {owed > 0 ? (
              <div className="mt-3 rounded-[16px] border border-line bg-white p-4">
                <p className="max-w-[40rem] text-ink-2">
                  You owe <span className="font-semibold text-ink tabular-nums">{formatUsd(owed)}</span>. It’s charged to your card on
                  file; anything the card doesn’t cover comes off your future earnings.
                </p>
              </div>
            ) : (
              <p className="mt-3 flex items-center gap-3 rounded-[16px] border border-line bg-white p-4 font-semibold text-sage">
                <CheckCircle className="size-6" /> You don’t owe anything.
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

      <section className="mt-12 border-t border-line pt-8" aria-label="Good to know">
        <p className="flex max-w-[40rem] gap-3 text-small text-ink-2">
          <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <span>
            {/* Not where the account form is open: its account-number hint says it at the field (Sentinel, 2026-12-15). */}
            {tab === "account" && !account ? "" : "Your full account number goes to Wise and isn’t kept by Blurbule: we keep its last four digits. "}
            Card details go straight to Stripe.
            {/* The tax tab says it in its own note. */}
            {tab === "tax" ? "" : " Your tax number and date of birth are sealed, and only the last 4 characters of the tax number are shown."}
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

/** A fold's summary on this page (How payouts work, Change account, Update your tax information, Replace card), its arrow turning as it opens. */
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
