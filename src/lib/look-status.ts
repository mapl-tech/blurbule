// Where a look stands, as the tags on its photo say it (components/LookStatusTags.tsx) on the site's Looks and Live
// sessions pages, and as the iPhone app's look cards say it (api/app/studio/looks, api/app/sessions).

export type LookState = {
  status: string;
  removed_at: string | null;
  held_at: string | null;
  hidden_at: string | null;
  unpaid_at: string | null;
  renew_off_until: string | null;
  /**
   * Their card doesn't work (none saved, or expired), so a published look waits for it before learners see it (the user,
   * 2026-12-31: "the card is associated with the artist not the look"; card-sql.LISTED). Left out where it isn't known.
   */
  waiting_card?: boolean | number | null;
};

const shortDayIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso));

/**
 * The tags' words, in order, and which are trouble (red). `card`: whether the card on file may be mentioned (the app
 * outside the US and Canada may not, studio-overview.showsCard). `paying`: whether paying our fees on the site may be mentioned;
 * the iPhone app outside the US may not, Canada included (studio-overview.showsPaying), so a look hidden until its
 * monthly charge is paid is just "Hidden" there.
 */
export function lookTags(look: LookState, tz: string, paying = true, card = true): { text: string; trouble: boolean }[] {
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
            ? look.waiting_card
              ? card
                ? "Waiting for your card"
                : "Not on sale yet"
              : "Published"
            : "Draft";
  // Waiting for the card is trouble too: learners can't see the look meanwhile.
  const tags = [{ text: state, trouble: off || (look.status === "published" && !!look.waiting_card && !off) }];
  if (look.renew_off_until && !look.removed_at) tags.push({ text: `Deleted on ${shortDayIn(look.renew_off_until, tz)}`, trouble: true });
  return tags;
}
