"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Image, { getImageProps } from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { depthName, shadesName, shadesQuery, skinHex } from "@/lib/face";
import { TONE_FACES } from "@/lib/tone-faces";
import { preloadFaceReader, readSkinPhoto, type SkinPhoto, type SkinReading } from "@/lib/faceScan";
import { saveShades } from "@/app/actions/profile";
import { prepareImage } from "@/components/PhotoSlot";
import { PhotoSource } from "@/components/PhotoSource";
import { ShadePicker } from "@/components/SkinTonePicker";
import { noFaceNote, SkinSpotPhoto, SPOT_NOTE_TONE, spotNote, wholeFaceNote, type Spot, type SpotNote } from "@/components/SkinSpotPhoto";
import { CheckCircle, Lock } from "@/components/icons";

/**
 * Who is looking, for saving: someone signed out, someone whose profile can take the shades, or someone signed in who
 * hasn't set up their face profile yet (a learner or an artist), who finishes it with the shades filled in.
 */
export type FinderAccount = "guest" | "profile" | "learner-setup" | "artist-setup";

/** How to take a photo the finder reads well, under the camera's picture. */
const CAMERA_TIP = "Face a window and look straight at the camera, with your face inside the outline.";

/** The faces under the shades are 80px wide; fetched ahead at this size, they're the files the page then shows. */
const FACE_SIZES = "80px";

/**
 * Every shade's face, fetched once the page has settled, so a face is there the moment its shade is chosen instead of
 * loading in after it (the user, 2026-12-21: "when choosing my shade the selection glitches"). Ten small pictures.
 */
function warmShadeFaces() {
  for (const face of Object.values(TONE_FACES)) {
    if (!face) continue;
    const { props } = getImageProps({ src: face, alt: "", fill: true, sizes: FACE_SIZES });
    const img = new window.Image();
    img.sizes = props.sizes ?? FACE_SIZES;
    if (props.srcSet) img.srcset = props.srcSet;
    img.src = props.src;
  }
}

/**
 * Add a photo, get placed on one shade, or two side by side. The photo is read on this device (re-encoded locally,
 * never uploaded): the whole face first, then any spot the person taps, drags the ring to, or moves it to with the arrow
 * keys. Each shade chosen shows on a face, to compare with. The shades live in the address bar, so shades in a shared
 * link arrive already set and the way on to matching carries them; once confirmed, they can be saved to the person's
 * profile, so next time there's nothing to find.
 *
 * One calm card (the user, 2026-12-20: "Make this page award winning and not distracting"): the photo on one side and
 * the shades on the other, the same height, with what was found and the way to keep it under the shades.
 */
