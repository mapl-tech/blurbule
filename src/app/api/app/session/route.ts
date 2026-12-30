import { createSession } from "@/lib/auth";
import { appJson, APP_HEADERS, endAppSession } from "@/lib/app-auth";
import { googleConfigured } from "@/lib/google";
import { noMatchText, passwordLogin } from "@/lib/login";

// The iPhone app's login and logout (lib/app-auth.ts). Logging in checks the password exactly as the site's login form
// does (lib/login.ts: the same limits on wrong tries, the same answers), then answers with a new sign-in key.

/** The most a login request may be: an email and a password are far smaller. */
const MAX_BODY = 4096;

export async function POST(req: Request) {
  const text = await req.text();
  if (text.length > MAX_BODY) return appJson({ error: "That request was too large." }, 413);
  let body: { email?: unknown; password?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return appJson({ error: "Enter your email and password." }, 400);
  }
  const email = typeof body?.email === "string" ? body.email : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email.trim() || !password) return appJson({ error: "Enter your email and password." }, 400);
  // As on the site's login page: the app's login screen has Continue with Google above the form too.
  // The app's login always offers Continue with Apple, and Continue with Google when it's set up.
  const noMatch = noMatchText({ apple: true, google: googleConfigured() });
  const result = await passwordLogin(email, password, noMatch);
  if (!result.ok) return appJson({ error: result.error, ...(result.locked ? { locked: true } : {}) }, result.locked ? 429 : 401);
  const { token, expires } = await createSession(result.user.id);
  return appJson({ token, expiresAt: expires.toISOString() });
}

/** Logs the app out: its key is deleted, so it can't be used again. Answers the same whether or not it was valid. */
export async function DELETE() {
  await endAppSession();
  return new Response(null, { status: 204, headers: APP_HEADERS });
}
