-- 2026-12-19 (test copy). A live session ends when either of them deliberately leaves (the user: "the call is open when
-- one person joins and ends when either deliberately leaves"): pressing Leave and choosing to end it, once the session
-- has started and the other person has been in the room or their minutes to join are over (lib/bookings.ts
-- endByLeaving). When (ended_at) and who (ended_by: 'artist' or 'learner'). A dropped connection isn't leaving. Safe to
-- run again.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS ended_at text COLLATE "C";
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS ended_by text COLLATE "C";
