import type { ReactNode } from "react";
import { canonicalZone, zoneChoices, zoneLabel } from "@/lib/zones";
import { ZoneFirstForm } from "./ZoneFirstForm";

/**
 * The time zone, chosen first, every time, before someone picks a time or says when they're free (the user, 2026-12-12:
 * "so it doesn't become an excuse later"). What follows stays closed until they confirm it (ZoneFirstForm).
 *
 * The named zones are worked out here, on the server, and sent as they are: a browser's time-zone data can be newer or
 * older than the server's (in December 2026 Chrome had Cuba an hour ahead of Node), and the list drawn in the page must be
 * the one the server drew, or React redraws the whole form. The server's offsets are the ones bookings use.
 */
export function ZoneFirst(props: { current: string; confirmedBefore: boolean; before: string; children: ReactNode }) {
  return <ZoneFirstForm {...props} named={zoneChoices().named} currentLabel={zoneLabel(canonicalZone(props.current))} />;
}
