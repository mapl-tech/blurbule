import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import {
  applePaid,
  backLines,
  boughtInApp,
  costLines,
  formatDay,
  learnerPayments,
  paidSoFar,
  paymentDay,
  paymentHref,
  paymentState,
  paymentWhat,
  wasCharged,
  type LearnerPayment,
} from "@/lib/learner-payments";
import { orderNumber } from "@/lib/order-number";
import { formatUsd } from "@/lib/money";
import { learnerOwes, settleTotal, STRIPE_PUBLISHABLE_KEY } from "@/lib/payments";
import { learnerCards, MAX_SAVED_CARDS, savedCardName, type SavedCard } from "@/lib/learner-cards";
import { payWhatYouOwe } from "@/app/actions/commerce";
import { AddCard, CardNote, CardTile, RemoveCard, RemovingNote } from "@/components/SavedCards";
import { PageSkeleton, formatWhen } from "@/components/ui";
import { TableCard } from "@/components/admin/Dash";
import { ChevronDown } from "@/components/icons";
import { CHIP_TONE, FeeLines, ROW_ARROW, ROW_OPENER } from "@/components/FeeRows";

export const metadata = { title: "Payments" };

/**
 * The table's columns once the card is wide enough (TableCard), the arrow last; on a phone each row stacks. Narrower date
 * and total columns than Earnings', as this page is narrower, so the longest chip ("Taken back by your bank") fits on a line.
 */
const PAY_GRID = "@3xl:grid @3xl:grid-cols-[6.5rem_minmax(0,1.2fr)_minmax(0,1fr)_5.5rem_1.25rem] @3xl:items-start @3xl:gap-x-6";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Where a payment stands, as a chip (components/FeeRows.tsx CHIP_TONE), with a few words under it: how much came back,
 * when a reserved card is charged, or a refund still on its way.
 */
function payChip(p: LearnerPayment): { text: string; tone: string; words?: string; back?: boolean } {
  const state = paymentState(p);
  const due = p.refund_due_cents !== null && p.refund_due_cents > 0 ? `Refund of ${formatUsd(p.refund_due_cents)} on its way` : undefined;
  if (p.status === "authorized") return { text: state.label, tone: CHIP_TONE.soon, words: `Charged once ${p.artist} confirms` };
  if (p.status === "released") return { text: state.label, tone: CHIP_TONE.off };
  if (state.refunded) return { text: state.label, tone: CHIP_TONE.off, words: due ?? `${formatUsd(state.back)} back`, back: !due };
  if (p.bank_disputing) return { text: state.label, tone: CHIP_TONE.wait, words: due };
  return { text: state.label, tone: CHIP_TONE.done, words: due };
}

/** What happened to a saved card, after they added or removed one (?card=). */
const NO_CARDS = "No saved cards yet. Add one here, or save the card you pay with at checkout.";

const CARD_NOTES: Record<string, { text: string; ok: boolean }> = {
  saved: { text: "Card saved. You’ll see it at checkout.", ok: true },
  removed: { text: "Card removed.", ok: true },
  gone: { text: "That card was already removed.", ok: true },
  failed: { text: "That card wasn’t saved. Try again, or use another card.", ok: false },
  "not-removed": { text: "That card couldn’t be removed just now. Try again in a minute.", ok: false },
};

/**
 * Their saved cards (lib/learner-cards.ts; the user, 2026-12-19: "yes implement it"), only there to make checkout
 * quicker: never charged on their own, and refunds still go back to the card a payment was made with. Each can be
 * removed, and a card added here (Stripe's form) or saved when they pay.
 */
