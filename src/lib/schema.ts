// SQLite schema. Kept import-free so the seed script can load it directly with Node.
// Money is always stored in integer US cents.

export const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL, -- full name, first then last: seen only by the person and admins
  first_name    TEXT NOT NULL DEFAULT '',
  last_name     TEXT NOT NULL DEFAULT '',
  display_name  TEXT NOT NULL DEFAULT '', -- always the first name: all anyone else sees (lib/names.ts)
  role          TEXT NOT NULL CHECK (role IN ('learner','expert','admin')),
  timezone      TEXT NOT NULL DEFAULT 'UTC',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  email_verified_at TEXT, -- when they followed the link sent to their email; paying waits for it
  last_seen_at  TEXT,     -- the last day they used Blurbule signed in: face data goes after 2 years without a visit
  terms_accepted_at TEXT, -- when they agreed to the Terms of Service, at sign-up (lib/legal.ts has the version)
  -- One account can learn and teach, with a portal for each: when they joined each side, null for a side they're not on.
  learner_since TEXT,
  artist_since  TEXT,
  -- When they deleted a profile, or the whole account (lib/profile-delete.ts), for our team's People page.
  learner_left_at TEXT,
  artist_left_at  TEXT,
  deleted_at      TEXT,
  -- Suspended by our team (the user, 2026-12-12): they can sign in and watch what they bought, but can't buy, book or
  -- sell. An artist is hidden from learners too; suspend_hid says the suspension hid them, so lifting it shows them again.
  suspended_at    TEXT,
  suspended_note  TEXT,
  suspend_hid     INTEGER NOT NULL DEFAULT 0
);

-- Links sent by email, to confirm an address or reset a password. Only a hash of the token in the link is kept, so
-- the table can't be used to make working links. A link works once, until it expires.
CREATE TABLE IF NOT EXISTS email_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  email      TEXT NOT NULL,  -- the address it went to: confirming it makes that the account's email
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id, purpose);

-- Big changes waiting for the link emailed to the account's address (lib/confirmations.ts): deleting the account or a
-- profile, saving payout details, deleting face data, moving to a new email address. Only a hash of the link's token is
-- kept; what to change is sealed (lib/sealed.ts) and wiped once it's done.
CREATE TABLE IF NOT EXISTS confirmations (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('delete','payout','face','email')),
  details    TEXT NOT NULL DEFAULT '',  -- sealed JSON: which profile, the new account's details, the new address
  email      TEXT NOT NULL,             -- where the link went
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_confirmations_user ON confirmations(user_id, kind);

-- Recent tries at something that's limited, such as logging in or asking for a reset link, so guessing is slowed down.
CREATE TABLE IF NOT EXISTS attempts (
  key        TEXT NOT NULL,  -- what was tried and by whom, e.g. "login:ada@example.com" or "login-ip:203.0.113.9"
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_attempts ON attempts(key, created_at);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- Signing in with Google (the user, 2026-12-11), beside email and password: one row per Google account linked to an
-- account. The subject is Google's own ID for the person, which never changes; the email is that Google account's address
-- when it was last used, shown on the account page. Someone who signed up with Google has no password until they choose
-- one: their password_hash is 'none' (lib/auth.ts).
CREATE TABLE IF NOT EXISTS sign_in_links (
  provider     TEXT NOT NULL CHECK (provider IN ('google')),
  subject      TEXT NOT NULL,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email        TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT,
  PRIMARY KEY (provider, subject),
  UNIQUE (provider, user_id)  -- one Google account per Blurbule account
);

-- A trip to Google and back (lib/google.ts). The random state sent with it is kept hashed, its value in the mmu_google
-- cookie; the PKCE verifier and the nonce prove the answer belongs to this trip. Used once, and gone after 10 minutes.
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash    TEXT PRIMARY KEY,
  provider      TEXT NOT NULL,
  intent        TEXT NOT NULL CHECK (intent IN ('signin','link','confirm')),
  user_id       TEXT REFERENCES users(id) ON DELETE CASCADE, -- who is connecting Google or confirming it's them
  code_verifier TEXT NOT NULL,
  nonce         TEXT NOT NULL,
  redirect_uri  TEXT NOT NULL,                  -- the exact address Google sends them back to
  from_page     TEXT NOT NULL DEFAULT 'login',  -- login, signup or account: where a problem is shown
  next          TEXT,                           -- a path on this site to go on to
  sides         TEXT,                           -- signing up: 'learner', 'artist' or 'learner,artist'
  shades        TEXT,                           -- signing up: shades from the skin tone finder, as depth=5&depth=6
  expires_at    TEXT NOT NULL
);

-- Someone new back from Google, finishing signing up on /signup/google: who Google says they are, until they confirm
-- their name and what they're here to do. Its token is in the mmu_google_signup cookie, kept hashed here. Gone after 30
-- minutes.
CREATE TABLE IF NOT EXISTS oauth_signups (
  token_hash TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  email      TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name  TEXT NOT NULL DEFAULT '',
  next       TEXT,
  sides      TEXT,
  shades     TEXT,
  expires_at TEXT NOT NULL
);

-- Every uploaded file. Bytes live under /storage, never in /public, so access is always checked.
CREATE TABLE IF NOT EXISTS files (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('bare_photo','look_photo','video','recording')),
  path       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Skin tone + facial features, for learners and experts alike, private: the photo is only for matching and nobody else
