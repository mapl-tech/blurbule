import type { ReactNode } from "react";

/**
 * Part of a member's portal: the side menu beside it on a computer (PortalFrame). The list opens in the portal used
 * last; a booking's pages have their own frame (sessions/[id]/layout.tsx), in the portal of the person's part in it.
 */
export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
