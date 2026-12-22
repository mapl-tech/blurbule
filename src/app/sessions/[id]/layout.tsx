import { PortalFrame } from "@/components/PortalFrame";
import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import type { Side } from "@/lib/sides";

/**
 * A booking's pages (the session, its room, moving it): in the portal of the person's part in it, the Learner portal for
 * whoever booked it and the Artist portal for the artist, whichever they used last. Someone who learns and teaches
 * otherwise saw their own booking as a learner inside the Artist portal's menu.
 */
export default function SessionLayout({ children, params }: LayoutProps<"/sessions/[id]">) {
  return <PortalFrame side={partIn(params)}>{children}</PortalFrame>;
}

async function partIn(params: Promise<{ id: string }>): Promise<Side | undefined> {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);
  if (!user) return undefined;
  const b = await one<{ user_id: string; expert_id: string }>("SELECT user_id, expert_id FROM bookings WHERE id = ?", id);
  if (!b) return undefined;
  return b.user_id === user.id ? "learner" : b.expert_id === user.id ? "artist" : undefined;
}
