// Netlify's timer for the site's scheduled jobs (src/lib/scheduled.ts): every 5 minutes it opens /api/cron with the
// secret, and the site does the rest: bookings and payments, the clean-up, the blog's round-up and the newsletter.
// Netlify runs it for the published site only, and gives it 30 seconds; the jobs stop starting new work after 20.

/** What this function needs of Netlify's context: the site's main address, when SITE_URL isn't set. */
type Context = { site?: { url?: string } };

export default async (_request: Request, context: Context) => {
  const site = process.env.SITE_URL || context.site?.url;
  const secret = process.env.CRON_SECRET;
  if (!site || !secret) {
    console.error("[scheduled jobs] Set SITE_URL and CRON_SECRET in Netlify, so the timer can open /api/cron.");
    return;
  }
  try {
    const res = await fetch(new URL("/api/cron", site), {
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(28_000),
    });
    if (res.ok) console.log("[scheduled jobs]", JSON.stringify(await res.json()));
    else console.error(`[scheduled jobs] /api/cron answered ${res.status}.`);
  } catch (err) {
    console.error("[scheduled jobs] Couldn't reach /api/cron.", err);
  }
};

export const config = { schedule: "*/5 * * * *" };
