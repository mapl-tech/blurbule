import { createSession } from "@/lib/auth";
import { appBody, appJson } from "@/lib/app-auth";
import { appPendingSignup, dropPendingSignup, finishPendingSignup } from "@/lib/google";
import { googleSignupSchema } from "@/lib/new-account";
import { saveHeardAbout } from "@/lib/heard-about-save";

/**
 * Finishing a sign-up with Apple in the iPhone app, for someone Apple didn't give a full name (lib/apple.ts): the app
 * asks for it on its "Almost there" screen and sends it with the secret it started with. The same rules and answers as
 * finishing one with Google (api/app/google/signup), then a sign-in key.
 */
export async function POST(req: Request) {
  const read = await appBody(req, 4096);
  if (!read.ok) return read.response;
  const b = read.body;
  const pending = await appPendingSignup(b.signup, b.verifier, "apple");
  if (!pending) return appJson({ error: "This sign-up has expired. Start again with Continue with Apple.", locked: true }, 410);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const parsed = googleSignupSchema.safeParse({
    firstName: text(b.firstName),
    lastName: text(b.lastName),
    timezone: typeof b.timezone === "string" ? b.timezone : undefined,
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    return appJson({ fieldErrors }, 422);
  }
  const id = await finishPendingSignup(pending, { ...parsed.data, newsletter: b.newsletter === true, fromApp: true });
  await dropPendingSignup(pending.token_hash, { cookie: false });
  // The "Almost there" screen asks "How did you hear about us?" too (optional), as the site's name step does.
  if (id) await saveHeardAbout(id, b.heardAbout, b.heardAboutOther);
  if (!id) return appJson({ error: "There’s already an account with this email address. Continue with Apple to open it.", locked: true }, 409);
  const { token, expires } = await createSession(id);
  return appJson({ token, expiresAt: expires.toISOString(), isNew: true });
}
