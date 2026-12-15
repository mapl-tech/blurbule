-- Live sessions run until the look is finished (the user, 2026-12-15): past the booked end the call stays open while
-- either person is in it. Each one's browser checks in while they're in the room, so the site knows when both have
-- left. Brings a database made before this up to date (one made from 1_base.sql now has it). Safe to run again.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS expert_seen_at text COLLATE "C";
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS user_seen_at text COLLATE "C";
