import "server-only";
import { cache } from "react";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { ImageResponse } from "next/og";
import { one } from "./db";
import { LISTED } from "./card-sql";
import { getFile } from "./files";
import { getBytes } from "./storage";

/**
 * A look's link preview (the user, 2026-12-31: "link previews should show the look's after photo"): the picture chat apps
 * and social sites show when someone shares a look's link. 1200 × 630, as they all take it: the look's finished photo
 * beside its name and its artist's first name, in the site's own colours, letters and logo.
 *
 * Only for a look anyone may open (SHAREABLE): published (so not a draft, nor off sale until fixed, nor removed or deleted,
 * which all go back to drafts), its artist on show with their tax information in. Only ever its finished photo
 * (looks.photo_front): never the before photo, a face profile photo, or anything of a draft. Every other look keeps the
 * site's own picture (app/opengraph-image.jpg).
 */

export const SHARE_CARD_SIZE = { width: 1200, height: 630 } as const;

/** The SQL a look passes to be shared, `l` the look and `e` its artist's profile. */
const SHAREABLE = `l.status = 'published' AND l.deleted_at IS NULL AND l.photo_front IS NOT NULL AND e.hidden_at IS NULL AND ${LISTED("e")}`;

export type ShareableLook = { id: string; title: string; photo_front: string; artist: string };

/** The look, if it may be shared, with its artist's first name. Read once per page (React's cache): its title asks too. */
export const shareableLook = cache(async (id: string): Promise<ShareableLook | undefined> =>
  one<ShareableLook>(
    `SELECT l.id, l.title, l.photo_front, u.display_name AS artist
       FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id JOIN users u ON u.id = l.expert_id
      WHERE l.id = ? AND ${SHAREABLE}`,
    id,
  ),
);

/** What the picture is drawn from (its photo and its words), in 12 characters: it changes when any of them does. */
export const shareCardVersion = (look: Pick<ShareableLook, "photo_front" | "title" | "artist">) =>
  createHash("sha256").update(`${look.photo_front}\n${look.title}\n${look.artist}`).digest("base64url").slice(0, 12);

/** Where a look's preview picture is, with its version, so a changed photo or name is a new address apps fetch afresh. */
export const shareCardPath = (look: Pick<ShareableLook, "id" | "photo_front" | "title" | "artist">) => `/looks/${look.id}/share-card?v=${shareCardVersion(look)}`;

/** The words that go with the picture, for its alt text and the preview's description. */
export const shareCardWords = (look: Pick<ShareableLook, "title" | "artist">) => ({
  alt: `${look.title}: the finished look, by ${look.artist} on Blurbule`,
  byline: `by ${look.artist} on Blurbule`,
});

// The site's letters (Poppins Bold for headlines, Inter for text) and logo, kept beside this file's code
// (next.config.ts traces src/assets/share-card into the server bundle). Read once per server.
const ASSETS = join(process.cwd(), "src", "assets", "share-card");
let assets: Promise<{ poppins: Buffer; inter: Buffer; logo: string }> | undefined;
function loadAssets() {
  assets ??= Promise.all([
    readFile(join(ASSETS, "Poppins-Bold.ttf")),
    readFile(join(ASSETS, "Inter-Medium.ttf")),
    readFile(join(ASSETS, "logo.png")),
  ]).then(([poppins, inter, logo]) => ({ poppins, inter, logo: `data:image/png;base64,${logo.toString("base64")}` }));
  assets.catch(() => (assets = undefined));
  return assets;
}

const COCOA = "#3a1d19";
const COCOA_2 = "#74514a";
const CREAM = "#fff8f1";
const PEACH = "#ffe6dc";
const CORAL_INK = "#b4321b";

// The photo's box: selfie-shaped (3:4), as every look photo on the site is.
const PHOTO = { width: 408, height: 544 } as const;

/** The title's size: smaller as it gets longer, so a long name still fits in three lines. */
const titleSize = (title: string) => (title.length <= 22 ? 76 : title.length <= 40 ? 64 : 54);

/**
 * The picture as a JPEG (about a tenth of the PNG's size: previews load fast on a phone), or null when the look can't be
 * shared or its photo isn't in storage.
 */
export async function renderShareCard(look: ShareableLook): Promise<Buffer | null> {
  const file = await getFile(look.photo_front);
  if (!file || file.kind !== "look_photo") return null;
  const source = await getBytes(file.path);
  if (!source) return null;
  // Upright from its EXIF, cropped to the box from the top third (faces sit high in a selfie), and stripped of metadata.
  const photo = await sharp(source)
    .rotate()
    .resize({ width: PHOTO.width * 2, height: PHOTO.height * 2, fit: "cover", position: "attention" })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
  const { poppins, inter, logo } = await loadAssets();
  const { byline } = shareCardWords(look);
  const png = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", background: CREAM, padding: "0 64px 0 72px" }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", paddingRight: 48, height: "100%" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn into a picture, not shown on a page */}
          <img src={logo} width={188} height={128} alt="" style={{ marginBottom: 40, marginLeft: -8 }} />
          <div style={{ display: "flex" }}>
            <span style={{ background: PEACH, color: CORAL_INK, fontFamily: "Inter", fontSize: 22, letterSpacing: 1.6, padding: "8px 20px", borderRadius: 999 }}>
              SHARED WITH YOU
            </span>
          </div>
          <div
            style={{
              marginTop: 24,
              fontFamily: "Poppins",
              fontSize: titleSize(look.title),
              lineHeight: 1.08,
              letterSpacing: -1.5,
              color: COCOA,
              display: "block",
              lineClamp: 3,
            }}
          >
            {look.title}
          </div>
          <div style={{ marginTop: 22, fontFamily: "Inter", fontSize: 30, color: COCOA_2 }}>{byline}</div>
        </div>
        <div
          style={{
            width: PHOTO.width,
            height: PHOTO.height,
            display: "flex",
            position: "relative",
            borderRadius: 28,
            overflow: "hidden",
            boxShadow: "0 24px 48px -24px rgba(58, 29, 25, 0.45)",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn into a picture, not shown on a page */}
          <img src={`data:image/jpeg;base64,${photo.toString("base64")}`} width={PHOTO.width} height={PHOTO.height} alt="" style={{ objectFit: "cover" }} />
          <span
            style={{
              position: "absolute",
              right: 18,
              bottom: 18,
              background: "#fff",
              color: COCOA,
              fontFamily: "Inter",
              fontSize: 22,
              padding: "6px 18px",
              borderRadius: 999,
            }}
          >
            After
          </span>
        </div>
      </div>
    ),
    {
      ...SHARE_CARD_SIZE,
      fonts: [
        { name: "Poppins", data: poppins, weight: 700, style: "normal" },
        { name: "Inter", data: inter, weight: 500, style: "normal" },
      ],
    },
  );
  return sharp(Buffer.from(await png.arrayBuffer())).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}
