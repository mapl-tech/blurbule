import { connection } from "next/server";
import { one } from "@/lib/db";
import { BeforeAfter } from "@/components/ui";

type Pick = { name: string; before: string | null; after: string | null };

/** A real before and after beside the sign-in forms, from 1024px up: what the account is for. No caption: the photos say it. */
export async function AuthShowcase({ order }: { order: "newest" | "oldest" }) {
  await connection();
  const look = await one<Pick>(
    `SELECT u.display_name AS name, l.photo_before AS before, l.photo_front AS after
       FROM looks l JOIN users u ON u.id = l.expert_id JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.status = 'published' AND e.hidden_at IS NULL AND l.photo_front IS NOT NULL AND l.photo_before IS NOT NULL
      ORDER BY l.published_at ${order === "newest" ? "DESC" : "ASC"} LIMIT 1`,
  );
  if (!look) return null;
  return <BeforeAfter before={look.before} after={look.after} name={look.name} size="lg" />;
}
