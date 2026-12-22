-- 2026-12-20 (test copy). Which of the artist's looks was on their card in the deck when the learner saved or passed
-- them (the user, 2026-12-20: "it should be the with the photos the learner swiped on. The favorite is just shown first
-- in case the learner doesnt want to look through all the looks"): their Saved and Passed lists show that look while
-- it's on sale, else the artist's card look (lib/queries.ts pickedArtists). Null for a pick made without a deck card (the
-- heart on the artist's page) and for picks made before this. Safe to run again.
ALTER TABLE artist_picks ADD COLUMN IF NOT EXISTS look_id text COLLATE "C";