function SavedCards({ cards, failed, note }: { cards: SavedCard[]; failed: boolean; note?: string }) {
  const shown = note ? CARD_NOTES[note] : undefined;
  return (
    <section id="cards" aria-labelledby="cards-h" className="saved-cards card mt-10 scroll-mt-24 p-6 md:mt-12 md:p-8">
      <h2 id="cards-h" className="display display-4 text-ink">
        Saved cards
      </h2>
      <p className="mt-2 max-w-[36rem] text-ink-2">Save a card to pay faster next time.</p>
      {shown && <CardNote text={shown.text} ok={shown.ok} />}
      {!failed && cards.length > 0 && <RemovingNote />}
      {failed ? (
        <p className="notice notice-error mt-5" role="alert">
          Your saved cards couldn&rsquo;t be loaded. Refresh the page to try again.
        </p>
      ) : cards.length > 0 ? (
        <>
        <ul className="mt-5 border-t border-line" aria-label="Your saved cards">
          {cards.map((c) => {
            const name = savedCardName(c);
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-3.5">
                <CardTile phoneHidden />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink [overflow-wrap:anywhere]">{name}</p>
                  <p className={`text-small tabular-nums ${c.expired ? "font-semibold text-danger" : "text-ink-2"}`}>
                    {c.expired ? `Expired ${c.exp}` : `Expires ${c.exp}`}
                  </p>
                </div>
                <RemoveCard cardId={c.id} name={name} />
              </li>
            );
          })}
        </ul>
        <p className="cards-empty-later mt-5 text-small text-ink-2">{NO_CARDS}</p>
        </>
      ) : (
        <p className="mt-5 text-small text-ink-2">{NO_CARDS}</p>
      )}
      {!failed && (
        <div className="mt-5 flex flex-col">
          <AddCard stripeKey={STRIPE_PUBLISHABLE_KEY} full={cards.length >= MAX_SAVED_CARDS} first={cards.length === 0} />
        </div>
      )}
      <dl className="mt-6 grid gap-3 text-small sm:grid-cols-2">
        <div className="rounded-[16px] bg-paper-2 p-4">
          <dt className="font-semibold text-ink">Automatic payments</dt>
          <dd className="mt-1 text-ink-2">Never. A saved card is only used when you choose it at checkout.</dd>
        </div>
        <div className="rounded-[16px] bg-paper-2 p-4">
          <dt className="font-semibold text-ink">Refunds</dt>
          <dd className="mt-1 text-ink-2">Always back to the card you paid with.</dd>
        </div>
      </dl>
    </section>
  );
}

/**
 * Every payment a learner has made, newest first, in a table like an artist's Earnings: when, what it was for and who
 * with, where it stands and the total, all in. Each opens to show what it cost, itemised as checkout itemised it, and
 * what came back (the user, 2026-12-19: "the payments on the learner profile should drop down and exapnd the cost
 * breakdown like earnings in the arrtist profile"), with its order number, its receipt and the tutorial or session. A
 * card reserved for a session the artist hasn't confirmed, or released when it wasn't booked, is listed too (no receipt:
 * nothing was charged); and what they paid Blurbule after a bank dispute, with its receipt.
 */
