/**
 * A path on this site, or null: where to go next, or the page someone came from. "//host" and "/\host" would leave the
 * site, and so would "/<tab>/host", because browsers drop tabs and line breaks from an address before reading it, so no
 * control characters are allowed anywhere in it.
 */
export function sitePathOrNull(value: unknown, max = 2000): string | null {
  return typeof value === "string" && value.length <= max && /^\/(?![/\\])/.test(value) && !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null;
}
