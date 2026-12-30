import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { io } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { CONTACT_EMAIL } from "@/lib/contact";
import { changeWords, CONFIRM_LINK_MINUTES, faceDeleteDetail, pendingChange, storedAccountWords, type ChangeDetails } from "@/lib/confirmations";
import { inSentence } from "@/lib/payout-account";
import { currencyPlural } from "@/lib/payout-routes";
import { appRoomRenews, deleteWords } from "@/lib/profile-delete";
import { ConfirmChangeForm } from "@/components/ConfirmChangeForm";

// The link's token is in the address, so this page never tells other sites where a visitor came from.
export const metadata: Metadata = { title: "Confirm a change", robots: { index: false }, referrer: "no-referrer" };

/**
 * Where the link for a big change lands (lib/confirmations.ts): what it will do, and one last button. Opening the page
 * changes nothing, because mail programs open links by themselves; only pressing the button does.
 */
export default function ConfirmPage(props: PageProps<"/confirm">) {
  return (
    <div className="container-page pt-10 pb-20 md:pt-16">
      <div className="mx-auto max-w-[34rem]">
        <Suspense fallback={<div className="h-40 animate-pulse rounded-[16px] bg-blush-100" aria-busy="true" aria-label="Loading" />}>
          <Confirm searchParams={props.searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

/** Where to go once it's done, or when the link no longer works. */
function nextFor(d: ChangeDetails | null, signedIn: boolean) {
  if (d?.kind === "payout") return { href: "/studio/payouts", label: "Go to Payouts" };
  if (d?.kind === "face") return { href: signedIn ? "/profile" : "/", label: signedIn ? "Go to your face profile" : "Go to Blurbule" };
  return signedIn ? { href: "/account", label: "Go to your account" } : { href: "/login?next=/account", label: "Log in" };
}

async function Confirm({ searchParams }: { searchParams: PageProps<"/confirm">["searchParams"] }) {
  const { token } = await searchParams;
  // Whether the link still works depends on the time and the database now, so this renders per request.
  await io();
  const t = typeof token === "string" ? token : "";
  const c = t ? await pendingChange(t) : undefined;
  const viewer = await getCurrentUser();
  const person = c
    ? await one<{ email: string; role: string; learns: number; teaches: number }>(
        "SELECT email, role, learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches FROM users WHERE id = ? AND password_hash != 'deleted'",
        c.userId,
      )
    : undefined;

  if (!c || !person) {
    const next = nextFor(null, !!viewer);
    return (
      <>
        <h1 className="display display-2 text-ink">This link has expired</h1>
        <p className="lede mt-4">
          Links to confirm a change work once, for {CONFIRM_LINK_MINUTES} minutes, and only the newest one works. Nothing has changed. To try again, start from
          where you made the change.
        </p>
        <div className="mt-8">
          <Link href={next.href} className="btn btn-primary">
            {next.label}
          </Link>
        </div>
      </>
    );
  }

  const d = c.details;
  const w = changeWords(d, person.email);
  const detail =
    d.kind === "delete"
      ? deleteWords({ learns: !!person.learns, teaches: !!person.teaches, role: person.role }, d.choice, !!person.teaches && (await appRoomRenews(c.userId))).detail
      : d.kind === "payout"
        ? `We’ll send your payouts to your ${inSentence(storedAccountWords(d.account))}${d.account.bank?.bankName ? ` at ${d.account.bank.bankName}` : ""}, in the name of ${d.account.holderName}.${
            d.account.method === "local" && d.account.currency ? ` Wise changes them into ${currencyPlural(d.account.currency)} at the mid-market rate, and its fee comes off each payout.` : ""
          }${d.replacing ? " Payouts already on their way still go to the old account." : ""}`
        : d.kind === "face"
          ? faceDeleteDetail({ learns: !!person.learns, teaches: !!person.teaches })
          : `From ${person.email} to ${d.newEmail}. Once you approve, we’ll send a link to ${d.newEmail}: open it to start using that address. Until then, we keep using ${person.email}.`;
  const destructive = d.kind === "delete" || d.kind === "face";

  return (
    <>
      <h1 className="display display-2 text-ink">{w.title}</h1>
      <p className="lede mt-4">{detail}</p>
      <p className="mt-4 text-small text-ink-2">
        For the Blurbule account <span className="font-semibold text-ink [overflow-wrap:anywhere]">{person.email}</span>.
        {destructive ? " This can’t be undone." : ""}
      </p>
      <div className="mt-8">
        <ConfirmChangeForm token={t} label={w.button} danger={destructive} next={nextFor(d, !!viewer)} />
      </div>
      <p className="mt-8 text-small text-ink-2">
        Didn’t ask for this? Close this page and nothing changes. Someone may have logged in to your account, so{" "}
        <Link href="/forgot-password" className="font-semibold text-berry underline underline-offset-4">
          reset your password
        </Link>{" "}
        and write to us at {CONTACT_EMAIL}.
      </p>
    </>
  );
}
