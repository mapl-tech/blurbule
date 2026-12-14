import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all } from "@/lib/db";
import { artistDebt, STRIPE_PUBLISHABLE_KEY } from "@/lib/payments";
import { accountProblem, accountWords, payoutAccount } from "@/lib/payout-account";
import { artistCard, cardWords } from "@/lib/artist-card";
import { paymentIssues, type PaymentIssue } from "@/lib/payment-issues";
import { HELD_WORDS, payoutsFor, STOPPED_WORDS, type Payout } from "@/lib/payouts";
import { taxProfile, taxWords } from "@/lib/tax";
import { countryName } from "@/lib/payout-countries";
import { formatUsd } from "@/lib/money";
import { CANCEL_PERCENT, NO_SHOW_FEE_PERCENT, REPORT_HOURS } from "@/lib/booking-rules";
import { WISE_LIVE } from "@/lib/wise";
import { CardForm, PayoutAccountForm, TaxForm, type AccountDefaults, type TaxDefaults } from "@/components/PayoutForms";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { Bank, CheckCircle, Lock, PayCard, Receipt } from "@/components/icons";

export const metadata = { title: "Payouts" };

// How an artist is paid, and how they pay what they owe (the user, 2026-12-12): the account Wise sends their earnings to
// (a US bank account, or a Wise account for artists without one), the tax form they sign before their first payout, the
// card for anything they owe (nothing is ever taken from the account they're paid into), what they owe, and every payout.

type Charge = { id: string; amount_cents: number; memo: string; created_at: string };

const STATUS_WORDS: Record<Payout["status"], string> = {
  sending: "On its way",
  sent: "On its way",
  paid: "Paid out",
  failed: "Didn’t go through",
  returned: "Sent back by your bank",
};

/**
 * A payout's state in words: one that failed on our side is tried again (it hasn't been undone: no settled_at). One with
 * a sale a learner's bank disputed waits, and is stopped if the dispute was the artist's (payouts.stopPayoutFor).
 */
const payoutStatus = (p: Payout) =>
  p.error === STOPPED_WORDS
    ? "Stopped: a learner’s bank took the money back"
    : p.error === HELD_WORDS && !p.settled_at
      ? "Waiting: a learner’s bank disputed a sale in it"
      : p.status === "failed" && !p.settled_at
        ? "Trying again"
        : STATUS_WORDS[p.status];

