import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { io } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { newAddressLink } from "@/lib/account";
import { CONFIRM_LINK_MINUTES } from "@/lib/confirmations";
import { CONTACT_EMAIL } from "@/lib/contact";
import { ConfirmChangeForm } from "@/components/ConfirmChangeForm";

// The link's token is in the address, so this page never tells other sites where a visitor came from.
export const metadata: Metadata = { title: "Use your new email address", robots: { index: false }, referrer: "no-referrer" };

type Props = { searchParams: Promise<{ [key: string]: string | string[] | undefined }> };

/**
 * Where the link sent to a new address lands (lib/account.ts): where the account moves from and to, and one last
 * button. Opening the page changes nothing, because mail programs open links by themselves (the user, 2026-12-13:
 * "nothing happens on just opening it"); only pressing the button does.
 */
export default function UseNewEmailPage(props: Props) {
  return (
    <div className="container-page pt-10 pb-20 md:pt-16">
      <div className="mx-auto max-w-[34rem]">
        <Suspense fallback={<div className="h-40 animate-pulse rounded-[16px] bg-blush-100" aria-busy="true" aria-label="Loading" />}>
          <UseNewEmail searchParams={props.searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

async function UseNewEmail({ searchParams }: Props) {
  const { token } = await searchParams;
  // Whether the link still works depends on the time and the database now, so this renders per request.
  await io();
  const t = typeof token === "string" ? token : "";
  const link = t ? await newAddressLink(t) : undefined;
  const viewer = await getCurrentUser();
  const next = viewer ? { href: "/account", label: "Go to your account" } : { href: "/login?next=/account", label: "Log in" };

  if (!link) {
    return (
      <>
        <h1 className="display display-2 text-ink">This link has expired</h1>
        <p className="lede mt-4">
          Links to a new email address work once, for {CONFIRM_LINK_MINUTES} minutes, and only the newest one works. Nothing has changed. To try again, change your
          email address from your account.
        </p>
        <div className="mt-8">
          <Link href={next.href} className="btn btn-primary">
            {next.label}
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className="display display-2 text-ink">Use this email address?</h1>
      <p className="lede mt-4">
        From <span className="[overflow-wrap:anywhere]">{link.from}</span> to <span className="font-semibold text-ink [overflow-wrap:anywhere]">{link.to}</span>.
        Once you press the button, you’ll log in with {link.to}, and we’ll send everything there.
      </p>
      <div className="mt-8">
        <ConfirmChangeForm token={t} label="Use this email address" danger={false} next={next} newEmail />
      </div>
      <p className="mt-8 text-small text-ink-2">
        Didn’t ask for this? Close this page and nothing changes. If you think someone else is using your account, write to us at {CONTACT_EMAIL}.
      </p>
    </>
  );
}