-- sees it (an artist's looks carry their own before photos). Someone who learns and teaches has a row for each side
-- with the same photo and answers (one photo per person, 2026-12-14), each with when that use was agreed to.
CREATE TABLE IF NOT EXISTS face_profiles (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  side          TEXT NOT NULL DEFAULT 'learner' CHECK (side IN ('learner','artist')),
  skin_depth    INTEGER NOT NULL CHECK (skin_depth BETWEEN 1 AND 10), -- 1 Fair … 10 Very deep: SKIN_DEPTHS in lib/face.ts
  skin_depth_2  INTEGER CHECK (skin_depth_2 BETWEEN 2 AND 10), -- the next step too, for someone between two (see migrate)
  undertone     TEXT NOT NULL CHECK (undertone IN ('warm','cool','neutral','olive','unsure')), -- 'unsure': "Not sure" (lib/face.ts)
  skin_type     TEXT CHECK (skin_type IN ('normal','dry','oily','combination')), -- null: not sure yet (lib/skin-types.ts)
  skin_sensitive INTEGER NOT NULL DEFAULT 0 CHECK (skin_sensitive IN (0,1)),
  features      TEXT NOT NULL,          -- JSON: confirmed feature labels
  detected      TEXT,                   -- JSON: what the scan suggested, before the person edited it
  measurements  TEXT,                   -- JSON: numeric ratios from the front photo
  photo_front   TEXT REFERENCES files(id) ON DELETE SET NULL,
  photo_left    TEXT REFERENCES files(id) ON DELETE SET NULL,
  photo_right   TEXT REFERENCES files(id) ON DELETE SET NULL,
  consent_at    TEXT NOT NULL,
  consent_version TEXT,                 -- the wording of the face-scan consent they agreed to (lib/legal.ts)
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, side)
);

CREATE TABLE IF NOT EXISTS expert_profiles (
  user_id             TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bio                 TEXT NOT NULL DEFAULT '',
  years_experience    INTEGER NOT NULL DEFAULT 0,
  specialties         TEXT NOT NULL DEFAULT '[]',   -- JSON array of style tags
  verified            INTEGER NOT NULL DEFAULT 0,
  verified_at         TEXT,
  live_enabled        INTEGER NOT NULL DEFAULT 0,
  live_minutes        INTEGER,
  live_price_cents    INTEGER,
  recording_consent_at TEXT,
  payout_country      TEXT,
  -- How they're paid (the Payouts page). Through Stripe: 'pending' until they finish Stripe's form, 'restricted' while
  -- Stripe needs more from them, 'connected' once Stripe can pay them (payouts.syncPayoutAccount). Where Stripe can't
  -- pay out: 'unsupported' until they give a PayPal address, then 'paypal', and our team pays them by hand.
  payout_status       TEXT NOT NULL DEFAULT 'none' CHECK (payout_status IN ('none','connected','unsupported','pending','restricted','paypal')),
  stripe_account_id   TEXT,
  paypal_email        TEXT,
  payout_bank         TEXT,     -- what Stripe pays into, as they'd recognise it: "Barclays •••• 4242"
  payout_due          TEXT,     -- what Stripe still needs from them: its requirement codes, as JSON
  payout_synced_at    TEXT,     -- when the account was last read from Stripe
  -- When they agreed that a deduction can be taken right away through Stripe (a required tick box when turning live
  -- sessions on, the user's choice, 2026-12-11), and the version of the words they agreed to (legal.DEBIT_CONSENT_VERSION).
  debit_consent_at    TEXT,
  debit_consent_version TEXT,
  -- Hidden from learners (no matches, profile, sales or new bookings) since they missed a session, until our team shows
  -- them again. Their booked sessions still go ahead and buyers keep their tutorials (the user, 2026-12-11).
  hidden_at           TEXT,
  hidden_booking_id   TEXT,  -- the session they missed
  hidden_note         TEXT,  -- or, when our team hid them after a report, what they were told (lib/moderation.ts)
  -- They deleted their artist profile (lib/profile-delete.ts): the row stays, emptied and hidden, so the looks buyers
  -- kept still show who made them. Cleared if they start teaching again.
  left_at             TEXT
);

CREATE TABLE IF NOT EXISTS looks (
  id            TEXT PRIMARY KEY,
  expert_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  summary       TEXT NOT NULL DEFAULT '',
  style_tags    TEXT NOT NULL DEFAULT '[]',
  difficulty    TEXT NOT NULL DEFAULT 'beginner' CHECK (difficulty IN ('beginner','intermediate','advanced')),
  price_cents   INTEGER NOT NULL DEFAULT 0,
  -- The artist's bare face, taken for this look: the "before" learners see beside the finished photo (photo_front).
  -- Never the face profile photo, which is private.
  photo_before  TEXT REFERENCES files(id) ON DELETE SET NULL,
  photo_front   TEXT REFERENCES files(id) ON DELETE SET NULL,
  -- Angle photos from before 2026-12-12: no longer asked for or shown (looks are a before and a finished photo).
  photo_left    TEXT REFERENCES files(id) ON DELETE SET NULL,
  photo_right   TEXT REFERENCES files(id) ON DELETE SET NULL,
  video_file    TEXT REFERENCES files(id) ON DELETE SET NULL,
  -- How it's taught (the user, 2026-12-12): as a video tutorial (price_cents), live (its own length and price), or both.
  sell_tutorial INTEGER NOT NULL DEFAULT 1,
  sell_live     INTEGER NOT NULL DEFAULT 0,
  live_minutes  INTEGER,
  live_price_cents INTEGER,
  video_seconds INTEGER CHECK (video_seconds > 0),  -- the video's length, as the artist's browser read it
  -- The artist's checked transcript of the video, as JSON: { "video": the video file it was made from,
  -- "lines": [{ "start": seconds, "end": seconds, "text": "..." }] }. Learners see it only while it matches the video.
  transcript    TEXT,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  published_at  TEXT,
  -- What the look covers: the whole face, or one part, like a lip combo (LOOK_KINDS in lib/look-kinds.ts).
  kind          TEXT NOT NULL DEFAULT 'full' CHECK (kind IN ('full','eyes','lips','brows','base','cheeks')),
  -- Our team's check that the video shows the complete look with every product listed: waiting to be looked at,
  -- verified, or sent back with a note saying what's missing. Changing the video or the products sends it back.
  review_status TEXT NOT NULL DEFAULT 'waiting' CHECK (review_status IN ('waiting','verified','changes')),
  review_note   TEXT,
  reviewed_at   TEXT,
  -- Taken down by our team after a report (lib/moderation.ts): no longer on show or for sale, and its artist can't
  -- publish it again. Learners who bought it keep it (the user, 2026-12-11). The note is what its artist was told.
  removed_at    TEXT,
  removed_note  TEXT,
  -- Off sale until it's fixed (lib/look-hold.ts; the user, 2026-12-12): not in English, or its sound or picture isn't
  -- good enough. A draft meanwhile, with our team's note in review_note; buyers keep it. Back on sale once our team has
  -- checked the artist's fix.
  held_at       TEXT,
  -- Its artist deleted their artist profile (lib/profile-delete.ts): off sale for good and gone from their studio, kept
  -- only for the learners who bought it (the user, 2026-12-12: buyers keep watching). Unsold looks are deleted instead.
  left_at       TEXT,
  -- Hidden by our team (an unpaid listing, say), with the note its artist was sent: off sale until our team shows it again.
  hidden_at     TEXT,
  hidden_note   TEXT
);

