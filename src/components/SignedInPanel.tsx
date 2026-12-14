import Link from "next/link";
import { logout } from "@/app/actions/auth";
import { currentSide, type User } from "@/lib/auth";
import { ARTIST_PORTAL, LEARNER_PORTAL } from "@/lib/portal";
import { SIDE_HOME, type Side } from "@/lib/sides";

const portal = (side: Side) => ({ href: SIDE_HOME[side], label: `Go to your ${side === "artist" ? ARTIST_PORTAL : LEARNER_PORTAL}` });
const yours = (side: Side) => (side === "artist" ? { href: "/studio/looks", label: "View your looks" } : { href: "/matches", label: "View your matches" });
const join = (side: Side) => (side === "artist" ? { href: "/teach", label: "Start teaching" } : { href: "/learn", label: "Start learning" });

/**
 * The sign-up and log-in pages for someone who's already logged in (the user's request, 2026-12-10): no second account
 * and no second log-in, just the way back to their portal, and logging out if this account isn't theirs. One account
 * can learn and teach, so the side they haven't started is offered too, first of all when it's the one they came to
 * sign up for (`wants`, from ?role).
 */
export async function SignedInPanel({ user, page, wants }: { user: User; page: "signup" | "login"; wants?: Side }) {
  const side = await currentSide(user);
  const staff = user.role === "admin";
  const missing: Side | null = staff ? null : !user.teaches ? "artist" : !user.learns ? "learner" : null;
  const joining = missing !== null && wants === missing;
  const links = staff
    ? [{ href: "/admin", label: "Go to Admin" }, portal("learner")]
    : joining
      ? [join(missing), portal(side)]
      : missing
        ? [portal(side), yours(side)]
        : [portal(side), portal(side === "artist" ? "learner" : "artist")];
  return (
    <div>
      <h1 className="display display-2 mb-3 text-ink">{page === "signup" ? "You’re already signed up" : "You’re already logged in"}</h1>
      <p className="mb-8 text-body text-ink-2">
        You’re logged in as {user.display_name}, with {user.email}.
        {joining && (missing === "artist" ? " You can teach with this same account, without signing up again." : " You can learn with this same account, without signing up again.")}
      </p>
      {/* Stacked, full width: the column is 440-480px, too narrow for two pills side by side without their words wrapping. */}
      <div className="flex flex-col gap-3">
        {links.map((l, i) => (
          <Link key={l.href} href={l.href} className={`btn w-full whitespace-nowrap ${i === 0 ? "btn-primary" : "btn-secondary"}`}>
            {l.label}
          </Link>
        ))}
      </div>
      {missing && !joining && (
        <p className="mt-5 text-small text-ink-2">
          {missing === "artist" ? "Want to teach too? " : "Want to learn too? "}
          <Link href={join(missing).href} className="inline-flex min-h-11 items-center font-semibold text-berry underline underline-offset-4">
            {missing === "artist" ? "Teach with this account" : "Learn with this account"}
          </Link>
        </p>
      )}
      <form action={logout} className="mt-8 border-t border-line pt-6 text-small text-ink-2">
        Not {user.display_name}?{" "}
        <button className="inline-flex min-h-11 items-center font-semibold text-berry underline underline-offset-4">Log out</button>
      </form>
    </div>
  );
}