async function Payouts({ searchParams }: { searchParams: PageProps<"/studio/payouts">["searchParams"] }) {
  const user = await requireArtist("/studio/payouts");
  const sp = await searchParams;
  const account = await payoutAccount(user.id);
  const tax = await taxProfile(user.id);
  const card = await artistCard(user.id);
  const issues = await paymentIssues(user.id);
  const owed = await artistDebt(user.id);
  const charges = await all<Charge>(
    "SELECT id, -amount_cents AS amount_cents, memo, created_at FROM ledger WHERE expert_id = ? AND type = 'charge' ORDER BY created_at DESC LIMIT 20",
    user.id,
  );
  const payouts = await payoutsFor(user.id, 30);
  const day = (iso: string) => formatWhen(iso, user.timezone, { weekday: undefined, hour: undefined, minute: undefined, timeZoneName: undefined, year: "numeric" });
  const issue = (about: PaymentIssue["about"]) => issues.find((i) => i.about === about);
  const steps: { done: boolean; label: string; href: string }[] = [
    { done: !!account && !accountProblem(account), label: "The account we pay you into", href: "#account" },
    { done: !!tax && !tax.backup_withholding, label: "Your tax form", href: "#tax" },
    { done: !!card && !issue("card")?.urgent, label: "A card for any fees", href: "#card" },
  ];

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
  const taxDefaults: TaxDefaults | null = tax
    ? {
        usPerson: tax.form === "w9" ? "yes" : "no",
        legalName: tax.legal_name,
        businessName: tax.business_name ?? "",
        classification: tax.classification ?? "individual",
        llcCode: tax.llc_code ?? "",
        otherText: tax.other_text ?? "",
        citizenship: tax.citizenship ?? "",
        country: tax.country,
        street: tax.street,
        city: tax.city,
        region: tax.region ?? "",
        postCode: tax.post_code,
        mailing: tax.mailing ?? "",
        tinType: tax.tin_type ?? "ssn",
      }
    : null;
  const today = new Intl.DateTimeFormat("en-US", { timeZone: user.timezone, month: "2-digit", day: "2-digit", year: "numeric" }).format(new Date()).replaceAll("/", "-");

  return (
    <div className="container-page max-w-[900px] pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Payouts</h1>
        <p className="lede mt-4 max-w-[40rem]">Where we send what you earn, your tax form, and the card for anything you owe.</p>
        {!WISE_LIVE && <p className="mt-3 text-small text-ink-2">Test mode: no real money moves.</p>}
      </header>

      {sp.card === "saved" && (
        <p className="notice notice-success mt-8" role="status">
          Card saved. It’s only charged if you owe Blurbule something.
        </p>
      )}
      {sp.card === "failed" && (
        <p className="notice notice-error mt-8" role="alert">
          Your card wasn’t saved. Please try again.
        </p>
      )}

      {/* What's left to do, each linking to its section below. */}
      <nav aria-label="Getting paid" className="mt-10">
        <ul role="list" className="grid gap-2 sm:grid-cols-3">
          {steps.map((s) => (
            <li key={s.href}>
              <a href={s.href} className="flex min-h-14 items-center gap-3 rounded-[16px] border border-line bg-white px-4 py-3 hover:border-rose-700">
                {s.done ? (
                  <CheckCircle className="size-6 text-sage" />
                ) : (
                  <span aria-hidden className="size-6 shrink-0 rounded-full border-2 border-line-strong" />
                )}
                <span className={s.done ? "text-small text-ink-2" : "text-small font-semibold text-ink"}>{s.label}</span>
                <span className="sr-only">{s.done ? "(done)" : "(to do)"}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <Section id="account" title="Where we pay you" icon={<Bank className="size-6 text-rose-700" />}>
        <p className="max-w-[40rem] text-ink-2">
          Wise sends each sale to you {REPORT_HOURS} hours after it, unless the learner reports a problem. Wise’s fee comes off
          each payout, so a sale too small to cover it on its own goes with your next one.
        </p>
        {account ? (
          <>
            <Saved title={accountWords(account)} detail={`${account.holder_name}, ${countryName(account.country)}`} />
            <Problem issue={issue("account")} />
            <details className="group mt-6 border-t border-line pt-5" open={!!accountProblem(account)}>
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink marker:text-ink-3">Change account</summary>
              <div className="mt-4">
                <PayoutAccountForm key={account.updated_at} current={accountDefaults} />
              </div>
            </details>
          </>
        ) : (
          <div className="mt-6">
            <Problem issue={issue("account")} />
            <PayoutAccountForm current={null} />
          </div>
        )}
      </Section>

      <Section id="tax" title="Your tax form" icon={<Receipt className="size-6 text-rose-700" />}>
        <p className="max-w-[40rem] text-ink-2">
          Before your first payout, sign a tax form: a W-9 if you’re a US person, a W-8BEN if you’re not. You report and pay
          your own taxes on what you earn. We seal your tax number and only ever show its last four digits.
        </p>
        {tax ? (
          <>
            <Saved title={taxWords(tax)} detail={tax.legal_name} />
            <Problem issue={issue("tax")} />
            <details className="group mt-6 border-t border-line pt-5">
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink marker:text-ink-3">Sign a new form</summary>
              <p className="mt-2 max-w-[40rem] text-small text-ink-2">If anything on your form changes, sign a new one within 30 days. Tax numbers are typed again each time.</p>
              <div className="mt-4">
                <TaxForm key={tax.updated_at} current={taxDefaults} today={today} />
              </div>
            </details>
          </>
        ) : (
          <div className="mt-6">
            <Problem issue={issue("tax")} />
            <TaxForm current={null} today={today} />
          </div>
        )}
      </Section>

      <Section id="card" title="Your card for any fees" icon={<PayCard className="size-6 text-rose-700" />}>
        <p className="max-w-[40rem] text-ink-2">
          You need one to publish looks and offer live sessions. It’s only charged if you owe Blurbule something: a fee for
          cancelling a live session ({CANCEL_PERCENT}% of its price) or not joining one ({NO_SHOW_FEE_PERCENT}%), the card fee of
          a refund that was your fault, or a bank dispute that was your fault, with the card payment’s fee added. Anything it
          doesn’t cover comes off your future earnings.
        </p>
        {card ? (
          <>
            <Saved title={cardWords(card)} detail="Charged only for what you owe" />
            <Problem issue={issue("card")} />
            <details className="group mt-6 border-t border-line pt-5" open={!!issue("card")?.urgent}>
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink marker:text-ink-3">Replace card</summary>
              <div className="mt-4">
                <CardForm stripeKey={STRIPE_PUBLISHABLE_KEY} replacing />
              </div>
            </details>
          </>
        ) : (
          <div className="mt-6">
            <Problem issue={issue("card")} />
            <CardForm stripeKey={STRIPE_PUBLISHABLE_KEY} replacing={false} />
          </div>
        )}
      </Section>

      {(owed > 0 || charges.length > 0) && (
        <section id="owed" className="mt-14 scroll-mt-24 border-t border-line pt-8 md:pt-10" aria-labelledby="owed-h">
          <h2 id="owed-h" className="display display-4 text-ink">
            What you owe
          </h2>
          {owed > 0 ? (
            <p className="mt-3 max-w-[40rem] text-ink-2">
              You owe <span className="font-semibold text-ink tabular-nums">{formatUsd(owed)}</span>. It’s charged to your card;
              anything the card doesn’t cover comes off your future earnings.
            </p>
          ) : (
            <p className="mt-3 flex items-center gap-2 font-semibold text-sage">
              <CheckCircle className="size-5" /> You don’t owe anything.
            </p>
          )}
          {charges.length > 0 && (
            <table className="mt-6 w-full text-small">
              <caption className="sr-only">Fees and costs charged to you</caption>
              <thead className="border-b border-line text-left text-label text-ink-2">
                <tr>
                  <th scope="col" className="py-3 pr-4 font-semibold">What for</th>
                  <th scope="col" className="py-3 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {charges.map((c) => (
                  <tr key={c.id} className="border-b border-line align-top">
                    <td className="py-4 pr-4 text-ink">
                      <span className="block text-label text-ink-2">{day(c.created_at)}</span>
                      {c.memo}
                    </td>
                    <td className="py-4 text-right whitespace-nowrap tabular-nums text-ink">{formatUsd(c.amount_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <section id="history" className="mt-14 scroll-mt-24 border-t border-line pt-8 md:pt-10" aria-labelledby="history-h">
        <h2 id="history-h" className="display display-4 text-ink">
          Your payouts
        </h2>
        {payouts.length === 0 ? (
          <p className="mt-3 max-w-[40rem] text-ink-2">
            None yet. Each sale is sent {REPORT_HOURS} hours after it, unless the learner reports a problem. Your Earnings page
            shows where each one stands.
          </p>
        ) : (
          <table className="mt-6 w-full text-small">
            <caption className="sr-only">Money Wise has sent you</caption>
            <thead className="border-b border-line text-left text-label text-ink-2">
              <tr>
                <th scope="col" className="py-3 pr-4 font-semibold">Payout</th>
                <th scope="col" className="hidden py-3 pr-4 text-right font-semibold sm:table-cell">Wise’s fee</th>
                <th scope="col" className="py-3 text-right font-semibold">You receive</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((p) => (
                <tr key={p.id} className="border-b border-line align-top">
                  <td className="py-4 pr-4 text-ink">
                    <span className="block text-label text-ink-2">{day(p.created_at)}</span>
                    {formatUsd(p.amount_cents)} to your {p.destination.startsWith("Wise") ? p.destination : p.destination.charAt(0).toLowerCase() + p.destination.slice(1)}
                    <span className={`mt-1 block text-label ${p.status === "returned" || (p.status === "failed" && p.settled_at) ? "text-danger" : "text-ink-2"}`}>
                      {payoutStatus(p)}
                    </span>
                  </td>
                  <td className="hidden py-4 pr-4 text-right whitespace-nowrap tabular-nums text-ink-2 sm:table-cell">
                    {p.fee_cents !== null ? formatUsd(p.fee_cents) : "–"}
                  </td>
                  <td className="py-4 text-right whitespace-nowrap tabular-nums text-ink">
                    {p.received_cents !== null && p.status !== "returned" && !(p.status === "failed" && p.settled_at) ? formatUsd(p.received_cents) : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="mt-14 border-t border-line pt-8 md:pt-10" aria-label="Good to know">
        <p className="flex max-w-[40rem] gap-3 text-small text-ink-2">
          <Lock className="mt-0.5 size-4 text-ink-3" />
          <span>
            Your full account number goes to Wise and isn’t kept by Blurbule: we keep its last four digits. Card details go
            straight to Stripe. Your tax number is sealed, and only its last four digits are shown.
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

function Section({ id, title, icon, children }: { id: string; title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-14 scroll-mt-24 border-t border-line pt-8 md:pt-10" aria-labelledby={`${id}-h`}>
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
function Problem({ issue }: { issue?: PaymentIssue }) {
  if (!issue) return null;
  return (
    <div className={`notice ${issue.urgent ? "notice-warn" : "notice-info"} mt-4`} role="status">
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
