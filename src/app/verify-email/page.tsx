import Link from "next/link";
import { Suspense } from "react";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { pendingEmail, VERIFY_DAYS } from "@/lib/account";
import { CONFIRM_LINK_MINUTES } from "@/lib/confirmations";
import { ResendLinkForm } from "@/components/AccountForms";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Confirm your email" };

/** Where a confirmation link lands, and where to ask for a new one. */
async function Verify({ searchParams }: { searchParams: PageProps<"/verify-email">["searchParams"] }) {
  const status = String((await searchParams).status ?? "");
  const user = await getCurrentUser();
  // On to the portal they use: for a learner, their matches.
  const home = !user ? "/login" : (await homeFor(user)).replace(/^\/portal$/, "/matches");
  const waiting = user ? (await pendingEmail(user.id) ?? (user.email_verified_at ? null : user.email)) : null;
  const next = (label: string) => (
    <Link href={home} className="btn btn-primary">
      {user ? label : "Log in"}
    </Link>
  );

  let title: string;
  let body: React.ReactNode;
  if (status === "confirmed") {
    title = "Your email is confirmed";
    body = (
      <>
        <p className="lede mt-4">{!user || user.learns ? "You’re all set to unlock tutorials and book live sessions." : "You’re all set. Booking and payout news will land in your inbox."}</p>
        <div className="mt-8">{next("Continue")}</div>
      </>
    );
  } else if (status === "changed") {
    title = "Your new email address is set";
    body = (
      <>
        <p className="lede mt-4">{user ? `We’ll send everything to ${user.email} from now on.` : "We’ll send everything there from now on. Log in with your new address."}</p>
        <div className="mt-8">{next("Continue")}</div>
      </>
    );
  } else if (status === "taken") {
    title = "That address is already in use";
    body = (
      <>
        <p className="lede mt-4">Another account started using it after you asked for the change, so your email address hasn’t changed.</p>
        <div className="mt-8">
          <Link href={user ? "/account" : "/login"} className="btn btn-primary">
            {user ? "Go to your account" : "Log in"}
          </Link>
        </div>
      </>
    );
  } else if (waiting) {
    title = status === "expired" ? "This link has expired" : "Confirm your email";
    body = (
      <>
        <p className="lede mt-4">
          {status === "expired"
            ? `${waiting === user?.email ? `Confirmation links work for ${VERIFY_DAYS} days` : `Links to a new email address work once, for ${CONFIRM_LINK_MINUTES} minutes`}, and only the newest one works. We can send a new one to ${waiting}.`
            : `We sent a link to ${waiting}. Open it to confirm the address is yours.`}
        </p>
        <div className="mt-8">
          <ResendLinkForm label={status === "expired" ? "Send me a new link" : "Send the link again"} />
        </div>
        <p className="mt-8 text-small text-ink-2">
          Wrong address?{" "}
          <Link href="/account#email" className="font-semibold text-berry underline underline-offset-4">
            Change it in your account
          </Link>
          .
        </p>
      </>
    );
  } else if (status === "expired") {
    title = "This link has expired";
    body = (
      <>
        <p className="lede mt-4">
          {user ? "Your email is already confirmed, so there’s nothing more to do." : `Confirmation links work for ${VERIFY_DAYS} days. Log in and we can send you a new one.`}
        </p>
        <div className="mt-8">{next("Continue")}</div>
      </>
    );
  } else {
    title = user ? "Your email is confirmed" : "Confirm your email";
    body = (
      <>
        <p className="lede mt-4">{user ? `${user.email} is confirmed.` : "Log in to see whether your email is confirmed, or to get a new link."}</p>
        <div className="mt-8">{next("Continue")}</div>
      </>
    );
  }

  return (
    <div className="container-page py-12 md:py-20">
      <div className="mx-auto w-full max-w-[560px]">
        <h1 className="display display-2 text-ink">{title}</h1>
        {body}
      </div>
    </div>
  );
}

export default function VerifyEmailPage(props: PageProps<"/verify-email">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Verify searchParams={props.searchParams} />
    </Suspense>
  );
}
