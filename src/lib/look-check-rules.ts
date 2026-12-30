// Our team's check of a tutorial (the user, 2026-12-17: the look verification, at $2.50, then "change the verification
// check cost from $2.50 to $1.99"): the price, shared by the studio, the About page and the card agreement (lib/legal.ts).
// The terms (content/terms.md) and the FAQ (lib/faq.ts) say $2.59 in words: change them with it. How it's charged
// and decided is in lib/look-checks.ts.

/** What a check costs an artist, in US cents, before GST/HST and the card fee. Checking it again after changes is free. */
export const CHECK_CENTS = 259; // $1.99 with 30% added (the user, 2026-12-24: "anything bought has 30% added on to it")
