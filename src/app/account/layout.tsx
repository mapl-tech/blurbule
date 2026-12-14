import type { ReactNode } from "react";
import { PortalFrame } from "@/components/PortalFrame";

/** Part of a member's portal: the side menu beside it on a computer (PortalFrame). */
export default function Layout({ children }: { children: ReactNode }) {
  return <PortalFrame>{children}</PortalFrame>;
}