export function SkinToneFinder({
  shades: shownShades,
  saved,
  account,
}: {
  /** The shades in the address bar, or else the ones saved to the person's profile. */
  shades: number[] | null;
  saved: number[] | null;
  account: FinderAccount;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [shades, setShades] = useState(shownShades ?? []);
  // Follow the address bar too (back and forward) without undoing a choice made here.
  const [fromUrl, setFromUrl] = useState(shownShades?.join() ?? "");
  if (fromUrl !== (shownShades?.join() ?? "")) {
    setFromUrl(shownShades?.join() ?? "");
    setShades(shownShades ?? []);
  }

  const [url, setUrl] = useState<string | null>(null);
  const [reader, setReader] = useState<SkinPhoto | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [reading, setReading] = useState<SkinReading | null>(null);
  const [usingFace, setUsingFace] = useState(false);
  const [note, setNote] = useState<SpotNote | null>(null);
  const job = useRef(0);

  // The photo's object URL goes when it's replaced, removed, or the page is left.
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warmShadeFaces, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warmShadeFaces, 800);
    return () => window.clearTimeout(id);
  }, []);

  function show(list: number[]) {
    startTransition(() => router.replace(`/skin-tone?${shadesQuery(list)}`, { scroll: false }));
  }

  function choose(list: number[]) {
    setShades(list);
    show(list);
  }

  function readWholeFace(r: SkinPhoto) {
    if (!r.face.ok) return;
    const read = r.face.reading;
    setSpot(r.face.spot);
    setUsingFace(true);
    setReading(read);
    setShades(read.shades);
    show(read.shades);
    setNote(wholeFaceNote(read));
  }

  /** Reads the spot at (x, y); `settle` is the end of a gesture, when the address bar and the announcement catch up. */
  function readSpot(x: number, y: number, settle: boolean) {
    if (!reader) return;
    const read = reader.at(x, y);
    setSpot({ x, y });
    if (!read) return;
    setUsingFace(false);
    setReading(read);
    setShades(read.shades);
    if (!settle) return;
    show(read.shades);
    setNote(spotNote(read, reader));
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const mine = ++job.current;
    setNote({ tone: "working", text: "Reading your photo…" });
    let prepared;
    try {
      prepared = await prepareImage(file);
    } catch {
      if (mine === job.current) setNote({ tone: "error", text: "This photo couldn’t be opened here. Try a JPG or PNG." });
      return;
    }
    if (mine !== job.current) return URL.revokeObjectURL(prepared.url);
    setUrl(prepared.url);
    setReader(null);
    setSpot(null);
    setReading(null);
    const r = await readSkinPhoto(prepared.img);
    if (mine !== job.current) return;
    setReader(r);
    if (r.face.ok) return readWholeFace(r);
    // Spots can still be read: start the ring in the middle, where a close-up of a cheek or jaw will be.
    setSpot({ x: 0.5, y: 0.5 });
    setUsingFace(false);
    const read = r.at(0.5, 0.5);
    setReading(read);
    if (read) {
      setShades(read.shades);
      show(read.shades);
    }
    setNote(noFaceNote(r.face.reason));
  }

  function removePhoto() {
    job.current++;
    setUrl(null);
    setReader(null);
    setSpot(null);
    setReading(null);
    setNote(null);
  }

  // Signing up from here takes a photo in which a face was found (the user, 2026-12-12: "i shouldnt be able to sign up
  // without a photo here"); picking a shade by hand alone isn't enough.
  const facePhoto = !!reader?.face.ok;

  return (
    <div className="sf mt-10 md:mt-12">
      <div className="sf-panes">
        <div
          id="shade-photo"
          className="sf-photo scroll-mt-24"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFile(e.dataTransfer.files?.[0]);
          }}
        >
          {url ? (
            <div className="sf-photo-read">
              <SkinSpotPhoto
                url={url}
                alt="Your photo"
                photo={reader}
                spot={spot}
                onSpot={readSpot}
                imgClassName="sf-photo-img max-h-[min(62vh,520px)] min-[1200px]:max-h-[min(58vh,460px)]"
              />
              <div className="sf-tools">
                {reader?.face.ok && !usingFace && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => readWholeFace(reader)}>
                    Read my whole face
                  </button>
                )}
                <PhotoSource
                  onFile={onFile}
                  title="Take your photo"
                  tip={CAMERA_TIP}
                  guide
                  take="Take a new photo"
                  upload="Upload a new one"
                  primary="none"
                  inline
                />
                <button type="button" className="btn btn-ghost btn-sm" onClick={removePhoto}>
                  Remove photo
                </button>
              </div>
            </div>
          ) : (
            // Getting ready to read a face as soon as someone heads for a photo, so the reading feels immediate.
            <div onPointerEnter={preloadFaceReader} onFocus={preloadFaceReader} className="sf-drop">
              <FaceGuide />
              <h2 className="sf-drop-title">Add a photo of your face</h2>
              <p className="sf-drop-text">Bare skin in daylight reads truest.</p>
              {/* Main action until shades are chosen, and always for someone signed out: they sign up only with a photo. */}
              <div className="sf-drop-actions">
                <PhotoSource
                  onFile={onFile}
                  title="Take your photo"
                  tip={CAMERA_TIP}
                  guide
                  primary={shades.length && account !== "guest" ? "none" : "take"}
                  stack
                />
              </div>
              <p className="sf-private">
                <Lock className="size-4" />
                Your photo never leaves this device.
              </p>
            </div>
          )}
          <p className={`sf-note ${note ? SPOT_NOTE_TONE[note.tone] : ""}`} role="status">
            {note?.text}
          </p>
        </div>

        <div className="sf-shades">
          <ShadePicker
            value={shades}
            onChange={choose}
            suggested={reading?.shades ?? null}
            name="finder-depth"
            legend="Your shade"
            legendClassName="sf-legend"
            hint={
              !reading && saved && saved.join() === shades.join()
                ? "These are the shades saved to your profile. Add a photo or choose again to change them."
                : "Or pick the shade closest to your jawline in daylight. Between two? Choose both."
            }
          />
          {shades.length > 0 && (
            <div className="sf-result">
              <ShadeFaces shades={shades} />
              <SaveShades shades={shades} saved={saved} account={account} photo={url ? (facePhoto ? "face" : "no-face") : null} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Where a face goes: a dashed outline of a head and shoulders inside a camera's corners, drawn quietly so the buttons
 * under it stay the thing to press.
 */
function FaceGuide() {
  return (
    <svg viewBox="0 0 160 176" aria-hidden className="sf-guide">
      <path
        className="sf-guide-corners"
        d="M16 40V24a8 8 0 0 1 8-8h16M120 16h16a8 8 0 0 1 8 8v16M144 136v16a8 8 0 0 1-8 8h-16M40 160H24a8 8 0 0 1-8-8v-16"
      />
      <ellipse className="sf-guide-face" cx="80" cy="74" rx="34" ry="44" />
      <path className="sf-guide-line" d="M38 160c3-21 20-33 42-33s39 12 42 33" />
    </svg>
  );
}

/**
 * What the chosen shades look like on a face, to hold up against your own: the portraits from the home page's shade
 * strip, never an artist. A shade without one is left out.
 */
function ShadeFaces({ shades }: { shades: number[] }) {
  const faces = shades.flatMap((depth) => {
    const face = TONE_FACES[depth];
    return face ? [{ depth, face }] : [];
  });
  if (faces.length === 0) return null;
  const two = faces.length === 2;
  return (
    <div className="sf-faces @container">
      {/* Side by side once there's room for the words beside them: more room with two faces. */}
      <div className={`flex flex-col gap-4 ${two ? "@md:flex-row @md:items-center" : "@sm:flex-row @sm:items-center"}`}>
        <div className="flex shrink-0 gap-2">
          {faces.map(({ depth, face }) => (
            <div key={depth} className="w-20">
              {/* No blurred stand-in: it showed for a moment on every change. Until a face is drawn (they're fetched
                  ahead, so it's a moment at most) the frame shows its shade's colour. */}
              <span className="relative block aspect-[4/5] overflow-hidden rounded-[14px]" style={{ background: skinHex(depth) }}>
                <Image src={face} alt="" fill sizes={FACE_SIZES} className="object-cover" />
              </span>
              <span
                aria-hidden
                className="mt-2 block h-1.5 rounded-full"
                style={{ background: skinHex(depth), boxShadow: "inset 0 0 0 1px rgb(0 0 0 / 0.06)" }}
              />
            </div>
          ))}
        </div>
        <div className="min-w-0 sf-copy text-pretty">
          <p className="sf-faces-name">
            {/* Shade names break at spaces only, never at their dash. */}
            {faces.map(({ depth }, i) => (
              <span key={depth}>
                {i > 0 && " and "}
                <span className="whitespace-nowrap">{depthName(depth)}</span>
              </span>
            ))}{" "}
            skin
          </p>
          <p className="mt-1 text-ink-2">
            Compare how light or deep {two ? "they are" : "it is"}, not how warm or cool.{" "}
            {two ? "Lighter or deeper than both in daylight? Try the shades beside them." : "Lighter or deeper than yours in daylight? Try the shade beside it."}
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Keeping the shades: saved straight to a profile; for someone signed in without one, carried into setting it up; for
 * someone signed out, carried through signing up (only once they've added a photo of their face), or back here after
 * logging in. Only the shades are kept, never the photo.
 */
function SaveShades({
  shades,
  saved,
  account,
  photo,
}: {
  shades: number[];
  saved: number[] | null;
  account: FinderAccount;
  /** The photo on the page: one a face was found in, one without, or none. */
  photo: "face" | "no-face" | null;
}) {
  const [pending, startSaving] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const q = shadesQuery(shades);
  const name = shadesName(shades);
  const isSaved = saved?.join() === shades.join();

  if (account === "profile") {
    return (
      <div className="sf-save">
        {/* One live region for both states, so saving is announced. */}
        <p role="status" className={`flex items-start gap-2 sf-copy ${isSaved ? "text-sage" : "text-ink-2"}`}>
          {isSaved && <CheckCircle className="mt-0.5 size-[18px]" />}
          {isSaved ? `${name} ${shades.length === 2 ? "are" : "is"} saved to your profile.` : pending ? "Saving…" : `Happy with ${name}?`}
        </p>
        {!isSaved && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              startSaving(async () => {
                setError(null);
                const result = await saveShades(shades);
                if ("error" in result) setError(result.error);
              })
            }
          >
            Save to my profile
          </button>
        )}
        {error && (
          <p role="alert" className="sf-copy text-danger">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (account !== "guest") {
    const setup = account === "artist-setup" ? "/studio/onboarding" : "/start";
    return (
      <div className="sf-save">
        <p className="sf-copy text-ink-2">To save {name}, finish your profile. Your shades will be filled in for you.</p>
        <Link href={`${setup}?${q}`} className="btn btn-primary">
          Finish my profile
        </Link>
      </div>
    );
  }

  const login = (
    <Link href={`/login?next=${encodeURIComponent(`/skin-tone?${q}`)}`} className="link inline-flex min-h-11 items-center text-base">
      Log in
    </Link>
  );

  // No photo of their face yet: that comes first.
  if (photo !== "face") {
    return (
      <div className="sf-save">
        <p className="sf-copy text-ink-2">
          {photo === "no-face"
            ? `To save ${name} to a profile, add a photo where we can see your face.`
            : `To save ${name} to a profile, add a photo of your face first.`}{" "}
          Only your shades are saved, never your photo.
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          {/* Hidden beside the photo pane (globals.css, shade page), whose own buttons are right there. */}
          <a href="#shade-photo" className="btn btn-secondary sf-to-photo">
            {photo === "no-face" ? "Try another photo" : "Add a photo"}
          </a>
          {login}
        </div>
      </div>
    );
  }

  return (
    <div className="sf-save">
      <p className="sf-copy text-ink-2">Save {name} to a profile. Only your shades are saved, never your photo.</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Link href={`/signup?${q}`} className="btn btn-primary">
          Sign up to save
        </Link>
        {login}
      </div>
    </div>
  );
}
