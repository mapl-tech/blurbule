import { z } from "zod";
import { getCurrentUser, hasSide } from "@/lib/auth";
import { run, nowIso, tx } from "@/lib/db";
import { saveUpload, deleteFile, UploadError } from "@/lib/files";
import { getFaceProfile } from "@/lib/queries";
import { FEATURES, FEATURE_KEYS, UNDERTONE_ANSWERS, isShades, shadeColumns } from "@/lib/face";
import { FACE_CONSENT_VERSION } from "@/lib/legal";

const featureSchema = z
  .record(z.string(), z.string())
  .refine((f) => FEATURE_KEYS.every((k) => (FEATURES[k].options as readonly string[]).includes(f[k])), "Every feature needs a valid choice");

const dataSchema = z.object({
  /** One shade, or two side by side. */
  shades: z.array(z.number().int()).refine(isShades, "One shade, or two side by side"),
  undertone: z.enum(UNDERTONE_ANSWERS),
  /** Null: not sure yet. */
  skinType: z.enum(["normal", "dry", "oily", "combination"]).nullable().optional().default(null),
  features: featureSchema,
  detected: z.record(z.string(), z.string()).optional().default({}),
  measurements: z.record(z.string(), z.number()).nullable().optional(),
  consent: z.literal(true),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Please log in first." }, { status: 401 });

  const form = await req.formData();
  let data: unknown;
  try {
    data = JSON.parse(String(form.get("data") ?? "{}"));
  } catch {
    data = null;
  }
  const parsed = dataSchema.safeParse(data);
  if (!parsed.success) return Response.json({ error: "Some profile details are missing. Please go back and check each step." }, { status: 400 });
  // Which side the photos are for: an artist's are shown on their profile, a learner's stay private.
  const side = form.get("side") === "artist" ? "artist" : "learner";
  if (!hasSide(user, side)) {
    return Response.json({ error: side === "artist" ? "Start teaching first, then add your artist photo." : "Start learning first, then add your photo." }, { status: 403 });
  }

  // One photo, straight on. Side photos from before are let go when it's replaced.
  const front = form.get("front");
  if (!(front instanceof File) || front.size === 0) return Response.json({ error: "Add your photo, then save." }, { status: 400 });

  try {
    const photo = (await saveUpload(user, "bare_photo", front)).id;

    const old = await getFaceProfile(user.id, side);
    const d = parsed.data;
    await tx(async () => {
      await run(
        `INSERT INTO face_profiles (user_id, side, skin_depth, skin_depth_2, undertone, skin_type, features, detected, measurements, photo_front, photo_left, photo_right, consent_at, consent_version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, side) DO UPDATE SET skin_depth=excluded.skin_depth, skin_depth_2=excluded.skin_depth_2, undertone=excluded.undertone,
           skin_type=excluded.skin_type, features=excluded.features,
           detected=excluded.detected, measurements=excluded.measurements, photo_front=excluded.photo_front,
           photo_left=excluded.photo_left, photo_right=excluded.photo_right, consent_at=excluded.consent_at,
           consent_version=excluded.consent_version, updated_at=excluded.updated_at`,
        user.id, side, ...shadeColumns(d.shades), d.undertone, d.skinType, JSON.stringify(d.features), JSON.stringify(d.detected),
        d.measurements ? JSON.stringify(d.measurements) : null, photo, null, null, nowIso(), FACE_CONSENT_VERSION, nowIso(),
      );
    });
    if (old) for (const id of [old.photo_front, old.photo_left, old.photo_right]) await deleteFile(id);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof UploadError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
