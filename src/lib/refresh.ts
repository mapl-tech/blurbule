import { refresh as nextRefresh } from "next/cache";

/**
 * Next's refresh(), for Server Actions: the page the action came from shows what changed. Once the browser has gone (the
 * tab was closed, or it moved on while the action ran), Next refuses and throws, which stopped actions halfway: an
 * artist's card charged again with no admin log entry, say, or tax information saved without its waiting payouts sent.
 * There's no page left to refresh then, so it's skipped and the action carries on. Anything else Next throws is thrown.
 */
export function refresh() {
  try {
    nextRefresh();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("refresh can only be called from within a Server Action")) return;
    throw err;
  }
}
