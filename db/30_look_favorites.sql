-- 2026-12-20 (test copy). The looks a learner favourites (the user, 2026-12-20: "i want the learners to be able to look
-- through artist looks and favorite ones they like so when they go on the artist page they can see which ones they like
-- (it stands out)"): a heart on each look on the deck card, the artist's page and the look's own page
-- (actions/favorites.ts), and on the artist's page their favourites stand out. Only looks on sale can be favourited, never
-- the learner's own. Artists aren't told. Safe to run again.
CREATE TABLE IF NOT EXISTS look_favorites (
  user_id    text COLLATE "C" NOT NULL,
  look_id    text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, look_id)
);
CREATE INDEX IF NOT EXISTS idx_look_favorites_look ON look_favorites (look_id);
