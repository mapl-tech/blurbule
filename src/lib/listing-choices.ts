import type { ListingChoice } from "@/components/admin/PersonActions";

/**
 * Removing a tutorial for everyone and refunding every buyer, for a legal reason such as a valid copyright complaint
 * (lib/legal-removal.ts): offered while someone can watch it, or a sale of it has money to give back. Kept out of the
 * client component the form is, so the admin pages, which run on the server, can read it.
 */
export const REMOVE_FOR_EVERYONE: ListingChoice = { value: "removeall", label: "Remove for everyone and refund (legal)" };
