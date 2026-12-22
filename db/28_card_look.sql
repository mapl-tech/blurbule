-- 2026-12-20 (test copy). The full look an artist picks for their card in learners' decks, the one they star on their
-- Looks page (the user, 2026-12-20: "the artist will get to pick which look (full look) they want displayed for the card
-- deck for learners to see and the look gets a corresponding favorite/star bage"). Null until they pick one: their card
-- then shows a Verified full look first, else their newest (lib/queries.ts CARD_LOOK_ORDER). An id that no longer names a
-- published full look of theirs (taken off sale, changed to a smaller look, deleted) is passed over, and counts again if
-- the look is put back. Safe to run again.
ALTER TABLE expert_profiles ADD COLUMN IF NOT EXISTS card_look_id text COLLATE "C";