async function Payments({ searchParams }: { searchParams: PageProps<"/payments">["searchParams"] }) {
  const user = await requireUser(undefined, "/payments");
  if (!user.learns) redirect("/studio/earnings");
  const sp = await searchParams;
  const payments = await learnerPayments(user.id);
  // Owed after a bank dispute our team ruled wasn't valid (the user, 2026-12-12): paid, card fee added, before buying again.
  const owes = await learnerOwes(user.id);
  const spent = paidSoFar(payments);
  // With Stripe, its list of their cards; if Stripe can't be reached, the rest of the page still shows.
  const saved = await learnerCards(user.id).then(
    (cards) => ({ cards, failed: false }),
    (err) => {
      console.error(`[learner cards] Couldn't list learner ${user.id}'s saved cards.`, err);
      return { cards: [] as SavedCard[], failed: true };
    },
  );
  const tz = user.timezone;
  const sessionDay = (iso: string) => formatWhen(iso, tz, { hour: undefined, minute: undefined, timeZoneName: undefined });

  return (
    <div className="container-page max-w-[52rem] pt-8 md:pt-12">
      <h1 className="display display-2 text-ink">Payments</h1>
      <p className="mt-3 max-w-[36rem] text-body text-ink-2 md:text-[18px]">
        Every tutorial you&rsquo;ve unlocked and every live session you&rsquo;ve booked, with a receipt for each payment. A session
        waiting for the artist shows what&rsquo;s reserved on your card: it&rsquo;s only charged once they confirm.
      </p>

      {owes > 0 ? (
        <div id="owe" className="notice notice-warn mt-6 scroll-mt-24">
          <p>
            You owe Blurbule {formatUsd(owes)} for a bank dispute that wasn&rsquo;t the artist&rsquo;s fault or ours. Pay it, with the card processing fee added (
            {formatUsd(settleTotal(owes))} in all), before you unlock a tutorial or book a session again.
          </p>
          <form action={payWhatYouOwe} className="mt-3">
            <button className="btn btn-primary btn-sm">Pay {formatUsd(settleTotal(owes))}</button>
          </form>
        </div>
      ) : (
        sp.settled && (
          <p className="notice notice-success mt-6" role="status">
            Paid, thank you. You don&rsquo;t owe Blurbule anything now.
          </p>
        )
      )}

      {payments.length === 0 ? (
        <div className="card mt-8 p-6 md:p-8">
          <p className="display display-4 text-ink">Nothing here yet</p>
          <p className="mt-2 text-ink-2">
            Browsing your matches is free. When you unlock a tutorial, or an artist confirms your live session, the receipt lands here.
          </p>
          <Link href="/matches" className="btn btn-primary mt-6 w-full sm:w-auto">
            See my matches
          </Link>
        </div>
      ) : (
        <>
          <p className="mt-6 text-small text-ink-2">
            Paid so far, after refunds: <span className="font-semibold text-ink tabular-nums">{formatUsd(spent)}</span>. Open a payment to see
            what it cost.
          </p>
          <div className="mt-4">
            <TableCard
              grid={PAY_GRID}
              label="Your payments"
              columns={[{ name: "Date" }, { name: "Payment" }, { name: "Status" }, { name: "Total", end: true }, { name: "" }]}
              footer={`${plural(payments.length, "payment")}, newest first.`}
            >
              {payments.map((p) => {
                const chip = payChip(p);
                // Bought in the iPhone app: what Apple charged, in the currency it charged.
                const total = boughtInApp(p) ? applePaid(p) : formatUsd(p.total_cents);
                const charged = wasCharged(p);
                const href = paymentHref(p);
                const back = backLines(p, tz);
                const who =
                  p.kind === "settle"
                    ? "To Blurbule"
                    : p.kind === "video"
                      ? `Tutorial with ${p.artist}${boughtInApp(p) ? ", in the app" : ""}`
                      : `Live session with ${p.artist}${p.session_starts ? `, ${sessionDay(p.session_starts)}` : ""}`;
                return (
                  <li key={p.id}>
                    <details className="group">
                      <summary className={`${ROW_OPENER} ${PAY_GRID}`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-ink-2">
                            <span className="sr-only">Date: </span>
                            {formatDay(paymentDay(p), tz)}
                          </span>
                          <span className="flex items-center gap-2 font-semibold tabular-nums text-ink @3xl:hidden">
                            <span className="sr-only">Total: </span>
                            {total}
                            <ChevronDown className={ROW_ARROW} />
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="sr-only">Payment: </span>
                          <span className="font-semibold text-ink [overflow-wrap:anywhere]">{paymentWhat(p)}</span>
                          <span className="text-tag text-ink-2">{who}</span>
                        </div>
                        <div className="flex flex-col items-start gap-1">
                          <span className="sr-only">Status: </span>
                          <span className={`max-w-full rounded-full px-2.5 py-0.5 text-tag font-semibold ${chip.tone}`}>{chip.text}</span>
                          {chip.words && <span className={`text-tag ${chip.back ? "font-semibold text-sage" : "text-ink-2"}`}>{chip.words}</span>}
                        </div>
                        <div className="hidden text-right font-semibold tabular-nums text-ink @3xl:block">
                          <span className="sr-only">Total: </span>
                          {total}
                        </div>
                        <ChevronDown className={`${ROW_ARROW} mt-0.5 hidden @3xl:block`} />
                        <span className="sr-only">: what it cost</span>
                      </summary>
                      <div className="mx-4 mb-4 grid gap-6 rounded-[16px] bg-paper-2 p-4 text-small sm:mx-5 sm:p-5 @3xl:grid-cols-2">
                        <FeeLines
                          title={charged ? "What you paid" : p.status === "authorized" ? "What’s reserved on your card" : "What was reserved on your card"}
                          lines={costLines(p)}
                        />
                        <div className="flex min-w-0 flex-col gap-6">
                          {back.length > 0 && <FeeLines title="What came back" lines={back} />}
                          {p.refund_due_cents !== null && p.refund_due_cents > 0 && (
                            <p className="text-ink-2">
                              A refund of {formatUsd(p.refund_due_cents)} is on its way to the card you paid with. It shows here once it has gone through.
                            </p>
                          )}
                          {p.bank_disputing && !p.bank_taken_cents ? (
                            <p className="text-ink-2">You&rsquo;ve disputed this payment with your bank. Its receipt shows what they decide.</p>
                          ) : null}
                          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-tag text-ink-3">
                            <span>Order {orderNumber(p.id)}</span>
                            {charged && (
                              <Link href={`/payments/${p.id}`} className="link -my-3 py-3 font-semibold">
                                Open the receipt
                              </Link>
                            )}
                            {href && (
                              <Link href={href} className="link -my-3 py-3 font-semibold">
                                {p.kind === "video" ? "Open the tutorial" : "Open the session"}
                              </Link>
                            )}
                          </p>
                        </div>
                      </div>
                    </details>
                  </li>
                );
              })}
            </TableCard>
          </div>
        </>
      )}

      <SavedCards cards={saved.cards} failed={saved.failed} note={typeof sp.card === "string" ? sp.card : undefined} />
    </div>
  );
}

export default function PaymentsPage(props: PageProps<"/payments">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Payments searchParams={props.searchParams} />
    </Suspense>
  );
}
