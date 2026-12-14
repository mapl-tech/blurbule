import "server-only";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { SCHEMA } from "./schema";
import { FIRST_NAME_SQL } from "./names";

// The database's folder: data/ in the project, or MMU_DATA_DIR when it's set (a persistent disk on a host, say).
export const DATA_DIR = process.env.MMU_DATA_DIR || join(process.cwd(), "data");

declare global {
  var __mmuDb: DatabaseSync | undefined;
}

function open(): DatabaseSync {
  mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(join(DATA_DIR, "makemeup.db"));
  // Wait up to 5 seconds for another connection's write to finish rather than failing at once: `next build` opens the
  // database in several workers at the same time, and the server and the scripts in scripts/ can overlap too.
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Columns added after a database may already exist. Each step is safe to run again. */
function migrate(db: DatabaseSync) {
  const has = (table: string, column: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
  if (!has("look_products", "shade_hex")) db.exec("ALTER TABLE look_products ADD COLUMN shade_hex TEXT");
  // Display names: the name other people see. Anyone without one yet gets their first name.
  if (!has("users", "display_name")) db.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
  // Only when someone needs one: an UPDATE takes the write lock even when it changes nothing.
  if (db.prepare("SELECT 1 FROM users WHERE display_name = '' LIMIT 1").get()) {
    db.exec(`UPDATE users SET display_name = ${FIRST_NAME_SQL("name")} WHERE display_name = ''`);
  }
  // Skin tone moved from the Monk 1–10 scale to nine depth steps, Fair to Deep. Both run light to deep, so Monk 1–9
  // keep their place and Monk 10 joins Deep. One transaction: a database is never left with both columns or neither.
  if (has("face_profiles", "monk_shade")) {
    db.exec("BEGIN");
    try {
      if (!has("face_profiles", "skin_depth")) {
        db.exec("ALTER TABLE face_profiles ADD COLUMN skin_depth INTEGER NOT NULL DEFAULT 5 CHECK (skin_depth BETWEEN 1 AND 9)");
      }
      db.exec("UPDATE face_profiles SET skin_depth = MIN(monk_shade, 9)");
      db.exec("ALTER TABLE face_profiles DROP COLUMN monk_shade");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  // Someone between two shades can be on both: the lighter in skin_depth, the next step in skin_depth_2. A column
  // added later can't check against another column, so triggers keep the second shade next to the first.
  if (!has("face_profiles", "skin_depth_2")) {
    db.exec("ALTER TABLE face_profiles ADD COLUMN skin_depth_2 INTEGER CHECK (skin_depth_2 BETWEEN 2 AND 9)");
  }
  // Very deep joined the scale as step 10: the shade columns' range widens from 9 to 10.
  const faces = tableSql(db, "face_profiles");
  if (faces && /BETWEEN [12] AND 9\b/.test(faces)) rebuild(db, "face_profiles", (sql) => sql.replace(/BETWEEN ([12]) AND 9\b/g, "BETWEEN $1 AND 10"));
  // One account can learn and teach (the user's choice, 2026-12-10), with a portal for each. Until then everyone was on
  // one side, their role's: when they joined it is kept, and a face profile now belongs to a side, since an artist's
  // photos are shown on their profile and a learner's stay private. Faces so far go with their account's one side.
  if (!has("users", "learner_since")) {
    db.exec("BEGIN");
    try {
      db.exec("ALTER TABLE users ADD COLUMN learner_since TEXT");
      db.exec("ALTER TABLE users ADD COLUMN artist_since TEXT");
      db.exec("UPDATE users SET learner_since = created_at WHERE role IN ('learner','admin')");
      db.exec("UPDATE users SET artist_since = created_at WHERE role = 'expert'");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  if (!has("face_profiles", "side")) {
    rebuild(
      db,
      "face_profiles",
      (sql) => {
        const keyed = sql.replace(
          /user_id\s+TEXT PRIMARY KEY REFERENCES users\(id\) ON DELETE CASCADE,/,
          "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  side TEXT NOT NULL DEFAULT 'learner' CHECK (side IN ('learner','artist')),",
        );
        if (keyed === sql) throw new Error("Couldn't find face_profiles' user_id to give faces a side.");
        return keyed.replace(/\)\s*$/, ",\n  PRIMARY KEY (user_id, side)\n)");
      },
      "UPDATE face_profiles_new SET side = 'artist' WHERE user_id IN (SELECT id FROM users WHERE role = 'expert')",
    );
  }
  // "Not sure" as an undertone (the user, 2026-12-12). Before the triggers below, which a rebuild drops with the old table.
  const faceSql = tableSql(db, "face_profiles");
  if (faceSql && !faceSql.includes("'unsure'")) rebuild(db, "face_profiles", (sql) => addToCheck(sql, "undertone", ["unsure"]));
  for (const when of ["INSERT", "UPDATE"]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS face_profiles_shades_${when.toLowerCase()} BEFORE ${when} ON face_profiles
      WHEN NEW.skin_depth_2 IS NOT NULL AND NEW.skin_depth_2 != NEW.skin_depth + 1
      BEGIN SELECT RAISE(ABORT, 'skin_depth_2 must be the step after skin_depth'); END`);
  }
  // Partial refunds (a learner's early cancel keeps back the cancellation fee) and the one reschedule a booking allows.
  if (!has("payments", "refunded_cents")) {
    db.exec("ALTER TABLE payments ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE payments SET refunded_cents = total_cents WHERE status = 'refunded'");
  }
  if (!has("bookings", "reschedules")) db.exec("ALTER TABLE bookings ADD COLUMN reschedules INTEGER NOT NULL DEFAULT 0");
  // When our team checked a session's recording and released the artist's pay for it (the user, 2026-12-11).
  if (!has("bookings", "recording_checked_at")) db.exec("ALTER TABLE bookings ADD COLUMN recording_checked_at TEXT");
  // Notifications gained booking kinds and a booking column. The table was new and held only new-match notices, which
  // are made again when an artist next publishes, so it is rebuilt rather than copied.
  const notes = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notifications'").get() as { sql: string } | undefined;
  if (notes && !notes.sql.includes("booking_new")) {
    db.exec("DROP TABLE notifications");
    db.exec(SCHEMA);
  }
  // Live-session hours moved from a weekly pattern to dates the artist sets one by one. So nobody stops being bookable,
  // each weekly block becomes its dates over the next 28 days (the booking window, BOOKING_WINDOW_DAYS in bookings.ts),
  // in the artist's time zone; then the weekly table goes. One transaction, like the move above.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'availability'").get()) {
    db.exec("BEGIN");
    try {
      const weekly = db
        .prepare("SELECT a.expert_id, a.weekday, a.start_min, a.end_min, u.timezone FROM availability a JOIN users u ON u.id = a.expert_id")
        .all() as { expert_id: string; weekday: number; start_min: number; end_min: number; timezone: string }[];
      const insert = db.prepare("INSERT INTO available_hours (id, expert_id, date, start_min, end_min) VALUES (?, ?, ?, ?, ?)");
      for (const w of weekly) {
        const today = DateTime.now().setZone(w.timezone).startOf("day");
        for (let i = 0; i < 28; i++) {
          const day = today.plus({ days: i });
          if (day.weekday === w.weekday) insert.run(randomUUID(), w.expert_id, day.toISODate()!, w.start_min, Math.min(w.end_min, 1440));
        }
      }
      db.exec("DROP TABLE availability");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  // Email confirmation arrived after the first accounts: they were made before there was a link to follow, so they
  // count as confirmed rather than being stopped from paying. Everyone who signs up from now on confirms.
  if (!has("users", "email_verified_at")) {
    db.exec("ALTER TABLE users ADD COLUMN email_verified_at TEXT");
    db.exec("UPDATE users SET email_verified_at = created_at");
  }
  if (!has("users", "last_seen_at")) db.exec("ALTER TABLE users ADD COLUMN last_seen_at TEXT");
  // Records of what people agreed to (lib/legal.ts), and live-session money held until the session ends.
  if (!has("users", "terms_accepted_at")) db.exec("ALTER TABLE users ADD COLUMN terms_accepted_at TEXT");
  if (!has("face_profiles", "consent_version")) db.exec("ALTER TABLE face_profiles ADD COLUMN consent_version TEXT");
  if (!has("payments", "instant_access_at")) db.exec("ALTER TABLE payments ADD COLUMN instant_access_at TEXT");
  if (!has("payments", "transfer_ref")) db.exec("ALTER TABLE payments ADD COLUMN transfer_ref TEXT");
  // Tutorials went video-first: the video's length and an optional transcript, and written steps became chapters,
  // where each step starts in the video, timed by adding up the minutes of the steps before it. A product keeps its
  // step as its chapter (the ids carry over). look_products is rebuilt to swap step_id for chapter_id, with foreign
  // keys off while the tables are swapped and checked before committing.
  if (!has("looks", "video_seconds")) db.exec("ALTER TABLE looks ADD COLUMN video_seconds INTEGER CHECK (video_seconds > 0)");
  if (!has("looks", "transcript")) db.exec("ALTER TABLE looks ADD COLUMN transcript TEXT");
  // 2026-12-11: an artist's face profile photo became private (matching only), so each look has its own before photo.
  if (!has("looks", "photo_before")) db.exec("ALTER TABLE looks ADD COLUMN photo_before TEXT REFERENCES files(id) ON DELETE SET NULL");
  if (has("look_products", "step_id")) {
    const createProducts = SCHEMA.match(/CREATE TABLE IF NOT EXISTS look_products \([\s\S]*?\n\);/)![0];
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN");
    try {
      db.exec(`INSERT INTO look_chapters (id, look_id, start_sec, title)
               SELECT s.id, s.look_id,
                      (SELECT COALESCE(SUM(p.minutes), 0) * 60 FROM look_steps p WHERE p.look_id = s.look_id AND p.position < s.position),
                      s.title
                 FROM look_steps s`);
      // A look with no video yet takes its length from its steps' minutes, so its chapters still add up.
      db.exec(`UPDATE looks SET video_seconds = (SELECT SUM(s.minutes) * 60 FROM look_steps s WHERE s.look_id = looks.id)
                WHERE video_file IS NULL AND video_seconds IS NULL
                  AND (SELECT SUM(s.minutes) FROM look_steps s WHERE s.look_id = looks.id) > 0`);
      db.exec("ALTER TABLE look_products RENAME TO look_products_old");
      db.exec(createProducts);
      db.exec(`INSERT INTO look_products (id, look_id, chapter_id, category, brand, name, shade, shade_hex, submitted_url, clean_url,
                                          affiliate_url, retailer, verify_status, verify_detail, page_title, checked_at)
               SELECT id, look_id, step_id, category, brand, name, shade, shade_hex, submitted_url, clean_url,
                      affiliate_url, retailer, verify_status, verify_detail, page_title, checked_at
                 FROM look_products_old`);
      db.exec("DROP TABLE look_products_old");
      db.exec("DROP TABLE look_steps");
      if ((db.prepare("PRAGMA foreign_key_check").all() as unknown[]).length) throw new Error("Moving steps to chapters broke a reference.");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
    // The products index went with the old table: make it again.
    db.exec(SCHEMA);
  }
  // Partial looks: a look covers the whole face or one part of it, like a lip combo.
  if (!has("looks", "kind")) {
    db.exec("ALTER TABLE looks ADD COLUMN kind TEXT NOT NULL DEFAULT 'full' CHECK (kind IN ('full','eyes','lips','brows','base','cheeks'))");
  }
  // Verified moved from artists to videos: our team checks each video shows the complete look. Artists whose work the
  // team had already reviewed keep it on the looks they'd published, so no badge disappears overnight.
  if (!has("looks", "review_status")) {
    db.exec("BEGIN");
    try {
      db.exec("ALTER TABLE looks ADD COLUMN review_status TEXT NOT NULL DEFAULT 'waiting' CHECK (review_status IN ('waiting','verified','changes'))");
      db.exec("ALTER TABLE looks ADD COLUMN review_note TEXT");
      db.exec("ALTER TABLE looks ADD COLUMN reviewed_at TEXT");
      db.exec(`UPDATE looks SET review_status = 'verified',
                      reviewed_at = (SELECT COALESCE(e.verified_at, looks.published_at) FROM expert_profiles e WHERE e.user_id = looks.expert_id)
                WHERE status = 'published' AND expert_id IN (SELECT user_id FROM expert_profiles WHERE verified = 1)`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  // Artists hear when a video is verified or sent back: two more kinds of notification, about a look.
  const noticeSql = tableSql(db, "notifications");
  if (noticeSql && !noticeSql.includes("look_verified")) {
    rebuild(db, "notifications", (sql) => sql.replace("'booking_moved')", "'booking_moved','look_verified','look_changes')"));
  }
  if (!has("notifications", "look_id")) db.exec("ALTER TABLE notifications ADD COLUMN look_id TEXT REFERENCES looks(id) ON DELETE CASCADE");
  // Skin type, as the American Academy of Dermatology sorts it, and whether the skin is sensitive: both optional.
  if (!has("face_profiles", "skin_type")) {
    db.exec("ALTER TABLE face_profiles ADD COLUMN skin_type TEXT CHECK (skin_type IN ('normal','dry','oily','combination'))");
  }
  if (!has("face_profiles", "skin_sensitive")) {
    db.exec("ALTER TABLE face_profiles ADD COLUMN skin_sensitive INTEGER NOT NULL DEFAULT 0 CHECK (skin_sensitive IN (0,1))");
  }
  // Names are asked as first and last, and other people only ever see the first. Existing accounts keep what others
  // already saw: the name they showed becomes their first name when their full name starts with it ("Mei Lin" of
  // "Mei Lin Chen"), otherwise the first word does, and the rest of the full name is the last name.
  if (!has("users", "first_name")) {
    db.exec("BEGIN");
    try {
      db.exec("ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT ''");
      db.exec("ALTER TABLE users ADD COLUMN last_name TEXT NOT NULL DEFAULT ''");
      db.exec(`UPDATE users SET first_name = CASE
                 WHEN display_name != '' AND (trim(name) = display_name OR substr(trim(name), 1, length(display_name) + 1) = display_name || ' ') THEN display_name
                 ELSE ${FIRST_NAME_SQL("name")} END`);
      db.exec("UPDATE users SET last_name = trim(substr(trim(name), length(first_name) + 1)), display_name = first_name");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  // Contact us grew from four topics to every kind of question or problem, and keeps where a message came from.
  const contactSql = tableSql(db, "contact_messages");
  if (contactSql && !contactSql.includes("'bug'")) {
    rebuild(db, "contact_messages", (sql) =>
      sql.replace(
        /CHECK \(topic IN \([^)]*\)\)/,
        "CHECK (topic IN ('bug','account','payment','tutorial','live','matching','learner','artist','payout','report','privacy','feedback','press','other'))",
      ),
    );
  }
  if (!has("contact_messages", "page")) db.exec("ALTER TABLE contact_messages ADD COLUMN page TEXT");
  if (!has("contact_messages", "browser")) db.exec("ALTER TABLE contact_messages ADD COLUMN browser TEXT");
  // 2026-12-13: whether our team has answered a message, ticked on the admin page by whoever replied (by email, outside Blurbule).
  if (!has("contact_messages", "answered_at")) db.exec("ALTER TABLE contact_messages ADD COLUMN answered_at TEXT");
  // 2026-12-13: an issue goes out only once our team approves it (the user: "must be approved by us before sending").
  if (!has("newsletter_issues", "approved_at")) db.exec("ALTER TABLE newsletter_issues ADD COLUMN approved_at TEXT");
  if (!has("newsletter_issues", "approved_by")) db.exec("ALTER TABLE newsletter_issues ADD COLUMN approved_by TEXT REFERENCES users(id) ON DELETE SET NULL");
  if (!has("contact_messages", "answered_by")) db.exec("ALTER TABLE contact_messages ADD COLUMN answered_by TEXT REFERENCES users(id) ON DELETE SET NULL");
  // 2026-12-13: unsubscribing keeps the address with when they left, instead of deleting it (the user: "include people
  // that unsubscribed and when they did").
  const subscribersSql = tableSql(db, "newsletter_subscribers");
  if (subscribersSql && !subscribersSql.includes("'unsubscribed'")) rebuild(db, "newsletter_subscribers", (sql) => addToCheck(sql, "status", ["unsubscribed"]));
  if (!has("newsletter_subscribers", "unsubscribed_at")) db.exec("ALTER TABLE newsletter_subscribers ADD COLUMN unsubscribed_at TEXT");
  // Whose fault each refund was (the user, 2026-12-13: the Cases tab's refunds table). Older ones are worked out from the rest.
  if (!has("refunds", "fault")) db.exec("ALTER TABLE refunds ADD COLUMN fault TEXT CHECK (fault IN ('artist','learner','blurbule','nobody'))");
  // 2026-12-11: four style tags came off the list (lib/queries.ts STYLE_TAGS), so they come off every look and artist
  // profile that had them. Read first: an UPDATE takes the write lock even when it changes nothing.
  const retired = ["monolid-friendly", "hooded-eye techniques", "graphic liner", "cultural / traditional"];
  for (const [table, column, key] of [["looks", "style_tags", "id"], ["expert_profiles", "specialties", "user_id"]] as const) {
    const rows = db
      .prepare(`SELECT ${key} AS k, ${column} AS tags FROM ${table} WHERE ${retired.map(() => `${column} LIKE ?`).join(" OR ")}`)
      .all(...retired.map((t) => `%"${t}"%`)) as { k: string; tags: string }[];
    for (const r of rows) {
      let tags: unknown;
      try {
        tags = JSON.parse(r.tags);
      } catch {
        continue;
      }
      if (!Array.isArray(tags)) continue;
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`).run(JSON.stringify(tags.filter((t) => !retired.includes(t))), r.k);
    }
  }
  // 2026-12-11: artists can't cancel a session, only move it once by letting the learner choose a new time. One who
  // misses a session is hidden from learners until our team shows them again, and what they owe for it (the deductions
  // table, made by SCHEMA) comes off their next earnings.
  // `next build` opens the database in several workers at once, so another may add the same column a moment earlier.
  const addColumn = (table: string, column: string, type: string) => {
    if (has(table, column)) return;
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    } catch (err) {
      if (!has(table, column)) throw err;
    }
  };
  addColumn("bookings", "artist_moves", "INTEGER NOT NULL DEFAULT 0");
  addColumn("bookings", "move_asked_at", "TEXT");
  addColumn("expert_profiles", "hidden_at", "TEXT");
  addColumn("expert_profiles", "hidden_booking_id", "TEXT");
  addColumn("payments", "deducted_cents", "INTEGER NOT NULL DEFAULT 0");
  addColumn("payments", "hold_share", "INTEGER NOT NULL DEFAULT 0");
  // Same day: an artist confirms each time a learner asks for, within CONFIRM_HOURS, before the card is charged.
  addColumn("payments", "authorized_at", "TEXT");
  addColumn("payments", "released_at", "TEXT");
  addColumn("bookings", "requested_at", "TEXT");
  addColumn("bookings", "proposed_starts_at", "TEXT");
  addColumn("bookings", "proposed_ends_at", "TEXT");
  addColumn("bookings", "proposed_at", "TEXT");
  const paymentsSql = tableSql(db, "payments");
  if (paymentsSql && !paymentsSql.includes("'released'")) {
    rebuild(db, "payments", (sql) => addToCheck(sql, "status", ["authorized", "released"]));
  }
  const bookingsSql = tableSql(db, "bookings");
  if (bookingsSql && !bookingsSql.includes("'withdrawn'")) {
    rebuild(db, "bookings", (sql) => addToCheck(sql, "status", ["requested", "not_confirmed", "withdrawn"]));
  }
  // More kinds of notice: an artist asking to move a session, an artist told they missed one, and each step of a learner
  // asking for a time (a new booking or a new time) that the artist confirms or not.
  const noticeKinds = tableSql(db, "notifications");
  if (noticeKinds && !noticeKinds.includes("'move_not_confirmed'")) {
    rebuild(db, "notifications", (sql) =>
      addToCheck(sql, "kind", [
        "booking_move_asked", "booking_time_chosen", "session_missed", "booking_requested", "booking_confirmed",
        "booking_not_confirmed", "move_requested", "move_confirmed", "move_not_confirmed",
      ]),
    );
  }
  // Payouts (the user, 2026-12-11): an artist's payout account as Stripe sees it, a PayPal address where Stripe can't pay
  // out, the agreement to deductions being taken through Stripe, what's been taken that way, and payout notices.
  for (const c of ["paypal_email", "payout_bank", "payout_due", "payout_synced_at", "debit_consent_at", "debit_consent_version"]) {
    addColumn("expert_profiles", c, "TEXT");
  }
  addColumn("deductions", "recovered_cents", "INTEGER NOT NULL DEFAULT 0");
  addColumn("deductions", "recovered_at", "TEXT");
  addColumn("deductions", "recovery_ref", "TEXT");
  for (const c of ["title", "body", "path"]) addColumn("notifications", c, "TEXT");
  const profilesSql = tableSql(db, "expert_profiles");
  if (profilesSql && !profilesSql.includes("'paypal'")) {
    rebuild(db, "expert_profiles", (sql) => addToCheck(sql, "payout_status", ["pending", "restricted", "paypal"]));
  }
  const kindsSql = tableSql(db, "notifications");
  if (kindsSql && !kindsSql.includes("'payout'")) rebuild(db, "notifications", (sql) => addToCheck(sql, "kind", ["payout"]));
  // 2026-12-11: an artist is told when a new tutorial video is ready, or couldn't be used (lib/video-jobs.ts).
  const videoKinds = tableSql(db, "notifications");
  if (videoKinds && !videoKinds.includes("'look_video'")) rebuild(db, "notifications", (sql) => addToCheck(sql, "kind", ["look_video"]));
  // 2026-12-11: reports of looks and artists (lib/moderation.ts): a look our team took down, why an artist was hidden,
  // and the artist told either way.
  addColumn("looks", "removed_at", "TEXT");
  addColumn("looks", "removed_note", "TEXT");
  addColumn("looks", "held_at", "TEXT");
  addColumn("bookings", "checklist_reminded_at", "TEXT");
  // Sessions that end from now on need their artist's after-session checklist before they're paid (lib/checklists.ts).
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('checklists_since', ?)").run(new Date().toISOString());
  addColumn("expert_profiles", "hidden_note", "TEXT");
  const moderationKinds = tableSql(db, "notifications");
  if (moderationKinds && !moderationKinds.includes("'moderation'")) rebuild(db, "notifications", (sql) => addToCheck(sql, "kind", ["moderation"]));
  // 2026-12-12: session recordings are made smaller once our team has checked them (lib/video-jobs.ts).
  addColumn("recordings", "shrunk_at", "TEXT");
  addColumn("recordings", "shrink_attempts", "INTEGER NOT NULL DEFAULT 0");
  addColumn("recordings", "shrink_after", "TEXT");
  addColumn("recordings", "original_size", "INTEGER");
  // 2026-12-12: deleting a profile (lib/profile-delete.ts). An artist who owes Blurbule pays it by card first ('settle'
  // payments); an artist who leaves keeps their profile row, emptied, and the looks learners bought from them.
  addColumn("looks", "left_at", "TEXT");
  addColumn("expert_profiles", "left_at", "TEXT");
  const settleSql = tableSql(db, "payments");
  if (settleSql && !settleSql.includes("'settle'")) rebuild(db, "payments", (sql) => addToCheck(sql, "kind", ["settle"]));
  // 2026-12-12, Stripe and Wise (the user): no Stripe Connect or PayPal. Learners pay Blurbule through Stripe; artists are
  // paid by Wise, a sale or session at a time, 72 hours after it unless the learner reports a problem (lib/payouts.ts).
  // What an artist owes is a 'charge' in the ledger, charged to the card they saved (expert_profiles.card_*) at once.
  const ledgerSql = tableSql(db, "ledger");
  if (ledgerSql && !ledgerSql.includes("'charge'")) rebuild(db, "ledger", (sql) => addToCheck(sql, "type", ["charge"]));
  addColumn("ledger", "charge_key", "TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_charge_key ON ledger(charge_key) WHERE charge_key IS NOT NULL");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_payment ON ledger(payment_id)");
  // Who a 'settle' payment is from: an artist paying what they owe, or a learner paying for a dispute ruled not valid.
  addColumn("payments", "settle_side", "TEXT");
  // The payout that sent the artist's share of a sale (payouts.id); transfer_ref then reads 'wise:<payout id>'.
  addColumn("payments", "payout_id", "TEXT");
  // When the learner's 72 hours to report a problem with a session ended and the artist's pay for it was let go.
  addColumn("bookings", "pay_released_at", "TEXT");
  // Reminders sent 3 days and 1 day before a session (the user, 2026-12-12).
  addColumn("bookings", "reminded_3d_at", "TEXT");
  addColumn("bookings", "reminded_1d_at", "TEXT");
  // An artist can cancel now (the user, 2026-12-12). Cancelling within 24 hours was allowed for a while ('..._late'), then
  // ruled out ("less than 24h cancelation is not an option"); the status stays valid for any session that has it.
  const bookingSql = tableSql(db, "bookings");
  if (bookingSql && !bookingSql.includes("'cancelled_by_expert_late'")) {
    rebuild(db, "bookings", (sql) => addToCheck(sql, "status", ["cancelled_by_expert_late"]));
  }
  // The card an artist saved for what they may owe (Stripe: a customer and a saved payment method).
  for (const c of ["stripe_customer_id", "card_pm_id", "card_brand", "card_last4", "card_exp", "card_saved_at"]) {
    addColumn("expert_profiles", c, "TEXT");
  }
  // Reminders before a session (the user, 2026-12-12).
  const reminderKinds = tableSql(db, "notifications");
  if (reminderKinds && !reminderKinds.includes("'session_reminder'")) rebuild(db, "notifications", (sql) => addToCheck(sql, "kind", ["session_reminder"]));
  addColumn("disputes", "ruling", "TEXT");
  addColumn("disputes", "ruled_at", "TEXT");
  addColumn("disputes", "ruled_by", "TEXT");
  // A decision on a report being carried out; whether Blurbule answered a dispute (another $15 lost if it then loses).
  addColumn("problem_reports", "claimed_at", "TEXT");
  addColumn("disputes", "answered", "INTEGER NOT NULL DEFAULT 0");
  // Payment details that need the artist (lib/payment-issues.ts): Wise refused a payout to their account (like
  // returned_at, nothing more goes to it until they save it again), the card expiry they've been told about, and when
  // they were last told their earnings are waiting for an account.
  addColumn("payout_accounts", "refused_at", "TEXT");
  // The cancellation rules a learner agreed to as they booked: when, and which wording (legal.CANCEL_POLICY_VERSION).
  addColumn("bookings", "policy_accepted_at", "TEXT");
  addColumn("bookings", "policy_version", "TEXT");
  // Moving a session (the user, 2026-12-12): whoever can't make it picks from the other's free times (lib/bookings.ts).
  addColumn("bookings", "free_times", "TEXT");
  addColumn("bookings", "free_times_at", "TEXT");
  addColumn("bookings", "move_lapsed_at", "TEXT");
  addColumn("bookings", "moved_at", "TEXT");
  // The time zone each side confirmed when they picked a time or said when they're free (the user, 2026-12-12).
  addColumn("bookings", "learner_timezone", "TEXT");
  addColumn("bookings", "artist_timezone", "TEXT");
  // A US bank account, or a Wise account's US dollar details (for artists without a US bank account).
  addColumn("payout_accounts", "method", "TEXT NOT NULL DEFAULT 'bank'");
  addColumn("expert_profiles", "card_warned", "TEXT");
  addColumn("expert_profiles", "account_nudged_at", "TEXT");
  // Which sale or session an email was about, so a case file lists only its own (the admin rework, 2026-12-12).
  addColumn("email_log", "ref_id", "TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_email_log_ref ON email_log(ref_id)");
  // When someone deleted a profile or their account, for the admin People page (the user, 2026-12-12). Deletions before
  // this have no date, except an artist profile's (expert_profiles.left_at), which fills in what it can.
  if (!has("users", "deleted_at")) {
    addColumn("users", "learner_left_at", "TEXT");
    addColumn("users", "artist_left_at", "TEXT");
    addColumn("users", "deleted_at", "TEXT");
    db.exec(`UPDATE users SET artist_left_at = (SELECT e.left_at FROM expert_profiles e WHERE e.user_id = users.id)
              WHERE artist_left_at IS NULL AND artist_since IS NULL AND EXISTS (SELECT 1 FROM expert_profiles e WHERE e.user_id = users.id AND e.left_at IS NOT NULL)`);
    db.exec("UPDATE users SET deleted_at = artist_left_at WHERE password_hash = 'deleted' AND deleted_at IS NULL AND artist_left_at IS NOT NULL");
  }
  // Suspending an account, and hiding a tutorial (an unpaid listing, say) from the admin People page (the user, 2026-12-12).
  addColumn("users", "suspended_at", "TEXT");
  addColumn("users", "suspended_note", "TEXT");
  addColumn("users", "suspend_hid", "INTEGER NOT NULL DEFAULT 0");
  addColumn("looks", "hidden_at", "TEXT");
  addColumn("looks", "hidden_note", "TEXT");
  // Live sessions are booked for a look, each with its own length and price, and a look can be a tutorial, live, or both
  // (the user, 2026-12-12). Artists who had switched live sessions on the old way, one length and price for everything,
  // keep it: it's copied onto each look they have on sale (the user's choice, "carry it over").
  if (!has("looks", "sell_live")) {
    addColumn("looks", "sell_tutorial", "INTEGER NOT NULL DEFAULT 1");
    addColumn("looks", "sell_live", "INTEGER NOT NULL DEFAULT 0");
    addColumn("looks", "live_minutes", "INTEGER");
    addColumn("looks", "live_price_cents", "INTEGER");
    db.exec(`UPDATE looks SET sell_live = 1,
                live_minutes = (SELECT e.live_minutes FROM expert_profiles e WHERE e.user_id = looks.expert_id),
                live_price_cents = (SELECT e.live_price_cents FROM expert_profiles e WHERE e.user_id = looks.expert_id)
              WHERE status = 'published' AND removed_at IS NULL AND left_at IS NULL
                AND EXISTS (SELECT 1 FROM expert_profiles e WHERE e.user_id = looks.expert_id AND e.live_enabled = 1
                              AND e.live_minutes IS NOT NULL AND e.live_price_cents IS NOT NULL)`);
  }
  // The look a session was booked for; none for sessions booked before looks were taught live.
  addColumn("bookings", "look_id", "TEXT REFERENCES looks(id) ON DELETE SET NULL");
  // Getting back what a bank dispute cost when it was the artist's fault (the user, 2026-12-13): their payout is stopped
  // if it hasn't reached them, then their card is charged, then it's something they owe. A payout being sent is held
  // for a few minutes (payouts.sending_at); what was got back, in words for the admin page (disputes.recovery).
  // Disputes ruled before this were settled the old way, at once.
  addColumn("payouts", "sending_at", "TEXT");
  if (!has("disputes", "recovered_at")) {
    addColumn("disputes", "recovery", "TEXT");
    addColumn("disputes", "recovered_at", "TEXT");
    db.exec("UPDATE disputes SET recovered_at = COALESCE(ruled_at, updated_at) WHERE ruling = 'artist' AND recovered_at IS NULL");
  }
  // One recovery at a time for a dispute: our team's ruling and the hourly jobs can reach it together (disputes.ts).
  addColumn("disputes", "recovering_at", "TEXT");
  // Chasing what's owed (the user, 2026-12-13): the last reminder, and what our team wrote off.
  addColumn("expert_profiles", "debt_reminded_at", "TEXT");
  addColumn("learner_charges", "reminded_at", "TEXT");
  addColumn("learner_charges", "written_off_at", "TEXT");
  addColumn("learner_charges", "written_off_by", "TEXT REFERENCES users(id) ON DELETE SET NULL");
  addColumn("learner_charges", "written_off_note", "TEXT");
  // Whether a card payment was real money: Stripe with a live key (payments.STRIPE_LIVE). Only those are paid out by a
  // real Wise transfer, and test ones only by the stand-in, so test money never becomes a real payout.
  addColumn("payments", "livemode", "INTEGER NOT NULL DEFAULT 0");
  // Reminders as evidence (the user, 2026-12-13): which reminder an email was (reminders, made by SCHEMA), and the email
  // service's own id for it, to look it up there.
  addColumn("email_log", "reminder_id", "TEXT");
  addColumn("email_log", "provider_id", "TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_email_log_reminder ON email_log(reminder_id)");
  // A learner who can't make a session within 24 hours (the user, 2026-12-13): it goes ahead as a recording for them, and
  // the artist is told ('learner_away'). A session neither of them joined: 'no_show_both', the learner refunded less our costs.
  addColumn("bookings", "learner_away_at", "TEXT");
  const missedSql = tableSql(db, "bookings");
  if (missedSql && !missedSql.includes("'no_show_both'")) rebuild(db, "bookings", (sql) => addToCheck(sql, "status", ["no_show_both"]));
  const awayKinds = tableSql(db, "notifications");
  if (awayKinds && !awayKinds.includes("'learner_away'")) rebuild(db, "notifications", (sql) => addToCheck(sql, "kind", ["learner_away"]));
  // Our team can take a tutorial's Verified badge off (the user, 2026-12-13: a later complaint doesn't remove it, "but we
  // have the option to remove it"). It's off for the video that was up then (badge_removed_video) until they put it
  // back; a new video can earn it again. The note says why, for the activity log.
  addColumn("looks", "badge_removed_at", "TEXT");
  addColumn("looks", "badge_removed_by", "TEXT REFERENCES users(id) ON DELETE SET NULL");
  addColumn("looks", "badge_removed_video", "TEXT");
  addColumn("looks", "badge_removed_note", "TEXT");
}

/** Adds `values` to a column's CHECK (col IN (...)) list in a CREATE statement, leaving the ones it has. */
function addToCheck(sql: string, column: string, values: string[]) {
  return sql.replace(new RegExp(`(\\b${column}\\s+TEXT[^,]*?CHECK \\(${column} IN \\()([^)]*)(\\)\\))`), (all, open: string, list: string, close: string) => {
    const missing = values.filter((v) => !list.includes(`'${v}'`));
    return missing.length ? `${open}${list},${missing.map((v) => `'${v}'`).join(",")}${close}` : all;
  });
}

/** A table's CREATE statement as the database holds it, or undefined when there's no such table. */
const tableSql = (db: DatabaseSync, table: string) =>
  (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string } | undefined)?.sql;

/**
 * Remakes a table from its own definition after `change` edits it, for what SQLite can't alter in place, like a CHECK.
 * Column for column (`fill` sets a new column in ${table}_new), foreign keys off while the old and new tables swap and
 * checked before committing. Triggers and indexes go with the old table: SCHEMA makes the indexes again here, and
 * migrate() its triggers. The table is read once the write lock is held, so when two processes start it at once (the
 * workers of `next build`), the second finds it already changed and leaves it.
 */
function rebuild(db: DatabaseSync, table: string, change: (sql: string) => string, fill?: string) {
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec("BEGIN IMMEDIATE");
  try {
    const sql = tableSql(db, table);
    const changed = sql && change(sql);
    if (!sql || !changed || changed === sql) {
      db.exec("COMMIT");
      return;
    }
    const create = changed.replace(new RegExp(`^CREATE TABLE (IF NOT EXISTS )?"?${table}"?`), `CREATE TABLE ${table}_new`);
    if (!create.startsWith(`CREATE TABLE ${table}_new`)) throw new Error(`Couldn't read how ${table} is made.`);
    const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => `"${c.name}"`).join(", ");
    db.exec(create);
    db.exec(`INSERT INTO ${table}_new (${cols}) SELECT ${cols} FROM ${table}`);
    // A new column's values, set in the same transaction so the table is never left without them.
    if (fill) db.exec(fill);
    db.exec(`DROP TABLE ${table}`);
    db.exec(`ALTER TABLE ${table}_new RENAME TO ${table}`);
    if ((db.prepare("PRAGMA foreign_key_check").all() as unknown[]).length) throw new Error(`Remaking ${table} broke a reference.`);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
  db.exec(SCHEMA);
}

// One connection per server process (survives dev hot reloads).
export const db: DatabaseSync = globalThis.__mmuDb ?? (globalThis.__mmuDb = open());

// 2026-12-12: when someone chose their time zone themselves, not just the one their browser gave when they signed up (the
// user: "make sure someone cant save hours without noting their timezone"). Checked whenever this file loads, so a server
// that's already running gets it too; `next build` opens the database in several workers, so one may add it first.
{
  const hasZoneSet = () => (db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "timezone_set_at");
  if (!hasZoneSet()) {
    try {
      db.exec("ALTER TABLE users ADD COLUMN timezone_set_at TEXT");
    } catch (err) {
      if (!hasZoneSet()) throw err;
    }
  }
}

// 2026-12-13, the admin Affiliates page's record of the stores artists link to: our team's notes on each store
// (store_notes, made by SCHEMA) and when each product link was added. A column added to a table can't default to the
// time, so a trigger stamps new links; links from before then take their tutorial's start. Checked whenever this file
// loads, like the time zone above.
{
  db.exec(SCHEMA.match(/CREATE TABLE IF NOT EXISTS store_notes \([\s\S]*?\n\);/)![0]);
  const hasAdded = () => (db.prepare("PRAGMA table_info(look_products)").all() as { name: string }[]).some((c) => c.name === "created_at");
  if (!hasAdded()) {
    try {
      tx(() => {
        // Looked at again once the write lock is held: another worker of `next build` may have added it meanwhile.
        if (hasAdded()) return;
        db.exec("ALTER TABLE look_products ADD COLUMN created_at TEXT");
        db.exec("UPDATE look_products SET created_at = (SELECT l.created_at FROM looks l WHERE l.id = look_products.look_id)");
      });
    } catch (err) {
      if (!hasAdded()) throw err;
    }
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS look_products_added AFTER INSERT ON look_products FOR EACH ROW WHEN NEW.created_at IS NULL
           BEGIN UPDATE look_products SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE rowid = NEW.rowid; END`);
}


type Param = SQLInputValue | boolean | undefined;
const norm = (params: Param[]) =>
  params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p));

export function one<T>(sql: string, ...params: Param[]): T | undefined {
  const row = db.prepare(sql).get(...norm(params));
  // node:sqlite returns null-prototype objects; copy into plain objects so they can cross to Client Components.
  return row ? ({ ...row } as T) : undefined;
}

export function all<T>(sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...norm(params)).map((r) => ({ ...r }) as T);
}

export function run(sql: string, ...params: Param[]) {
  return db.prepare(sql).run(...norm(params));
}

/** Runs fn inside a transaction; rolls back if it throws. */
export function tx<T>(fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
