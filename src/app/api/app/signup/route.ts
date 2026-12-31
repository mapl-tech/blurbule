import { after } from "next/server";
import { createSession } from "@/lib/auth";
import { appBody, appJson } from "@/lib/app-auth";
import { sendVerification } from "@/lib/account";
import { createPasswordAccount } from "@/lib/new-account";
import { siteOrigin } from "@/lib/site";
import { saveHeardAbout } from "@/lib/heard-about-save";

/**
 * Creating an account in the iPhone app: the sign-up form's own rules and answers (lib/new-account.ts), every problem at
 * once by field, then a sign-in key like the one logging in gives (api/app/session). The link to confirm the email
 * address goes out as it does from the site, once the answer has gone.
 */
export async function POST(req: Request) {
  const read = await appBody(req, 8192);
  if (!read.ok) return read.response;
  const b = read.body;
  const made = await createPasswordAccount({
    firstName: b.firstName,
    lastName: b.lastName,
    email: b.email,
    password: b.password,
    sides: Array.isArray(b.sides) ? b.sides : [],
    timezone: b.timezone,
    newsletter: b.newsletter === true,
  });
  if ("fieldErrors" in made) return appJson({ fieldErrors: made.fieldErrors }, 422);
  // "How did you hear about us?", when they answered (optional, lib/heard-about.ts), as on the site's form.
  await saveHeardAbout(made.id, b.heardAbout, b.heardAboutOther);
  const { token, expires } = await createSession(made.id);
  const origin = await siteOrigin();
  const person = { id: made.id, display_name: made.firstName, role: made.role, learns: made.learns };
  after(() => sendVerification(person, made.email, origin));
  return appJson({ token, expiresAt: expires.toISOString(), sides: made.sides });
}
