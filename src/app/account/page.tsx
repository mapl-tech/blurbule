import Link from "next/link";
import { Suspense } from "react";
import { hasPassword, requireUser } from "@/lib/auth";
import { pendingEmail } from "@/lib/account";
import { CONFIRM_MINUTES, confirmedWithGoogle, googleConfigured, googleLinkOf, googleProblemText, googleStartHref } from "@/lib/google";
import { logout } from "@/app/actions/auth";
import { settleUp } from "@/app/actions/account";
import { artistOwes } from "@/lib/payments";
import { blockersFor, deleteChoices, deleteWords, type DeleteChoice } from "@/lib/profile-delete";
import { waitingChange } from "@/lib/confirmations";
import {
  DeleteAccountForm,
  DisconnectGoogleForm,
  EmailForm,
  NamesForm,
  PasswordForm,
  ResendLinkForm,
  SetPasswordForm,
  type DeleteOption,
  type Identity,
} from "@/components/AccountForms";
import { GoogleButton } from "@/components/GoogleButton";
import { PageSkeleton } from "@/components/ui";
import { InstallApp } from "@/components/InstallApp";

export const metadata = { title: "Account" };

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="card p-6 md:p-8" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="display display-4 mb-6 text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

async function Account({ searchParams }: { searchParams: PageProps<"/account">["searchParams"] }) {
  const user = await requireUser(undefined, "/account");
  const pending = await pendingEmail(user.id);
  const moving = pending && pending.toLowerCase() !== user.email.toLowerCase() ? pending : null;
  // Signing in: a password, Google, or both (lib/google.ts). Without a password, changing the email address or deleting
  // the account asks for a check with Google instead, which counts for a few minutes on this device.
  const { google, deleted, settled } = await searchParams;
  const withPassword = await hasPassword(user.id);
  const link = await googleLinkOf(user.id);
  const identity: Identity = withPassword ? "password" : (await confirmedWithGoogle(user.id)) ? "confirmed" : "google";
  const googleNote = googleProblemText(typeof google === "string" ? google : null, { email: user.email, google: link?.email });
  // Deleting (lib/profile-delete.ts): with both profiles, either one or everything; with one, the account.
  const choices = deleteChoices(user);
  const both = choices.length > 1;
  const options: DeleteOption[] = choices.map((choice: DeleteChoice) => ({ choice, ...deleteWords(user, choice) }));
  // A move to a new address waits for the current one to approve it first (lib/confirmations.ts).
  const approving = await waitingChange(user.id, "email");
  const approvingTo = approving?.details.kind === "email" ? approving.details.newEmail : null;
  const blockers = Object.fromEntries(await Promise.all(choices.map(async (c) => [c, await blockersFor(user, c)] as const)));
  const justDeleted = deleted === "learner" && !user.learns ? "learner" : deleted === "artist" && !user.teaches ? "artist" : null;
  const justSettled = settled === "1" && user.teaches && (await artistOwes(user.id)) === 0;

  return (
    <div className="container-page flex max-w-[820px] flex-col gap-8 pt-8 md:pt-14">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pb-2">
        <div>
          <h1 className="display display-2 text-ink">Your account</h1>
          <p className="lede mt-4">The backstage bits: your name, email address and password.</p>
        </div>
        <form action={logout}>
          <button className="btn btn-secondary btn-sm">Log out</button>
        </form>
      </header>

      {justDeleted && (
        <p className="notice notice-success" role="status">
          {justDeleted === "learner"
            ? "Your learner profile is deleted. Your artist profile is just as it was."
            : "Your artist profile is deleted. Learners who bought your tutorials keep them."}
        </p>
      )}

      <Section id="names" title="Your name">
        <NamesForm first={user.first_name} last={user.last_name} role={user.learns && user.teaches ? "both" : user.teaches ? "expert" : "learner"} />
      </Section>

      <Section id="email" title="Email address">
        <div className="mb-6 flex flex-col gap-3 border-b border-line pb-6">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-body text-ink">
            <span className="break-all font-semibold">{user.email}</span>
            <span className={user.email_verified_at ? "chip" : "chip chip-strong"}>{user.email_verified_at ? "Confirmed" : "Not confirmed yet"}</span>
          </p>
          {approvingTo && !moving ? (
            <p className="text-small text-ink-2">
              Moving to {approvingTo}: approve it with the link we sent to {user.email}. Then we’ll send a link to {approvingTo}.
            </p>
          ) : moving ? (
            <>
              <p className="text-small text-ink-2">Moving to {moving}: follow the link we sent there to finish.</p>
              <ResendLinkForm />
            </>
          ) : (
            !user.email_verified_at && (
              <>
                <p className="text-small text-ink-2">
                  {user.learns
                    ? "Follow the link we sent you to confirm it. You’ll need to do this before you unlock a tutorial or book a live session."
                    : "Follow the link we sent you to confirm it."}
                </p>
                <ResendLinkForm />
              </>
            )
          )}
        </div>
        <EmailForm identity={identity} confirmHref={googleStartHref({ intent: "confirm", section: "email" })} minutes={CONFIRM_MINUTES} />
      </Section>

      <Section id="password" title="Password">
        {withPassword ? (
          <>
            <PasswordForm email={user.email} />
            <p className="mt-5 text-small text-ink-2">
              Forgotten it?{" "}
              <Link href="/forgot-password" className="font-semibold text-berry underline underline-offset-4">
                Reset it by email
              </Link>
              .
            </p>
          </>
        ) : (
          <>
            <p className="mb-5 max-w-[40rem] text-body text-ink-2">
              You log in with Google, so there’s no password yet. Choose one if you’d like to log in with your email address too.
            </p>
            <SetPasswordForm />
          </>
        )}
      </Section>

      {(link || googleConfigured()) && (
        <Section id="sign-in" title="Google">
          {googleNote && (
            <p className="notice notice-error mb-6" role="alert">
              {googleNote}
            </p>
          )}
          {google === "linked" && link && (
            <p className="notice notice-success mb-6" role="status">
              Google is connected. Next time, log in with Continue with Google.
            </p>
          )}
          {link ? (
            <>
              <p className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-body text-ink">
                <span>
                  You can log in with Google: <span className="font-semibold [overflow-wrap:anywhere]">{link.email}</span>
                </span>
                <span className="chip">Connected</span>
              </p>
              {withPassword ? (
                <>
                  <p className="mb-5 max-w-[40rem] text-small text-ink-2">Disconnect it, and you’ll log in with your email address and password.</p>
                  <DisconnectGoogleForm email={user.email} />
                </>
              ) : (
                <p className="max-w-[40rem] text-small text-ink-2">To disconnect Google, choose a password first, so you can still log in.</p>
              )}
            </>
          ) : (
            <>
              <p className="mb-5 max-w-[40rem] text-body text-ink-2">
                Log in with one tap, using the Google account for <span className="font-semibold text-ink [overflow-wrap:anywhere]">{user.email}</span>.
              </p>
              <GoogleButton href={googleStartHref({ intent: "link" })} className="sm:w-auto" />
            </>
          )}
        </Section>
      )}

      <InstallApp
        opensTo={
          user.role === "admin" ? "the admin page" : user.learns && user.teaches ? "the portal you used last" : user.teaches ? "your Artist portal" : "your matches"
        }
      />

      {choices.length > 0 && (
        <section id="delete" className="border-t border-line pt-8" aria-labelledby="delete-h">
          <h2 id="delete-h" className="text-title font-semibold text-ink">
            {both ? "Delete a profile or your account" : "Delete my account"}
          </h2>
          {both && (
            <p className="mt-2 max-w-[40rem] text-small text-ink-2">You learn and teach on Blurbule. Delete either profile and keep the other, or delete everything.</p>
          )}
          {justSettled && (
            <p className="notice notice-success mt-5" role="status">
              Paid. What you owed Blurbule is settled.
            </p>
          )}
          <div className="mt-5">
            <DeleteAccountForm
              options={options}
              blockers={blockers}
              identity={identity}
              confirmHref={googleStartHref({ intent: "confirm", section: "delete" })}
              minutes={CONFIRM_MINUTES}
              settleAction={settleUp}
            />
          </div>
        </section>
      )}
    </div>
  );
}

export default function AccountPage({ searchParams }: PageProps<"/account">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Account searchParams={searchParams} />
    </Suspense>
  );
}
