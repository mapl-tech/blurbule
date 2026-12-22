import { redirect } from "next/navigation";
import { after } from "next/server";
import { one } from "@/lib/db";
import { confirmEmail, newAddressLink, sendEmailChangedNotice } from "@/lib/account";

// The link in a confirmation email. Following it confirms the address, then shows the result on /verify-email. Mail
// apps that open links to check them only confirm what the inbox already proves. A move to a new address is different:
// it changes how they log in, so its link opens a page with a button (app/verify-email/use) and opening it changes
// nothing (the user, 2026-12-13). Its emails link there; ones sent before that page existed land here and go on there.
export async function GET(_req: Request, ctx: RouteContext<"/verify-email/[token]">) {
  const { token } = await ctx.params;
  if (await newAddressLink(token)) redirect(`/verify-email/use?token=${encodeURIComponent(token)}`);
  const result = await confirmEmail(token);
  if (result.ok && result.changedFrom) {
    const user = (await one<{ email: string; display_name: string }>("SELECT email, display_name FROM users WHERE id = ?", result.userId))!;
    const old = result.changedFrom;
    const confirmed = result.oldConfirmed !== false;
    after(() => sendEmailChangedNotice(old, user.email, user.display_name, confirmed));
  }
  redirect(`/verify-email?status=${result.ok ? (result.changedFrom ? "changed" : "confirmed") : result.reason}`);
}
