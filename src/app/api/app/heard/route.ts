import { appBody, appJson, appUser } from "@/lib/app-auth";
import { run } from "@/lib/db";
import { HEARD_ABOUT, HEARD_OTHER_MAX, parseHeardAbout } from "@/lib/heard-about";

/**
 * The iPhone app's one-time "How did you hear about us?" card, for someone who signed up with Google or Apple without
 * the sign-up form (lib/heard-about-save.ts markHeardAsk): the site's own card (components/HeardAsk.tsx,
 * actions/heard-ask.ts) in the app. GET: its words and choices (the app's forms list the same). POST { heardAbout, heardAboutOther } saves the answer,
 * POST { skip: true } skips it; either way it's never asked again, here or on the site.
 */
// The words and choices are nobody's data: open, so the app's sign-up forms (signed out) can be checked against them.
export async function GET() {
  return appJson({
    heading: "One quick question",
    line: "We’ll only ask once.",
    label: "How did you hear about us?",
    optional: "(optional)",
    choose: "Choose one",
    choices: HEARD_ABOUT.map((h) => ({ value: h.key, label: h.label })),
    otherLabel: "Where? (optional)",
    otherMax: HEARD_OTHER_MAX,
    save: "Save",
    skip: "Skip",
  });
}

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again." }, 401);
  const read = await appBody(req, 1024);
  if (!read.ok) return read.response;
  const b = read.body;
  if (b.skip === true) {
    await run("UPDATE users SET heard_prompt = 'skipped' WHERE id = ? AND heard_prompt = 'due'", user.id);
    return appJson({ done: true });
  }
  const { heard, other } = parseHeardAbout(b.heardAbout, b.heardAboutOther);
  if (!heard) return appJson({ error: "Choose one first, or tap Skip." }, 400);
  await run(
    "UPDATE users SET heard_about = ?, heard_about_other = ?, heard_prompt = 'answered' WHERE id = ? AND heard_prompt = 'due'",
    heard,
    other,
    user.id,
  );
  return appJson({ done: true });
}
