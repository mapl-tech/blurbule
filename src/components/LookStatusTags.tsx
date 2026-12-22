/**
 * Where a look stands, in a white tag on its photo's top-left corner (the user, 2026-12-20: "put the draft/published tag
 * like this and designed like this"), and when it goes if they chose not to renew it (Cancel renewal); trouble in red.
 * The same on the Looks page and the Live sessions page (the user, 2026-12-20: "align the artist live session page to
 * look same as well (individual box design and size)"). The photo's other corner is left for the Looks page's star.
 */
export type LookState = {
  status: string;
  removed_at: string | null;
  held_at: string | null;
  hidden_at: string | null;
  unpaid_at: string | null;
  renew_off_until: string | null;
};

const shortDayIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso));

/** The tags' words, in order, and which are trouble (red). */
function lookTags(look: LookState, tz: string): { text: string; trouble: boolean }[] {
  const off = !!(look.removed_at || look.held_at || look.hidden_at || look.unpaid_at);
  const state = look.removed_at
    ? "Taken down"
    : look.held_at
      ? "Off sale"
      : look.hidden_at
        ? "Hidden by our team"
        : look.unpaid_at
          ? "Hidden until paid"
          : look.status === "published"
            ? "Published"
            : "Draft";
  const tags = [{ text: state, trouble: off }];
  if (look.renew_off_until && !look.removed_at) tags.push({ text: `Deleted on ${shortDayIn(look.renew_off_until, tz)}`, trouble: true });
  return tags;
}

export function LookStatusTags({ look, tz }: { look: LookState; tz: string }) {
  return (
    <span className="absolute top-2 right-16 left-2 flex flex-wrap items-start gap-1.5">
      {lookTags(look, tz).map((t) => (
        <span key={t.text} className={`photo-tag static px-2 py-1 ${t.trouble ? "!text-danger" : ""}`}>
          {t.text}
        </span>
      ))}
    </span>
  );
}

/**
 * The same words for a screen reader, after the card's title: the tags sit in the photo's figure, whose words aren't part
 * of the card link's name (the 2026-12-20 accessibility check).
 */
export function LookStatusWords({ look, tz }: { look: LookState; tz: string }) {
  return <span className="sr-only">, {lookTags(look, tz).map((t) => t.text).join(", ")}</span>;
}
