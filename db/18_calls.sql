-- 2026-12-18 (the user's Cloudflare guide, 2026-12-17: "RealtimeKit 1:1 calls, recording with consent"; calls for booked
-- sessions only). Live sessions run on Cloudflare RealtimeKit (lib/realtime.ts), and Cloudflare records them in its
-- cloud instead of the artist's browser; each recording is then copied into our own storage (lib/call-recordings.ts).
-- Brings a database made before this up to date (one made from 1_base.sql and 2_constraints.sql now has it). Safe to
-- run again.

-- The session's meeting on RealtimeKit, made when the first of them opens the room, and each person's pass to it (a
-- participant token: asking Cloudflare for a new one cancels the old, so the one given is kept and given again).
-- call_recording_claim_at stops two starts of the recording at once (two tabs, or a double tap).
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS call_meeting_id text COLLATE "C";
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS call_artist_pass text;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS call_learner_pass text;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS call_recording_claim_at text COLLATE "C";

-- One row for each recording Cloudflare makes of a session. status is Cloudflare's while it has it (INVOKED, RECORDING,
-- PAUSED, UPLOADING, UPLOADED, ERRORED), then ours: copied (in our storage, as file_id) or lost (Cloudflare no longer
-- has it, or it never recorded anything). The copy goes in pieces, a few each time the scheduled jobs run, into
-- copy_key through the multipart upload copy_upload_id.
CREATE TABLE IF NOT EXISTS call_recordings (
  id text COLLATE "C" PRIMARY KEY,
  booking_id text COLLATE "C" NOT NULL,
  status text COLLATE "C" NOT NULL,
  seconds double precision,
  size bigint,
  started_at text COLLATE "C",
  stopped_at text COLLATE "C",
  checked_at text COLLATE "C",
  file_id text COLLATE "C",
  copy_key text COLLATE "C",
  copy_upload_id text COLLATE "C",
  copy_attempts bigint NOT NULL DEFAULT 0,
  copy_after text COLLATE "C",
  error text,
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
ALTER TABLE call_recordings DROP CONSTRAINT IF EXISTS fk_call_recordings_booking_id;
ALTER TABLE call_recordings ADD CONSTRAINT fk_call_recordings_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX IF NOT EXISTS call_recordings_by_booking ON call_recordings (booking_id, created_at);
CREATE INDEX IF NOT EXISTS call_recordings_open ON call_recordings (status) WHERE status NOT IN ('copied','lost');

-- "When one is in the room, the other gets a 'Nia is in the room – join now' notice instead of a ringing call" (the user,
-- 2026-12-17): a notice of its own kind.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('new_match','booking_new','booking_cancelled','booking_moved','look_verified','look_changes','booking_move_asked','booking_time_chosen','session_missed','booking_requested','booking_confirmed','booking_not_confirmed','move_requested','move_confirmed','move_not_confirmed','payout','look_video','moderation','session_reminder','learner_away','in_room'));
