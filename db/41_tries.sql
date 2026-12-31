-- 2026-12-31 (test copy). Tries: learners post how a look turned out on them, on the look's own page (the user,
-- 2026-12-30: "yes, build this"; "Should we start with Tries on look pages? -> yes"; posts are seen by "just members";
-- "adults only", which the Terms already ask of everyone). lib/tries.ts.
--
-- tries          one photo of the learner wearing the look, with a short note. Posted only by a learner who unlocked the
--                look (or had a live session of it). comments_off: other members can't comment (the artist can still
--                reply). hidden_at: our team hid it after a report (the site never hides anything by itself); restored
--                by clearing it. (No Artist's pick: removed before release, the user 2026-12-31.)
-- try_comments   short comments on a Try, the artist's replies among them (the comment's author is the look's artist).
-- try_hearts     one heart per member per Try.
-- try_reports    a member's report of a Try or a comment, for our team (Admin › Reports). status: 'open' until our team
--                decides: 'hidden' (they hid it), 'kept' (they left it up) or 'restored' (hidden, then put back).
-- member_blocks  someone blocked someone: neither sees the other's Tries or comments, nor can comment on the other's.
--
-- Photos are files of kind 'try_photo' (lib/files.ts): members only, never used for matching or face measurements.
-- Notices about Tries are kinds 'try_artist' (to the look's artist) and 'try_learner' (to the Try's poster), with the
-- Try they're about, so they go with it.
--
-- Additive only. Safe to run again.

ALTER TABLE files DROP CONSTRAINT IF EXISTS files_kind_check;
ALTER TABLE files ADD CONSTRAINT files_kind_check CHECK (kind IN ('bare_photo','look_photo','video','recording','try_photo'));

CREATE TABLE IF NOT EXISTS tries (
  id text COLLATE "C" PRIMARY KEY,
  look_id text COLLATE "C" NOT NULL REFERENCES looks (id) ON DELETE CASCADE,
  user_id text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  photo_file text COLLATE "C" NOT NULL,
  note text COLLATE "C" NOT NULL DEFAULT '',
  comments_off bigint NOT NULL DEFAULT 0,
  hidden_at text COLLATE "C",
  hidden_by text COLLATE "C" REFERENCES users (id) ON DELETE SET NULL,
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_tries_look ON tries (look_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tries_user ON tries (user_id, created_at);

CREATE TABLE IF NOT EXISTS try_comments (
  id text COLLATE "C" PRIMARY KEY,
  try_id text COLLATE "C" NOT NULL REFERENCES tries (id) ON DELETE CASCADE,
  user_id text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body text COLLATE "C" NOT NULL,
  hidden_at text COLLATE "C",
  hidden_by text COLLATE "C" REFERENCES users (id) ON DELETE SET NULL,
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_try_comments_try ON try_comments (try_id, created_at);
CREATE INDEX IF NOT EXISTS idx_try_comments_user ON try_comments (user_id);

CREATE TABLE IF NOT EXISTS try_hearts (
  try_id text COLLATE "C" NOT NULL REFERENCES tries (id) ON DELETE CASCADE,
  user_id text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (try_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_try_hearts_user ON try_hearts (user_id);

CREATE TABLE IF NOT EXISTS try_reports (
  id text COLLATE "C" PRIMARY KEY,
  reporter_id text COLLATE "C" REFERENCES users (id) ON DELETE SET NULL,
  try_id text COLLATE "C" NOT NULL REFERENCES tries (id) ON DELETE CASCADE,
  comment_id text COLLATE "C" REFERENCES try_comments (id) ON DELETE CASCADE,
  reason text COLLATE "C" NOT NULL CHECK (reason IN ('unkind','body','nudity','spam','not_the_look','other')),
  details text COLLATE "C" NOT NULL DEFAULT '',
  status text COLLATE "C" NOT NULL DEFAULT 'open' CHECK (status IN ('open','hidden','kept','restored')),
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  handled_at text COLLATE "C",
  handled_by text COLLATE "C" REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_try_reports_status ON try_reports (status, created_at);
CREATE INDEX IF NOT EXISTS idx_try_reports_reporter ON try_reports (reporter_id);

CREATE TABLE IF NOT EXISTS member_blocks (
  blocker_id text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  blocked_id text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_member_blocks_blocked ON member_blocks (blocked_id);

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS try_id text COLLATE "C";
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS fk_notifications_try_id;
ALTER TABLE notifications ADD CONSTRAINT fk_notifications_try_id FOREIGN KEY (try_id) REFERENCES tries (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('new_match','booking_new','booking_cancelled','booking_moved','look_verified','look_changes','booking_move_asked','booking_time_chosen','session_missed','booking_requested','booking_confirmed','booking_not_confirmed','move_requested','move_confirmed','move_not_confirmed','payout','look_video','moderation','session_reminder','learner_away','in_room','try_artist','try_learner'));

-- Screened words (the user, 2026-12-31: members who didn't unlock the look see "the artist comment and limited comments",
-- the limited set including buyers' comments "screened such that they are safe for viewing by non-paid people"; then
-- "filter the artist comments as well" and "keep the buyers note and filter as well").
-- lib/try-screen.ts reads each comment, and each Try's note, as it's saved, and again when the look's products change:
-- buyers_only / note_buyers_only = 1 when it names the look's products, a makeup brand, a step or a shade code, so only
-- people who unlocked the look, its artist and the Try's poster see it. team_buyers_only: our team's own call from
-- Admin › Reports (1 buyers only, 0 everyone, NULL the screen decides).
ALTER TABLE try_comments ADD COLUMN IF NOT EXISTS buyers_only bigint NOT NULL DEFAULT 0;
ALTER TABLE try_comments ADD COLUMN IF NOT EXISTS team_buyers_only bigint;
ALTER TABLE tries ADD COLUMN IF NOT EXISTS note_buyers_only bigint NOT NULL DEFAULT 0;
