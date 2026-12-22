import Link from "next/link";
import { Suspense } from "react";
import { io } from "next/cache";
import { one } from "@/lib/db";
import { liveToken, resetIsFirstProof } from "@/lib/account";
import { ResetPasswordForm } from "@/components/AccountForms";
import { PageSkeleton } from "@/components/ui";

// The link's token is in the address, so this page never tells other sites where a visitor came from.
export const metadata = { title: "Choose a new password", referrer: "no-referrer" };

async function Reset({ params }: { params: PageProps<"/reset-password/[token]">["params"] }) {
  const { token } = await params;
  // Whether the link still works depends on the time and the database now, so this renders per request.
  await io();
  const t = await liveToken(token, "reset");
  const user = t ? await one<{ email: string }>("SELECT email FROM users WHERE id = ?", t.user_id) : undefined;
  // The first proof of an address nobody had confirmed: the account starts fresh, so the form asks for their name.
  const askNames = !!user && (await resetIsFirstProof(token));
  return (
    <div className="container-page py-12 md:py-20">
      {/* The header keeps its "Find my matches" here too (the user, 2026-12-20: "The button in the hero disappears",
          about the sign-up page). */}
      <div className="mx-auto w-full max-w-[440px]">
        {user ? (
          <>
            <h1 className="display display-2 text-ink">Choose a new password</h1>
            <p className="mt-3 mb-8 text-body text-ink-2">For {user.email}. Saving it logs you out on every other device.</p>
            <ResetPasswordForm token={token} email={user.email} askNames={askNames} />
          </>
        ) : (
          <>
            <h1 className="display display-2 text-ink">This link has expired</h1>
            <p className="mt-3 mb-8 text-body text-ink-2">
              Reset links work once, for 1 hour, and only the newest one you asked for works. Ask for a new one and use it straight away.
            </p>
            <Link href="/forgot-password" className="btn btn-primary">
              Email me a new link
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage(props: PageProps<"/reset-password/[token]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Reset params={props.params} />
    </Suspense>
  );
}
