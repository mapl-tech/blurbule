import type { ReactNode } from "react";
import { PortalFrame } from "@/components/PortalFrame";

/** Part of the Learner portal: its side menu beside it on a computer (PortalFrame). */
export default function Layout({ children }: { children: ReactNode }) {
  return <PortalFrame side="learner">{children}</PortalFrame>;
}
