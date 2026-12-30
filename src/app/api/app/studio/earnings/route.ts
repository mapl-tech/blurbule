import { appJson, appUser } from "@/lib/app-auth";
import { APP_EARNINGS } from "@/lib/app-artist-words";
import { appFees, artistTabGate } from "@/lib/app-studio";
import { studioEarnings } from "@/lib/studio-earnings";
import { signedUsd, type FeeLine } from "@/components/FeeRows";

// The iPhone app's Earnings tab: what the artist has earned and where each sale's share stands, as the site's
// /studio/earnings (lib/studio-earnings.ts), in the same words but shorter lines under its headings
// (lib/app-artist-words.ts), every amount already written out. Outside the US, what
// they owe is only said to come off their future earnings (lib/app-studio.ts appFees).

/** A fee line with its amount written: "−$4.50", or words in its place. */
const line = (l: FeeLine) => ({ label: l.label, note: l.note ?? null, amount: l.text ?? signedUsd(l.cents ?? 0), total: !!l.total });

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your earnings." }, 401);
  const gate = await artistTabGate(user, "earnings");
  if (gate) return gate;
  const e = await studioEarnings(user, appFees(req));
  return appJson({
    kind: "earnings",
    title: "Your earnings",
    intro: APP_EARNINGS.intro,
    owed: e.owed ? { strong: `You owe Blurbule ${e.owed.amount}.`, text: e.owed.text, link: e.owed.link } : null,
    stats: { label: "Your earnings in figures", items: e.stats.map((s) => ({ label: s.label, value: s.value, note: s.note ?? null, warn: s.warn, href: s.href ?? null })) },
    where: { title: "Where your earnings go", ...e.where },
    sales: {
      title: "Your sales",
      intro: APP_EARNINGS.salesIntro,
      empty: {
        text: APP_EARNINGS.noSales,
        link: { label: APP_EARNINGS.noSalesLink, href: "/studio/looks" },
      },
      footer: e.salesFooter,
      rows: e.sales.map((s) => ({
        id: s.id,
        date: s.date,
        name: s.name,
        about: s.about,
        chip: s.chip,
        words: s.words || null,
        share: s.share,
        shareLines: { title: "Your share", lines: s.shareLines.map(line) },
        payout: s.payoutLines.length || s.payoutNote ? { title: "Your payout", lines: s.payoutLines.map(line), note: s.payoutNote || null } : null,
        charged: s.charged.length ? { title: "Charged to you", lines: s.charged.map(line), note: s.chargedNote } : null,
        order: s.order,
        open: s.open,
      })),
    },
    history: {
      title: "History",
      intro: APP_EARNINGS.historyIntro,
      empty: "Nothing yet. Every payout, card payment and fee shows up here.",
      footer: e.historyFooter,
      rows: e.history.map((r) =>
        r.kind === "payout"
          ? {
              kind: "payout",
              id: r.key,
              date: r.date,
              type: { text: "Payout", tone: "done" },
              memo: r.memo,
              chip: r.chip,
              amount: r.amount,
              red: false,
              detail: { title: "This payout", lines: r.lines.map(line), note: r.covered.length ? `For ${r.covered.join("; ")}.` : null },
              look: null,
              order: null,
            }
          : { kind: "line", id: r.key, date: r.date, type: r.type, memo: r.memo, chip: null, amount: r.amount, red: r.red, detail: null, look: r.look ? `“${r.look}”` : null, order: r.order },
      ),
    },
    ask: { before: "A question about a payout?", link: "Ask us", href: "/contact?topic=payout&from=/studio/earnings" },
  });
}
