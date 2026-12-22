-- 2026-12-19 (test copy). A session recorded in parts (the artist pressed Start recording again after a Stop, or after
-- either of them dropped out) gets its parts joined into one video once it's over (the user: "everytime the call
-- reconnects after disconnecting (will be one stitched video)"). The video worker (worker/video-worker.ts claimJoin)
-- claims a session to join until recording_join_until, and gives up after 3 tries (recording_join_attempts): the parts
-- then stay as they are, one after the other on the session page. Safe to run again.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS recording_join_until text COLLATE "C";
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS recording_join_attempts bigint NOT NULL DEFAULT 0;
