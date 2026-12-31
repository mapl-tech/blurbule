import Link from "next/link";
import { Suspense } from "react";
import { hasPassword, openedByApp, requireUser } from "@/lib/auth";
import { pendingEmail } from "@/lib/account";
import { CONFIRM_MINUTES, confirmedWithGoogle, googleConfigured, googleLinkOf, googleProblemText, googleStartHref } from "@/lib/google";
import { appleLinkOf, appleWebConfigured } from "@/lib/apple";
import { appleStartHref, appleWebProblemText, confirmedWithApple } from "@/lib/apple-web";
import { signInWith } from "@/lib/sign-in-words";
import { settleUp } from "@/app/actions/account";
import { artistOwes } from "@/lib/payments";
import { appRoomRenews, blockersFor, deleteChoices, deleteWords, type DeleteChoice } from "@/lib/profile-delete";
import { waitingChange } from "@/lib/confirmations";
import {
  DeleteAccountForm,
  DisconnectForm,
  EmailForm,
  NamesForm,
  PasswordForm,
  ResendLinkForm,
  SetPasswordForm,
  type DeleteOption,
  type Identity,
  type SignInChecks,
} from "@/components/AccountForms";
import { AppleButton } from "@/components/AppleButton";
import { GoogleButton } from "@/components/GoogleButton";
import { PageSkeleton } from "@/components/ui";
import { InstallApp } from "@/components/InstallApp";
import { blockedMembers } from "@/lib/tries";
import { unblockMember } from "@/app/actions/tries";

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
  const blocked = await blockedMembers(user.id);
  // Opened from the iPhone app: the person is in the app already, so no offer to add the site to the home screen.
  const inApp = await openedByApp();
  const pending = await pendingEmail(user.id);
  const moving = pending && pending.toLowerCase() !== user.email.toLowerCase() ? pending : null;
  // Signing in: a password, Apple, Google, or any of them together (lib/apple-web.ts, lib/google.ts). Without a password,
  // changing the email address or deleting the account asks for a check with Apple or Google instead, which counts for a
  // few minutes on this device: with whichever is connected and offered on this site.
  const { google, apple, deleted, settled } = await searchParams;
  const withPassword = await hasPassword(user.id);
  const link = await googleLinkOf(user.id);
  const appleLink = await appleLinkOf(user.id);
  const confirmed = (await confirmedWithGoogle(user.id)) || (await confirmedWithApple(user.id));
  const identity: Identity = withPassword ? "password" : confirmed ? "confirmed" : "check";
  const checks = (section: "email" | "delete"): SignInChecks => ({
    ...(appleLink && appleWebConfigured() ? { apple: appleStartHref({ intent: "confirm", section }) } : {}),
    ...(link && googleConfigured() ? { google: googleStartHref({ intent: "confirm", section }) } : {}),
  });
  const googleNote = googleProblemText(typeof google === "string" ? google : null, { email: user.email, google: link?.email });
  const appleNote = appleWebProblemText(typeof apple === "string" ? apple : null, { linked: !!appleLink });
  // The ways in this account has besides a password, and the ones the Account page shows: connected, or offered here.
  const connected = { apple: !!appleLink, google: !!link };
  const shown = { apple: connected.apple || appleWebConfigured(), google: connected.google || googleConfigured() };
  const bothWays = shown.apple && shown.google;
  // Just disconnected (app/actions/account.ts): how they log in now.
  const loginNow = (other: string | null) =>
    other ? `Log in with ${other}, or your email address and password, from now on.` : "Log in with your email address and password from now on.";
  const disconnected =
    apple === "disconnected" && !appleLink
      ? `Apple is disconnected. ${loginNow(link ? "Google" : null)}`
      : google === "disconnected" && !link
        ? `Google is disconnected. ${loginNow(appleLink ? "Apple" : null)}`
        : null;
  // With a password, disconnecting one leaves the other way, and the password; without, a password comes first.
  const afterDisconnect = (other: string | null) =>
    `Disconnect it, and you’ll log in with ${other ? `${other}, or ` : ""}your email address and password.`;
  const passwordFirst = (name: string, other: boolean) =>
    other ? `To disconnect ${name}, first choose a password above.` : `To disconnect ${name}, choose a password first, so you can still log in.`;
  // Deleting (lib/profile-delete.ts): with both profiles, either one or everything; with one, the account.
  const choices = deleteChoices(user);
  const both = choices.length > 1;
  const appRenews = user.teaches && (await appRoomRenews(user.id));
  const options: DeleteOption[] = choices.map((choice: DeleteChoice) => ({ choice, ...deleteWords(user, choice, appRenews) }));
  // A move to a new address waits for the current one to approve it first (lib/confirmations.ts).
  const approving = await waitingChange(user.id, "email");
  const approvingTo = approving?.details.kind === "email" ? approving.details.newEmail : null;
  const blockers = Object.fromEntries(await Promise.all(choices.map(async (c) => [c, await blockersFor(user, c)] as const)));
  const justDeleted = deleted === "learner" && !user.learns ? "learner" : deleted === "artist" && !user.teaches ? "artist" : null;
  const justSettled = settled === "1" && user.teaches && (await artistOwes(user.id)) === 0;

  return (
    <div className="container-page flex max-w-[820px] flex-col gap-8 pt-8 md:pt-14">
      <header className="pb-2">
        <h1 className="display display-2 text-ink">Your account</h1>
        <p className="lede mt-4">The backstage bits: your name, email address and password.</p>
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
        <EmailForm identity={identity} checks={checks("email")} minutes={CONFIRM_MINUTES} />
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
              {connected.apple || connected.google ? `You log in with ${signInWith(connected)}, so there’s no password yet.` : "There’s no password on your account yet."}{" "}
              Choose one if you’d like to log in with your email address too.
            </p>
            <SetPasswordForm />
          </>
        )}
      </Section>

      {(shown.apple || shown.google || disconnected) && (
        // Apple, then Google, as on the login page. With both, each has its own heading under the section's.
        <Section id="sign-in" title={signInWith(shown)}>
          {appleNote && (
            <p className="notice notice-error mb-6" role="alert">
              {appleNote}
            </p>
          )}
          {googleNote && (
            <p className="notice notice-error mb-6" role="alert">
              {googleNote}
            </p>
          )}
          {apple === "linked" && appleLink && (
            <p className="notice notice-success mb-6" role="status">
              Apple is connected. Next time, log in with Continue with Apple.
            </p>
          )}
          {google === "linked" && link && (
            <p className="notice notice-success mb-6" role="status">
              Google is connected. Next time, log in with Continue with Google.
            </p>
          )}
          {disconnected && (
            <p className="notice notice-success mb-6" role="status">
              {disconnected}
            </p>
          )}
          {shown.apple && (
            <div>
              {bothWays && <h3 className="mb-4 text-title font-semibold text-ink">Apple</h3>}
              {appleLink ? (
                <>
                  <p className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-body text-ink">
                    <span>
                      {/* The address Apple gives, which may be Apple's own forwarding one (Hide My Email): shown, as Apple asks, so they can see it. */}
                      {appleLink.email ? (
                        <>
                          You can log in with Apple: <span className="font-semibold [overflow-wrap:anywhere]">{appleLink.email}</span>
                        </>
                      ) : (
                        "You can log in with Apple."
                      )}
                    </span>
                    <span className="chip">Connected</span>
                  </p>
                  {withPassword ? (
                    <>
                      <p className="mb-5 max-w-[40rem] text-small text-ink-2">{afterDisconnect(link ? "Google" : null)}</p>
                      <DisconnectForm provider="apple" email={user.email} />
                    </>
                  ) : (
                    <p className="max-w-[40rem] text-small text-ink-2">{passwordFirst("Apple", !!link)}</p>
                  )}
                </>
              ) : (
                <>
                  <p className="mb-5 max-w-[40rem] text-body text-ink-2">Log in with one tap, using your Apple Account.</p>
                  <AppleButton href={appleStartHref({ intent: "link" })} className="sm:w-auto" />
                </>
              )}
            </div>
          )}
          {shown.google && (
            <div className={bothWays ? "mt-8 border-t border-line pt-8" : undefined}>
              {bothWays && <h3 className="mb-4 text-title font-semibold text-ink">Google</h3>}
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
                      <p className="mb-5 max-w-[40rem] text-small text-ink-2">{afterDisconnect(appleLink ? "Apple" : null)}</p>
                      <DisconnectForm provider="google" email={user.email} />
                    </>
                  ) : (
                    <p className="max-w-[40rem] text-small text-ink-2">{passwordFirst("Google", !!appleLink)}</p>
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
            </div>
          )}
        </Section>
      )}

      {/* Members they blocked on Tries (lib/tries.ts): only once they have, with Unblock beside each. */}
      {blocked.length > 0 && (
        <Section id="blocked" title="Blocked members">
          <p className="-mt-3 mb-4 text-small text-ink-2">You don’t see each other’s Tries or comments. They aren’t told.</p>
          <ul role="list" className="divide-y divide-line border-y border-line">
            {blocked.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-4 py-3">
                <span className="min-w-0 truncate font-semibold text-ink">{b.name}</span>
                <form action={unblockMember.bind(null, b.id)}>
                  <button className="btn btn-secondary btn-sm" aria-label={`Unblock ${b.name}`}>
                    Unblock
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!inApp && (
        <InstallApp
          opensTo={
            user.role === "admin" ? "the admin page" : user.learns && user.teaches ? "the portal you used last" : user.teaches ? "your Artist portal" : "your matches"
          }
        />
      )}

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
              checks={checks("delete")}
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
