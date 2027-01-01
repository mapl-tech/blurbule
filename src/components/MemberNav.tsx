"use client";

import Link from "next/link";
import type { Side } from "@/lib/sides";
import { useSide } from "@/components/useSide";

/** A member's portal, as the website's header leads there: its name and where it starts. */
export type PortalDoor = { home: string; title: string };
type Props = { doors: Partial<Record<Side, PortalDoor>>; initial: Side; both: boolean };

/**
 * The way into the member's portal from the website's pages (SiteHeader), named for it ("Learner portal", "Artist
 * portal"). Someone who learns and teaches has two, and it follows the one they used last.
 */
export function PortalDoorLink({ doors, initial, both, className }: Props & { className: string }) {
  const { home, title } = doors[useSide(initial, both)] ?? doors[initial]!;
  return (
    <Link href={home} className={className}>
      {title}
    </Link>
  );
}
