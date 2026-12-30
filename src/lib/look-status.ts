// Where a look stands, as the tags on its photo say it (components/LookStatusTags.tsx) on the site's Looks and Live
// sessions pages, and as the iPhone app's look cards say it (api/app/studio/looks, api/app/sessions).

export type LookState = {
  status: string;
  removed_at: string | null;
  held_at: string | null;
  hidden_at: string | null;
  unpaid_at: string | null;
  renew_off_until: string | null;
};

const shortDayIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso));

/**
 * The tags' words, in order, and which are trouble (red). `paying`: whether paying our fees on the site may be mentioned;
 * the iPhone app outside the US may not, Canada included (studio-overview.showsPaying), so a look hidden until its
 * monthly charge is paid is just "Hidden" there.
 */
export function lookTags(look: LookState, tz: string, paying = true): { text: string; trouble: boolean }[] {
  const off = !!(look.removed_at || look.held_at || look.hidden_at || look.unpaid_at);
  const state = look.removed_at
    ? "Taken down"
    : look.held_at
      ? "Off sale"
      : look.hidden_at
        ? "Hidden by our team"
        : look.unpaid_at
          ? paying
            ? "Hidden until paid"
            : "Hidden"
          : look.status === "published"
            ? "Published"
            : "Draft";
  const tags = [{ text: state, trouble: off }];
  if (look.renew_off_until && !look.removed_at) tags.push({ text: `Deleted on ${shortDayIn(look.renew_off_until, tz)}`, trouble: true });
  return tags;
}