-- Where each step starts in a look's video, like chapters on a video site. Ordered by start time.
CREATE TABLE IF NOT EXISTS look_chapters (
  id        TEXT PRIMARY KEY,
  look_id   TEXT NOT NULL REFERENCES looks(id) ON DELETE CASCADE,
  start_sec INTEGER NOT NULL CHECK (start_sec >= 0),
  title     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS look_products (
  id             TEXT PRIMARY KEY,
  look_id        TEXT NOT NULL REFERENCES looks(id) ON DELETE CASCADE,
  chapter_id     TEXT REFERENCES look_chapters(id) ON DELETE SET NULL,  -- the step it's used in, if the artist said
  category       TEXT NOT NULL,
  brand          TEXT NOT NULL,
  name           TEXT NOT NULL,
  shade          TEXT NOT NULL DEFAULT '',
  shade_hex      TEXT,                   -- optional swatch colour the expert picked, #rrggbb
  submitted_url  TEXT NOT NULL,          -- what the expert pasted
  clean_url      TEXT,                   -- with every affiliate/tracking parameter removed
  affiliate_url  TEXT,                   -- clean_url + the platform's affiliate code
  retailer       TEXT,
  verify_status  TEXT NOT NULL DEFAULT 'pending'
                 CHECK (verify_status IN ('pending','verified','mismatch','not_found','unreachable','rejected')),
  verify_detail  TEXT,
  page_title     TEXT,
  checked_at     TEXT,
  -- When the artist added it (the admin Affiliates page's first and last added). Databases from before 2026-12-13 got
  -- it later: a trigger stamps new links there, and older links have their tutorial's start (db.ts).
  created_at     TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One row per checkout attempt. Fee split is frozen at creation time.
CREATE TABLE IF NOT EXISTS payments (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  expert_id         TEXT NOT NULL REFERENCES users(id),
  -- 'settle': an artist paying what they owe Blurbule (deductions) by card, Stripe's fee added, so they can delete their
  -- artist profile (the user, 2026-12-12). They're both the payer and the artist, and ref_id is their own id.
  kind              TEXT NOT NULL CHECK (kind IN ('video','live','settle')),
  ref_id            TEXT NOT NULL,       -- look id or booking id
  price_cents       INTEGER NOT NULL,    -- the expert's price
  user_fee_cents    INTEGER NOT NULL,    -- platform fee added for the learner
  expert_fee_cents  INTEGER NOT NULL,    -- platform fee deducted from the expert
  total_cents       INTEGER NOT NULL,    -- what the learner pays
  expert_net_cents  INTEGER NOT NULL,    -- what the expert receives
  platform_cents    INTEGER NOT NULL,
  -- 'authorized': a live session's card is held, not charged, until the artist confirms; 'released': the hold was let go.
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','authorized','paid','released','refunded','failed','expired')),
  provider          TEXT NOT NULL,       -- 'test' or 'stripe' ('paypal' on payments from before 2026-12-12)
  provider_ref      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  paid_at           TEXT,
  refunded_at       TEXT,
  refund_reason     TEXT,
  refunded_cents    INTEGER NOT NULL DEFAULT 0,  -- all of total_cents when status is 'refunded'; less the cancellation fee for a learner's early cancel
  instant_access_at TEXT,  -- a tutorial: when they asked to watch it straight away, so they can't cancel once it's unlocked
  transfer_ref      TEXT,  -- a live session paid through Stripe: the transfer of the artist's share, made once it ends
  deducted_cents    INTEGER NOT NULL DEFAULT 0,  -- what the artist owed from a deduction, taken off their share of this payment
  hold_share        INTEGER NOT NULL DEFAULT 0,  -- a tutorial sold while its artist owed a deduction: their share is sent once paid, less it
  authorized_at     TEXT,  -- a live session: when the learner's card was held, waiting for the artist to confirm
  released_at       TEXT   -- when that hold was let go, nothing charged
);

CREATE TABLE IF NOT EXISTS purchases (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  look_id    TEXT NOT NULL REFERENCES looks(id) ON DELETE CASCADE,
  payment_id TEXT NOT NULL REFERENCES payments(id),
  last_viewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, look_id)
);

-- What a person is told about, in their Notifications and as a push message: a learner hearing that an artist who
-- joined later has become a match (once per learner and artist, ever), and either side hearing that a live session was
-- booked, cancelled or moved. Unread until they open their notifications.
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('new_match','booking_new','booking_cancelled','booking_moved','look_verified','look_changes','booking_move_asked','booking_time_chosen','session_missed','booking_requested','booking_confirmed','booking_not_confirmed','move_requested','move_confirmed','move_not_confirmed','payout','look_video','moderation','session_reminder')),
  expert_id  TEXT REFERENCES users(id) ON DELETE CASCADE,
  booking_id TEXT REFERENCES bookings(id) ON DELETE CASCADE,
  look_id    TEXT REFERENCES looks(id) ON DELETE CASCADE,
  score      INTEGER,
  -- A payout notice ('payout': money sent, a deduction taken, Stripe needing something), a tutorial video notice
  -- ('look_video': ready, or couldn't be used), or our team acting on a report ('moderation') carries its own words and link.
  title      TEXT,
  body       TEXT,
  path       TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at    TEXT,
  UNIQUE (user_id, kind, expert_id)
);
CREATE INDEX IF NOT EXISTS notifications_by_user ON notifications (user_id, created_at);

-- Messages sent through the Contact us page, read by the team on the admin page.
CREATE TABLE IF NOT EXISTS contact_messages (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  topic      TEXT NOT NULL CHECK (topic IN ('bug','account','payment','tutorial','live','matching','learner','artist','payout','report','privacy','feedback','press','other')),
  message    TEXT NOT NULL,
  user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,  -- when they were signed in
  page       TEXT,                 -- the page on Blurbule they came from, when there was one
  browser    TEXT,                 -- their browser's user agent, to help with bugs
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  answered_at TEXT,                -- when our team marked it answered (replies go by email, outside Blurbule)
  answered_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

-- Devices that asked for push notifications (Web Push), one row per browser subscription.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- When an artist is free for live sessions, date by date (nothing repeats), in the artist's own time zone. A date can
-- have several blocks; blocks on one date never overlap (the studio merges them).
CREATE TABLE IF NOT EXISTS available_hours (
  id         TEXT PRIMARY KEY,
  expert_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,                                          -- YYYY-MM-DD
  start_min  INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),  -- minutes after midnight
  end_min    INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  CHECK (start_min < end_min)
);
CREATE INDEX IF NOT EXISTS available_hours_by_date ON available_hours (expert_id, date);

CREATE TABLE IF NOT EXISTS bookings (
  id                TEXT PRIMARY KEY,
  expert_id         TEXT NOT NULL REFERENCES users(id),
  user_id           TEXT NOT NULL REFERENCES users(id),
  starts_at         TEXT NOT NULL,   -- UTC ISO
  ends_at           TEXT NOT NULL,
  minutes           INTEGER NOT NULL,
  status            TEXT NOT NULL CHECK (status IN (
                      'pending_payment','confirmed','completed',
                      'cancelled_by_user','cancelled_by_user_late','cancelled_by_expert',
                      'no_show_user','no_show_expert','expired','requested','not_confirmed','withdrawn')),
  payment_id        TEXT REFERENCES payments(id),
  recording_consent INTEGER NOT NULL DEFAULT 0,
  user_joined_at    TEXT,
  expert_joined_at  TEXT,
  recording_file    TEXT REFERENCES files(id) ON DELETE SET NULL,
  reschedules       INTEGER NOT NULL DEFAULT 0,  -- a learner may move a booking once
  cancelled_at      TEXT,
  recording_checked_at TEXT,                     -- when our team checked the recording and released the artist's pay
  artist_moves      INTEGER NOT NULL DEFAULT 0,  -- an artist can't cancel, but may move a booking once
  move_asked_at     TEXT,                        -- the artist asked to move it: the learner is choosing a new time
  requested_at      TEXT,                        -- paid for (card held): waiting for the artist to confirm (CONFIRM_HOURS)
  proposed_starts_at TEXT,                       -- a new time the learner picked, waiting for the artist to confirm it
  proposed_ends_at  TEXT,
  proposed_at       TEXT,
  free_times        TEXT,                        -- the artist can't make it: the times the learner is free (JSON, UTC)
  free_times_at     TEXT,
  move_lapsed_at    TEXT,                        -- the learner sent no free times in time: it stayed as booked
  moved_at          TEXT,                        -- moved to its new time: it can't move again
  learner_timezone  TEXT,                        -- the zone the learner confirmed when they booked, moved it or sent free times
  artist_timezone   TEXT,                        -- the zone the artist's hours were in, or they confirmed when picking a new time
  look_id           TEXT REFERENCES looks(id) ON DELETE SET NULL, -- the look booked live; none for sessions booked before 2026-12-12
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Recording segments of a live session (a new segment starts if the expert rejoins).
CREATE TABLE IF NOT EXISTS recordings (
  file_id    TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  -- Made smaller once our team has checked it (lib/video-jobs.ts): when that was done, or found not worth doing.
  shrunk_at       TEXT,
  shrink_attempts INTEGER NOT NULL DEFAULT 0,
  shrink_after    TEXT,                -- waiting for disk space until then
  original_size   INTEGER              -- its size before it was made smaller
);

-- WebRTC signalling messages for in-app calls (polled; fine for 1:1 calls).
CREATE TABLE IF NOT EXISTS signals (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_user  TEXT NOT NULL,
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- What Blurbule owes each artist, and they owe it (lib/payments.ts). 'earning': their share of a sale; 'reversal': part of
-- it taken back (a refund, the half kept when a learner didn't join); 'charge': something they owe Blurbule (a
-- cancellation fee, Stripe's fee for a refund that was their fault, a dispute), once per charge_key; 'payout': money that
-- moved, minus when it was sent to them, plus when they paid by card. An earning's available_at is when the learner's 72
-- hours to report a problem end.
CREATE TABLE IF NOT EXISTS ledger (
  id           TEXT PRIMARY KEY,
  expert_id    TEXT NOT NULL REFERENCES users(id),
  payment_id   TEXT REFERENCES payments(id),
  type         TEXT NOT NULL CHECK (type IN ('earning','reversal','payout','charge')),
  amount_cents INTEGER NOT NULL,
  memo         TEXT NOT NULL DEFAULT '',
  available_at TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  charge_key   TEXT,
  payout_id    TEXT -- the payout it took out of their balance, or put back when it didn't reach them
);

-- What an artist owes for a session they missed, or one they moved that wasn't rebooked: the fees the learner paid on top
-- of the session price (the user, 2026-12-11). A ledger line takes it off their balance at once, and it comes off the
-- next shares we send them (payments.deducted_cents).
CREATE TABLE IF NOT EXISTS deductions (
  id           TEXT PRIMARY KEY,
  expert_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id   TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason       TEXT NOT NULL CHECK (reason IN ('missed','not_rebooked')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  -- Taken right away through Stripe (the user, 2026-12-11: "Bank debit through Stripe", "Right away"): what came back
  -- from money already sent to the artist's Stripe account (payouts.recoverDeduction). The rest comes off their earnings.
  recovered_cents INTEGER NOT NULL DEFAULT 0,
  recovered_at TEXT,
  recovery_ref TEXT      -- Stripe's transfer reversals, comma-separated
);
CREATE INDEX IF NOT EXISTS deductions_by_expert ON deductions (expert_id);

-- A learner's answer to an artist on their swipe deck: saved (kept to come back to) or passed (out of the deck, but
-- listed so they can change their mind). No row: still in the deck. Deleting the row puts the artist back.
CREATE TABLE IF NOT EXISTS artist_picks (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expert_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice     TEXT NOT NULL CHECK (choice IN ('saved','passed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, expert_id)
);

-- The blog. Drafts come from src/content/blog ('roundup' was the monthly round-up, stopped 2026-12-17), and nothing goes out until someone at
-- Blurbule approves it: a post is public once it's 'scheduled' and its publish_at has passed. The body is Markdown,
-- its sources listed under a closing "## References" heading.
CREATE TABLE IF NOT EXISTS blog_posts (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  summary     TEXT NOT NULL,
  tags        TEXT NOT NULL DEFAULT '[]',
  body        TEXT NOT NULL,
  source      TEXT NOT NULL DEFAULT 'article' CHECK (source IN ('article','roundup')),
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled')),
  publish_at  TEXT,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Who gets the monthly newsletter: 'pending' until they confirm from the email we send them (pending ones are
-- cleared after a week). Unsubscribing stops it at once and keeps the address with when they left (the user,
-- 2026-12-13: "include people that unsubscribed and when they did"); confirming again puts them back. The token is in
-- every link they're sent.
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','subscribed','unsubscribed')),
  token        TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  confirmed_at TEXT,                 -- when they subscribed (confirmed from our email)
  unsubscribed_at TEXT               -- when they unsubscribed; cleared if they subscribe again
);

-- One issue a month (month = when it's sent, 2027-01), built on the 1st from what's new since the last one. It waits
-- for someone at Blurbule to look it over and approve it (nothing goes out unapproved); then at send_at it goes out in batches.
CREATE TABLE IF NOT EXISTS newsletter_issues (
  id         TEXT PRIMARY KEY,
  month      TEXT NOT NULL UNIQUE,
  subject    TEXT NOT NULL,
  intro      TEXT NOT NULL,
  items      TEXT NOT NULL DEFAULT '[]',
  status     TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','paused','sending','sent','skipped')),
  send_at    TEXT NOT NULL,          -- when it goes out once approved (first suggested a day after it's made)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at    TEXT,
  approved_at TEXT,                  -- nothing is sent until our team approves it (the user, 2026-12-13)
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS newsletter_deliveries (
  issue_id      TEXT NOT NULL REFERENCES newsletter_issues(id) ON DELETE CASCADE,
  subscriber_id TEXT NOT NULL REFERENCES newsletter_subscribers(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  sent_at       TEXT,
  PRIMARY KEY (issue_id, subscriber_id)
);

-- Tutorial videos waiting to be compressed by our own server (lib/video-jobs.ts), one at a time: the upload as it came
-- (source_file) becomes an MP4 of 500 MB or less that takes the look's place, and the upload is deleted.
CREATE TABLE IF NOT EXISTS video_jobs (
  id           TEXT PRIMARY KEY,
  look_id      TEXT NOT NULL REFERENCES looks(id) ON DELETE CASCADE,
  source_file  TEXT REFERENCES files(id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','cancelled')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  progress     REAL,                   -- 0 to 1 while it's being compressed
  error        TEXT,                   -- why it couldn't be used, in the words its artist sees
  seconds_hint INTEGER,                -- the length the artist's browser read, used if ffmpeg isn't available
  in_bytes     INTEGER,
  out_bytes    INTEGER,
  run_after    TEXT,                   -- waiting for disk space until then
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started_at   TEXT,
  finished_at  TEXT
);

-- A tutorial video being uploaded in pieces (lib/uploads.ts), so a dropped connection carries on where it stopped.
CREATE TABLE IF NOT EXISTS uploads (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  look_id     TEXT NOT NULL REFERENCES looks(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,          -- the file's name on the artist's device, to find the upload again
  size        INTEGER NOT NULL CHECK (size > 0),
  mime        TEXT NOT NULL,
  seconds     INTEGER,
  received    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Reports of a look or an artist, from someone signed in (lib/moderation.ts; the user, 2026-12-11: "report, review and
-- remove content"). Our team looks at the open ones on the admin page: takes the look down or hides the artist, or
-- dismisses them. The artist is never told who reported them.
CREATE TABLE IF NOT EXISTS reports (
  id           TEXT PRIMARY KEY,
  reporter_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
  artist_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- the artist reported, or whose look it is
  look_id      TEXT REFERENCES looks(id) ON DELETE CASCADE,           -- empty when it's the artist being reported
  reason       TEXT NOT NULL CHECK (reason IN ('misleading','copyright','unsafe','offensive','self_promotion','impersonation','other')),
  details      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  handled_at   TEXT,
  handled_by   TEXT REFERENCES users(id) ON DELETE SET NULL
);

-- Settings our team changes on the admin page, such as what hosting costs (lib/storage-report.ts).
-- What artists ticked off (lib/checklists.ts; the user, 2026-12-12): a tutorial's video before it's published or put on
-- sale ('tutorial', bound to that video once it's ready), each change to a tutorial on sale ('tutorial_edit', with what
-- changed in its note), being ready before joining a live session ('session_before')
-- and what was done in it ('session_after': their pay for it waits for this). The items are kept as they were shown.
CREATE TABLE IF NOT EXISTS checklists (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('tutorial','tutorial_edit','session_before','session_after')),
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  look_id    TEXT REFERENCES looks(id) ON DELETE CASCADE,
  video_file TEXT,
  booking_id TEXT REFERENCES bookings(id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,
  items      TEXT NOT NULL,
  note       TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_checklists_session ON checklists(kind, booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_checklists_look ON checklists(look_id, video_file) WHERE look_id IS NOT NULL;

-- What a learner ticked after buying a tutorial, or after a live session (lib/learner-checks.ts; the user, 2026-12-12),
-- sent within REPORT_HOURS. Anything they didn't tick went to our team as a problem report.
CREATE TABLE IF NOT EXISTS learner_checks (
  payment_id TEXT PRIMARY KEY REFERENCES payments(id),
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('video','live')),
  version    INTEGER NOT NULL,
  items      TEXT NOT NULL,
  note       TEXT,
  video_file TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- What our server sent of people's photos and videos each day (lib/traffic.ts): totals only, never who watched what.
CREATE TABLE IF NOT EXISTS traffic_daily (
  day       TEXT NOT NULL,                -- YYYY-MM-DD, UTC
  kind      TEXT NOT NULL CHECK (kind IN ('photo','video','recording')),
  bytes     INTEGER NOT NULL DEFAULT 0,
  requests  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);

-- What our team does on the admin pages (lib/admin-log.ts; the user, 2026-12-12: "keep track of ... action items"):
-- who did it, what it was about, in words, and when. Nothing is ever changed or deleted here.
CREATE TABLE IF NOT EXISTS admin_log (
  id          TEXT PRIMARY KEY,
  admin_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL,      -- e.g. refund, suspend, unsuspend, note, face_photo, look_verified
  target_type TEXT,               -- user, payment, look, booking, report, message, post, issue, setting, product
  target_id   TEXT,
  summary     TEXT NOT NULL,      -- what happened, as the activity log shows it
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Our team's own notes about a person, on their admin page. They never see them.
CREATE TABLE IF NOT EXISTS admin_notes (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  admin_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Our team's note on a store artists link products to, on the admin Affiliates page (the user, 2026-12-13: "keep notes
-- of which stores people are listing products from so we can aim to get and add affiliate codes"), such as "Applied
-- 14 Dec, waiting". One per store: a store Blurbule has a programme with by its name (lib/affiliate.ts RETAILERS), any
-- other by its site ("spacenk.com"). Up to 200 characters; saving it empty deletes the row. Each save is in admin_log.
CREATE TABLE IF NOT EXISTS store_notes (
  store      TEXT PRIMARY KEY,
  note       TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Every refund, one row each (payments.refunded_cents is their total): automatic ones (a cancellation, a missed
-- session; admin_id empty) and those our team makes on the admin page, where they choose who pays (the user,
-- 2026-12-12): artist_cents is what came back out of the artist's share of the sale, the rest Blurbule covered.
CREATE TABLE IF NOT EXISTS refunds (
  id           TEXT PRIMARY KEY,
  payment_id   TEXT NOT NULL REFERENCES payments(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),  -- back to the learner
  artist_cents INTEGER NOT NULL DEFAULT 0 CHECK (artist_cents >= 0),
  reason       TEXT NOT NULL,
  admin_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  removed_access INTEGER NOT NULL DEFAULT 0,               -- a tutorial taken out of the learner's library with it
  -- Whose fault it was, for the Cases tab (the user, 2026-12-13): 'blurbule' our mistake, 'nobody' a goodwill refund.
  fault        TEXT CHECK (fault IN ('artist','learner','blurbule','nobody')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Card disputes (chargebacks), as Stripe reports them (lib/disputes.ts). Answered in Stripe's dashboard; listed on the
-- admin page so none is missed, where our team rules whose fault it was (the user, 2026-12-12): 'learner' (it wasn't
-- valid: they owe what Blurbule lost), 'artist' (they owe it), or 'nobody' (Blurbule pays). The artist's payment for
-- the sale waits while a dispute is open.
CREATE TABLE IF NOT EXISTS disputes (
  id              TEXT PRIMARY KEY,   -- Stripe's du_...
  provider        TEXT NOT NULL CHECK (provider IN ('stripe','paypal')),
  payment_id      TEXT REFERENCES payments(id),
  amount_cents    INTEGER NOT NULL DEFAULT 0,
  reason          TEXT,
  status          TEXT NOT NULL,      -- in the provider's words: needs_response, under_review, won, lost, ...
  outcome         TEXT CHECK (outcome IN ('won','lost')),
  evidence_due_at TEXT,
  answered        INTEGER NOT NULL DEFAULT 0,  -- Blurbule sent the bank evidence: another $15, back only if it wins
  -- 'nobody' is Blurbule's own mistake (it pays). A stolen card is the learner's: the account it was used on owes it.
  ruling          TEXT CHECK (ruling IN ('learner','artist','nobody')),
  ruled_at        TEXT,
  ruled_by        TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Where an artist is paid (lib/payout-account.ts; the user, 2026-12-12: by Wise, to a US bank account or the USD
-- account details of a Wise account; 2026-12-15: or a bank account in their own currency). The full account number is
-- never kept here: it goes to Wise once, which keeps it with the recipient it makes (wise_recipient_id).
CREATE TABLE IF NOT EXISTS payout_accounts (
  expert_id         TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- 'bank': a US bank account; 'wise': a Wise account's US dollar details; 'local': a bank account in another currency
  -- (currency), which Wise changes their earnings into (lib/payout-routes.ts). routing_number is '' for those.
  method            TEXT NOT NULL DEFAULT 'bank',
  holder_name       TEXT NOT NULL,
  routing_number    TEXT NOT NULL,
  account_last4     TEXT NOT NULL,
  account_type      TEXT NOT NULL CHECK (account_type IN ('checking','savings')),
  country           TEXT NOT NULL,
  state             TEXT,
  city              TEXT NOT NULL,
  street            TEXT NOT NULL,
  post_code         TEXT NOT NULL,
  wise_recipient_id TEXT NOT NULL,
  -- Their bank sent a payout back: nothing more is sent until they save their details again.
  returned_at       TEXT,
  -- Wise refused to send a payout to it: the same.
  refused_at        TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  currency          TEXT NOT NULL DEFAULT 'USD',
  -- For a 'local' account: Wise's type for it and what's shown back of its details (the bank), as JSON; never the number.
  bank_details      TEXT
);

-- An artist's tax information (lib/tax.ts), given online before their first payout and before they offer live sessions:
-- the Seller Tax Information form ('seller', since 2026-12-15) that Canada's rules for platforms ask for. Rows from the
-- old W-9 ('w9') and W-8BEN ('w8ben') stay as a record but no longer count. Tax numbers and the date of birth are sealed
-- (lib/sealed.ts), with the last four characters kept to show which number it is. Kept as long as tax law requires, even
-- after their profile is deleted.
CREATE TABLE IF NOT EXISTS tax_profiles (
  expert_id          TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  form               TEXT NOT NULL CHECK (form IN ('w9','w8ben','seller')),
  form_version       TEXT NOT NULL,
  legal_name         TEXT NOT NULL,
  business_name      TEXT,
  classification     TEXT,
  llc_code           TEXT,
  other_text         TEXT,
  citizenship        TEXT,
  country            TEXT NOT NULL,
  street             TEXT NOT NULL,
  city               TEXT NOT NULL,
  region             TEXT,
  post_code          TEXT NOT NULL,
  mailing            TEXT,
  tin_type           TEXT CHECK (tin_type IN ('ssn','ein','ftin','sin')),
  tin_sealed         TEXT,
  tin_last4          TEXT,
  us_tin_sealed      TEXT,
  ftin_not_required  INTEGER NOT NULL DEFAULT 0,
  birth_sealed       TEXT,
  backup_withholding INTEGER NOT NULL DEFAULT 0,
  signed_name        TEXT NOT NULL,
  signed_at          TEXT NOT NULL,
  signed_ip          TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  first_name         TEXT,
  last_name          TEXT,
  tin_country        TEXT,
  gst_number         TEXT
);

-- Money sent to artists by Wise from Blurbule's balance (lib/payouts.ts): one transfer for each sale or session, 72
-- hours after it unless the learner reported a problem; a share too small to send on its own waits for the next. The
-- artist pays Wise's fee: amount_cents leaves Blurbule, received_cents reaches them. 'sending' until Wise has the
-- money, 'sent' on its way, 'paid' once Wise has paid it out, 'failed' when it couldn't be sent (tried again), and
-- 'returned' when their bank sent it back (it's theirs again, to send once they fix their details).
CREATE TABLE IF NOT EXISTS payouts (
  id               TEXT PRIMARY KEY,
  expert_id        TEXT NOT NULL REFERENCES users(id),
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  fee_cents        INTEGER,
  received_cents   INTEGER,
  destination      TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('sending','sent','paid','failed','returned')),
  wise_recipient_id TEXT,
  wise_quote_id    TEXT,
  wise_transfer_id TEXT,
  customer_tx_id   TEXT NOT NULL UNIQUE,
  error            TEXT,
  attempts         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at          TEXT,
  settled_at       TEXT,
  -- Its account's currency, what reached the account in it after Wise's fee, and US$1 in it (1 for US dollars).
  currency         TEXT NOT NULL DEFAULT 'USD',
  received_amount  REAL,
  rate             REAL
);

-- A learner reporting a problem with a tutorial or live session within 72 hours of it (lib/problem-reports.ts; the user,
-- 2026-12-12). The artist's payment for it waits until our team has looked into it: they pay the artist, or refund
-- the learner and say whose fault it was.
CREATE TABLE IF NOT EXISTS problem_reports (
  id          TEXT PRIMARY KEY,
  payment_id  TEXT NOT NULL UNIQUE REFERENCES payments(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  reason      TEXT NOT NULL,
  details     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  outcome     TEXT CHECK (outcome IN ('paid','refunded')),
  fault       TEXT CHECK (fault IN ('artist','learner','blurbule','nobody')),
  note        TEXT,
  -- Set while a decision is being carried out (a refund at Stripe), so two can't happen at once; the report stays open
  -- meanwhile, and so the artist's payment stays on hold.
  claimed_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT,
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

-- A tutorial our team gave its artist FIX_HOURS to fix (the user, 2026-12-12), after a learner's problem report or
-- their bank's dispute: what's wrong, by when, and the artist's answer (lib/fixes.ts). One report or one dispute each.
-- outcome: 'fixed' (our team checked it), 'not_fixed' (checked, and it wasn't), 'missed' (no answer in time). A report
-- not answered in time is refunded; a dispute not answered in time is the artist's to pay if the bank takes the money.
CREATE TABLE IF NOT EXISTS fix_requests (
  id          TEXT PRIMARY KEY,
  look_id     TEXT NOT NULL,
  payment_id  TEXT NOT NULL REFERENCES payments(id),
  report_id   TEXT UNIQUE REFERENCES problem_reports(id),
  dispute_id  TEXT UNIQUE REFERENCES disputes(id),
  note        TEXT NOT NULL,
  asked_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  asked_at    TEXT NOT NULL,
  due_at      TEXT NOT NULL,
  ready_at    TEXT,
  ready_note  TEXT,
  new_video   INTEGER NOT NULL DEFAULT 0,
  outcome     TEXT CHECK (outcome IN ('fixed','not_fixed','missed')),
  closed_at   TEXT,
  CHECK ((report_id IS NULL) != (dispute_id IS NULL))
);

-- What a learner owes Blurbule: only after our team rules their bank dispute wasn't valid (the user, 2026-12-12). They
-- pay it by card, Stripe's fee added ('settle' payments, settle_side 'learner'), before buying or booking again.
CREATE TABLE IF NOT EXISTS learner_charges (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  payment_id      TEXT REFERENCES payments(id),
  dispute_id      TEXT UNIQUE REFERENCES disputes(id),
  amount_cents    INTEGER NOT NULL CHECK (amount_cents > 0),
  reason          TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  paid_payment_id TEXT REFERENCES payments(id),
  paid_at         TEXT,
  -- Paid from what they earn as an artist (payouts.payArtist; the user, 2026-12-19): the ledger line that took it.
  paid_ledger_id  TEXT
);
-- Everything that happens to a session, sale or account, in order (lib/events.ts, the user, 2026-12-12: "so everything
-- is captured ... in case of refunds, disputes, complaints"). Append-only: rows are never changed or deleted.
CREATE TABLE IF NOT EXISTS events (
  id           TEXT PRIMARY KEY,
  subject      TEXT NOT NULL CHECK (subject IN ('booking','payment','look','user')),
  subject_id   TEXT NOT NULL,
  kind         TEXT NOT NULL,
  actor_id     TEXT,                 -- who did it; empty when the site did it on its own (a deadline passing)
  detail       TEXT,                 -- JSON: what changed (a time moved from and to, the time zone, the rules' version)
  ip           TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_events_subject ON events(subject, subject_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_actor ON events(actor_id, created_at);

-- Every email the site sends (not the newsletter), with its words, so we know what each person was told and when.
CREATE TABLE IF NOT EXISTS email_log (
  id         TEXT PRIMARY KEY,
  to_email   TEXT NOT NULL,
  user_id    TEXT,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('sent','failed','not_sent')),
  provider   TEXT,
  ref_id     TEXT, -- the sale or session it's about (a payment's or booking's id), for its case file
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_email_log_user ON email_log(user_id, created_at);
-- Every reminder sent, for anything (the user, 2026-12-13: "keep log of each time a reminder email is sent for anything
-- ... this would be used as evidence against any refund claims and bank disputes"): what it was about, who it went to,
-- which one it was and the deadline it gave. Its email's copy (email_log.reminder_id) shows what it said, and whether
-- the email service took it, with that service's own id for it. One per kind, thing, person and step (lib/reminders.ts).
CREATE TABLE IF NOT EXISTS reminders (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,   -- tutorial_check, session, after_checklist, artist_debt, learner_debt, payout_details, card
  ref_id     TEXT NOT NULL,   -- the payment, booking, charge or person it's about
  user_id    TEXT NOT NULL,   -- who it went to; no link to users, so it's kept as evidence like email_log
  step       TEXT NOT NULL,   -- which one: day-1, day-2, last; 3d or 1d before a session (with its time); a date
  deadline   TEXT,            -- the deadline it reminded them of, as it stood then
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (kind, ref_id, user_id, step)
);
CREATE INDEX IF NOT EXISTS idx_reminders_ref ON reminders(ref_id, created_at);

CREATE INDEX IF NOT EXISTS idx_payouts_expert ON payouts(expert_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payouts_status ON payouts(status);
CREATE INDEX IF NOT EXISTS idx_problem_reports_status ON problem_reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_fix_requests_look ON fix_requests(look_id, closed_at);
CREATE INDEX IF NOT EXISTS idx_fix_requests_due ON fix_requests(due_at) WHERE closed_at IS NULL AND ready_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_learner_charges_user ON learner_charges(user_id, paid_at);
CREATE INDEX IF NOT EXISTS idx_admin_log_time ON admin_log(created_at);
CREATE INDEX IF NOT EXISTS idx_admin_log_target ON admin_log(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_admin_notes_user ON admin_notes(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_refunds_payment ON refunds(payment_id);
CREATE INDEX IF NOT EXISTS idx_refunds_time ON refunds(created_at);
CREATE INDEX IF NOT EXISTS idx_disputes_payment ON disputes(payment_id);
CREATE INDEX IF NOT EXISTS idx_payments_time ON payments(created_at);

CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id, created_at);
CREATE INDEX IF NOT EXISTS idx_video_jobs_look ON video_jobs(look_id, created_at);
CREATE INDEX IF NOT EXISTS idx_video_jobs_status ON video_jobs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_looks_expert ON looks(expert_id, status);
CREATE INDEX IF NOT EXISTS idx_products_look ON look_products(look_id);
CREATE INDEX IF NOT EXISTS idx_chapters_look ON look_chapters(look_id, start_sec);
CREATE INDEX IF NOT EXISTS idx_bookings_expert ON bookings(expert_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_signals_booking ON signals(booking_id, seq);
CREATE INDEX IF NOT EXISTS idx_ledger_expert ON ledger(expert_id);
CREATE INDEX IF NOT EXISTS idx_blog_live ON blog_posts(status, publish_at);
CREATE INDEX IF NOT EXISTS idx_deliveries_status ON newsletter_deliveries(status, sent_at);
`;
