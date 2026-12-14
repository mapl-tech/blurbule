import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { shortlist } from "@/lib/queries";
import { UNDERTONE_ANSWERS, isShades } from "@/lib/face";

// Public: lets someone see real matches before creating an account. Nothing is stored.
const schema = z.object({
  /** One shade, or two side by side. */
  shades: z.array(z.number().int()).refine(isShades, "One shade, or two side by side"),
  undertone: z.enum(UNDERTONE_ANSWERS),
  /** Breaks ties only: between equal scores, artists with this skin type come first. */
  skinType: z.enum(["normal", "dry", "oily", "combination"]).nullable().optional(),
  features: z.record(z.string(), z.string()),
  measurements: z.record(z.string(), z.number()).nullable().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid profile" }, { status: 400 });
  const d = parsed.data;
  // Someone signed in who also teaches isn't shown themselves.
  const viewer = await getCurrentUser();
  const matches = await shortlist({
    shades: d.shades,
    undertone: d.undertone,
    skinType: d.skinType ?? null,
    features: d.features,
    measurements: (d.measurements as never) ?? null,
  }, viewer?.id);
  return Response.json({
    count: matches.length,
    top: matches.slice(0, 3).map((m) => ({
      id: m.id,
      name: m.name,
      score: m.score,
      // File ids, as the match cards take them: the artist's top look, bare-faced and finished (its own two photos).
      before: m.cover_before,
      after: m.cover_after,
      reasons: m.reasons.map((r) => r.label),
    })),
  });
}
