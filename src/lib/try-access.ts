import "server-only";
import { one } from "./db";
import { TAX_GIVEN } from "./card-sql";

/**
 * Whether a signed-in member may see a Try's photo (lib/tries.ts): it's a Try's, on a published look whose artist is on
 * show with their tax information in, not hidden by our team, and neither member has blocked the other. Its poster and
 * our team always may (files.canAccessFile checks those first). Kept apart from lib/tries.ts, which lib/files.ts can't
 * import without importing itself.
 */
export async function canSeeTryPhoto(fileId: string, viewerId: string) {
  return !!(await one(
    `SELECT 1 FROM tries t JOIN looks l ON l.id = t.look_id JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE t.photo_file = ? AND t.hidden_at IS NULL AND l.status = 'published' AND l.deleted_at IS NULL AND e.hidden_at IS NULL AND ${TAX_GIVEN("e")}
        AND NOT EXISTS (SELECT 1 FROM member_blocks mb WHERE (mb.blocker_id = ? AND mb.blocked_id = t.user_id) OR (mb.blocker_id = t.user_id AND mb.blocked_id = ?))`,
    fileId, viewerId, viewerId,
  ));
}
