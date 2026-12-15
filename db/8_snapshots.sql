-- Looks as they were bought, 2026-12-15 (the user: "follow [Etsy's] model so keep the listing editable including the
-- photos but if someone bought old version they have to commit to teaching that version"). Brings a database made before
-- this up to date (one made from 1_base.sql now has it). Safe to run again.

-- A look as it was at checkout: its title, its before and finished photos, its products and its price (lib/snapshots.ts).
-- A tutorial payment and a live booking each point at one; a look nobody changed between two checkouts shares it. The
-- photos it names are kept while it does, even after the artist changes the look's photos.
CREATE TABLE IF NOT EXISTS look_snapshots (
  id               text COLLATE "C" PRIMARY KEY,
  look_id          text COLLATE "C" NOT NULL,
  hash             text COLLATE "C" NOT NULL,
  title            text COLLATE "C" NOT NULL,
  kind             text COLLATE "C",
  difficulty       text COLLATE "C",
  style_tags       text COLLATE "C",
  photo_before     text COLLATE "C",
  photo_front      text COLLATE "C",
  video_file       text COLLATE "C",
  price_cents      bigint,
  live_minutes     bigint,
  live_price_cents bigint,
  products         text COLLATE "C" NOT NULL DEFAULT '[]',
  created_at       text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_look_snapshots_look ON look_snapshots (look_id, hash);
CREATE INDEX IF NOT EXISTS idx_look_snapshots_before ON look_snapshots (photo_before);
CREATE INDEX IF NOT EXISTS idx_look_snapshots_front ON look_snapshots (photo_front);

-- The version a tutorial was bought as, and the version a live session was booked as.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS snapshot_id text COLLATE "C";
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS snapshot_id text COLLATE "C";
