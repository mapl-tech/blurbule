// Everyone gives a first and a last name. Other people only ever see the first: an artist's on their cards, pages and
// bookings; a learner's on an artist's bookings and in a live session. The full name is private to the person and our
// team. The users table keeps the first name in display_name too, since that's the column every page reads.

/** The longest first or last name. */
export const NAME_MAX = 40;

/** A full name from its parts, for emails, receipts and the team. */
export const joinName = (first: string, last: string) => `${first.trim()} ${last.trim()}`.trim();

/** The first word of a full name, for the odd place that only has a full name to go on. */
export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? "";
}

/** SQL for the same thing. `col` is the full-name column. */
export const FIRST_NAME_SQL = (col: string) =>
  `CASE WHEN instr(trim(${col}), ' ') > 0 THEN substr(trim(${col}), 1, instr(trim(${col}), ' ') - 1) ELSE trim(${col}) END`;
