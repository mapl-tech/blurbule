import { z } from "zod";
import { hasSide, type User } from "@/lib/auth";
import { all, run, nowIso, tx } from "@/lib/db";
import { saveUpload, UploadError } from "@/lib/files";
import { deleteUnlessFacePhoto } from "@/lib/queries";
import { SIDES } from "@/lib/sides";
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

/** What saving a face profile answers: the body to send and its status. */
export type FaceSaveAnswer = { body: { ok: true } | { error: string }; status: number };

const answer = (body: FaceSaveAnswer["body"], init?: { status: number }): FaceSaveAnswer => ({ body, status: init?.status ?? 200 });

/**
 * Saves a face profile from the face profile steps' form: one photo, straight on, for every profile the person has, and
 * the answers they confirmed. The site's steps (api/face-profile) and the iPhone app's (api/app/face-profile) both save
 * through here, so the same checks give the same answers.
 */
export async function saveFaceProfile(user: User, form: FormData): Promise<FaceSaveAnswer> {
  let data: unknown;
  try {
    data = JSON.parse(String(form.get("data") ?? "{}"));
  } catch {
    data = null;
  }
  const parsed = dataSchema.safeParse(data);
  if (!parsed.success) return answer({ error: "Some profile details are missing. Please go back and check each step." }, { status: 400 });
  // One photo for every profile they have (the user, 2026-12-14: "only one picture will be taken whether they have 1 or 2
  // profiles"), and the page says which uses its consent box covered: all of them, or nothing is saved. A page opened
  // before they added a profile covered fewer (an older page sends `side`).
  const sides = SIDES.filter((s) => hasSide(user, s));
  if (!sides.length) return answer({ error: "Start learning or teaching first, then add your photo." }, { status: 403 });
  const agreed = String(form.get("for") ?? form.get("side") ?? "").split(",");
  if (!sides.every((s) => agreed.includes(s))) {
    return answer({ error: "Your account has changed since this page opened. Refresh the page, then tick the box and save again." }, { status: 409 });
  }

  // One photo, straight on. Side photos from before are let go when it's replaced.
  const front = form.get("front");
  if (!(front instanceof File) || front.size === 0) return answer({ error: "Add your photo, then save." }, { status: 400 });

  try {
    const photo = (await saveUpload(user, "bare_photo", front)).id;

    const old = await all<{ photo_front: string | null; photo_left: string | null; photo_right: string | null }>(
      "SELECT photo_front, photo_left, photo_right FROM face_profiles WHERE user_id = ?",
      user.id,
    );
    const d = parsed.data;
    const now = nowIso();
    await tx(async () => {
      for (const side of sides) {
        await run(
          `INSERT INTO face_profiles (user_id, side, skin_depth, skin_depth_2, undertone, skin_type, features, detected, measurements, photo_front, photo_left, photo_right, consent_at, consent_version, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, side) DO UPDATE SET skin_depth=excluded.skin_depth, skin_depth_2=excluded.skin_depth_2, undertone=excluded.undertone,
             skin_type=excluded.skin_type, features=excluded.features,
             detected=excluded.detected, measurements=excluded.measurements, photo_front=excluded.photo_front,
             photo_left=excluded.photo_left, photo_right=excluded.photo_right, consent_at=excluded.consent_at,
             consent_version=excluded.consent_version, updated_at=excluded.updated_at`,
          user.id, side, ...shadeColumns(d.shades), d.undertone, d.skinType, JSON.stringify(d.features), JSON.stringify(d.detected),
          d.measurements ? JSON.stringify(d.measurements) : null, photo, null, null, now, FACE_CONSENT_VERSION, now,
        );
      }
    });
    await deleteUnlessFacePhoto(old.flatMap((o) => [o.photo_front, o.photo_left, o.photo_right]));
    return answer({ ok: true });
  } catch (err) {
    if (err instanceof UploadError) return answer({ error: err.message }, { status: 400 });
    throw err;
  }
}
