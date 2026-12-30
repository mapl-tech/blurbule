import { appJson, appUser } from "@/lib/app-auth";
import { resendVerification } from "@/app/actions/account";

// "Send the link again" in the iPhone app: the site's own action (actions/account.ts resendVerification), which sends
// the email-confirmation link at most 3 times an hour and answers in the site's words.

export async function POST() {
  if (!(await appUser())) return appJson({ error: "Log in again to get a new link." }, 401);
  const state = await resendVerification(undefined);
  return state?.error ? appJson({ error: state.error }, 429) : appJson({ ok: state?.ok ?? "Sent." });
}
