import { redirect } from "next/navigation";
import { after } from "next/server";
import { one } from "@/lib/db";
import { confirmEmail, sendEmailChangedNotice } from "@/lib/account";

// The link in a confirmation email. Following it confirms the address (or moves the account to a new one), then shows
// the result on /verify-email. Mail apps that open links to check them only confirm what the inbox already proves.
export async function GET(_req: Request, ctx: RouteContext<"/verify-email/[token]">) {
  const { token } = await ctx.params;
  const result = await confirmEmail(token);
  if (result.ok && result.changedFrom) {
    const user = (await one<{ email: string; display_name: string }>("SELECT email, display_name FROM users WHERE id = ?", result.userId))!;
    const old = result.changedFrom;
    after(() => sendEmailChangedNotice(old, user.email, user.display_name));
  }
  redirect(`/verify-email?status=${result.ok ? (result.changedFrom ? "changed" : "confirmed") : result.reason}`);
}
