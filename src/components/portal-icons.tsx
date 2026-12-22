import type { ReactElement } from "react";
import type { PortalIcon } from "@/lib/portal";
import {
  Bank,
  Bell,
  Bookmark,
  Calendar,
  Camera,
  CardStack,
  Compass,
  Coins,
  Face,
  Home,
  Person,
  PlaySquare,
  PlusCircle,
  Receipt,
  Shield,
  Swap,
  UserCircle,
} from "@/components/icons";

/** The icon beside each place in a portal, in the side menu and the header's portal menu. */
export const PORTAL_ICONS: Record<PortalIcon, (p: { className?: string }) => ReactElement> = {
  home: Home,
  matches: CardStack,
  browse: Compass,
  saved: Bookmark,
  library: PlaySquare,
  sessions: Camera,
  payments: Receipt,
  bell: Bell,
  face: Face,
  account: UserCircle,
  looks: PlaySquare,
  calendar: Calendar,
  coins: Coins,
  bank: Bank,
  person: Person,
  shield: Shield,
  swap: Swap,
  plus: PlusCircle,
};
