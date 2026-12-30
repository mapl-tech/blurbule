import "server-only";
import { all } from "@/lib/db";

/**
 * The looks an artist teaches live, drafts too, published first, cheapest first: on the site's Live sessions page
 * (components/LiveLooks.tsx) and the iPhone app's (api/app/sessions?side=artist).
 */
export async function liveLooksOf(artistId: string) {
  return all<{
    id: string; title: string; status: string; held_at: string | null; hidden_at: string | null; unpaid_at: string | null;
    renew_off_until: string | null; live_minutes: number | null; live_price_cents: number | null; photo_front: string | null;
  }>(
    `SELECT id, title, status, held_at, hidden_at, unpaid_at, renew_off_until, live_minutes, live_price_cents, photo_front FROM looks
      WHERE expert_id = ? AND sell_live = 1 AND removed_at IS NULL AND left_at IS NULL AND deleted_at IS NULL
      ORDER BY status = 'published' DESC, live_price_cents`,
    artistId,
  );
}

/** The words of the site's "Looks you teach live" (LiveLooks.tsx). */
export const LIVE_LOOKS = {
  title: "Looks you teach live",
  intro: "Each has its own length and price. Open a look to change them.",
  /** With none: "None yet. Open a look, tick **Live session** and set its length and price." */
  none: { before: "None yet. Open a look, tick ", strong: "Live session", after: " and set its length and price." },
  button: "All your looks",
};

/** What a live look's card says under its title, before its length and price are set. */
export const NO_LIVE_LENGTH = "Length and price not set yet";
