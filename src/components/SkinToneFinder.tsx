"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Image from "next/image";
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
import { CheckCircle } from "@/components/icons";

/**
 * Who is looking, for saving: someone signed out, someone whose profile can take the shades, or someone signed in who
 * hasn't set up their face profile yet (a learner or an artist), who finishes it with the shades filled in.
 */
export type FinderAccount = "guest" | "profile" | "learner-setup" | "artist-setup";

/** How to take a photo the finder reads well, under the camera's picture. */
const CAMERA_TIP = "Face a window and look straight at the camera, with your face inside the outline.";

/**
 * Add a photo, get placed on one shade, or two side by side. The photo is read on this device (re-encoded locally,
 * never uploaded): the whole face first, then any spot the person taps, drags the ring to, or moves it to with the arrow
 * keys. Each shade chosen shows on a face beside the list, to compare with. The shades live in the address bar, so shades
 * in a shared link arrive already set and the way on to matching carries them; once confirmed, they can be saved to the
 * person's profile, so next time there's nothing to find.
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
      if (mine === job.current) setNote({ tone: "error", text: "This photo couldn't be opened here. Try a JPEG or PNG." });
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
    <div className="mt-10 grid gap-12 md:mt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:gap-14">
      <div
        id="shade-photo"
        className="min-w-0 scroll-mt-24"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onFile(e.dataTransfer.files?.[0]);
        }}
      >
        {url ? (
          <div className="flex flex-col items-center rounded-[16px] bg-blush-100 p-3 sm:p-4">
            <SkinSpotPhoto
              url={url}
              alt="Your photo"
              photo={reader}
              spot={spot}
              onSpot={readSpot}
              imgClassName="max-h-[min(70vh,560px)]"
            />
            <div className="mt-4 flex flex-wrap justify-center gap-2">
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
          <div
            onPointerEnter={preloadFaceReader}
            onFocus={preloadFaceReader}
            className="relative flex min-h-[280px] w-full flex-col items-center justify-center gap-3 rounded-[16px] bg-blush-100 px-6 py-10 text-center sm:min-h-[340px] sm:py-12"
          >
            <span aria-hidden className="absolute inset-0 rounded-[16px] border border-line-strong/40" />
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" aria-hidden className="relative text-rose-700">
              <path d="M4 8h3l2-2h6l2 2h3v11H4z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              <circle cx="12" cy="13" r="3.5" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <p className="relative text-title font-semibold text-ink">Add a photo of your face</p>
            <p className="relative max-w-[26rem] text-small text-ink-2">
              Bare skin in daylight reads truest. Your photo never leaves this device.
            </p>
            {/* Main action until shades are chosen, and always for someone signed out: they sign up only with a photo. */}
            <div className="relative mt-3">
              <PhotoSource onFile={onFile} title="Take your photo" tip={CAMERA_TIP} guide primary={shades.length && account !== "guest" ? "none" : "take"} stack />
            </div>
          </div>
        )}
        <p className={`mt-4 min-h-[1.5em] text-center text-small text-pretty ${note ? SPOT_NOTE_TONE[note.tone] : ""}`} role="status">
          {note?.text}
        </p>
      </div>

      <div className="flex min-w-0 flex-col gap-8">
        <ShadePicker
          value={shades}
          onChange={choose}
          suggested={reading?.shades ?? null}
          name="finder-depth"
          legend="Your shade"
          hint={
            !reading && saved && saved.join() === shades.join()
              ? "These are the shades saved to your profile. Add a photo or choose again to change them."
              : "Or pick the shade closest to your jawline in daylight. Between two? Choose both."
          }
        />
        {shades.length > 0 && <ShadeFaces shades={shades} />}
        {shades.length > 0 && <SaveShades shades={shades} saved={saved} account={account} photo={url ? (facePhoto ? "face" : "no-face") : null} />}
      </div>
    </div>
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
    <div className="@container border-t border-line pt-6">
      {/* Side by side once there's room for the words beside them: more room with two faces. */}
      <div className={`flex flex-col gap-4 ${two ? "@md:flex-row @md:items-start" : "@sm:flex-row @sm:items-start"}`}>
        <div className="flex shrink-0 gap-2">
          {faces.map(({ depth, face }) => (
            <div key={depth} className="w-24">
              <span className="relative block aspect-[4/5] overflow-hidden rounded-[12px]" style={{ background: skinHex(depth) }}>
                <Image src={face} alt="" fill placeholder="blur" sizes="96px" className="object-cover" />
              </span>
              <span
                aria-hidden
                className="mt-2 block h-1.5 rounded-full"
                style={{ background: skinHex(depth), boxShadow: "inset 0 0 0 1px rgb(0 0 0 / 0.06)" }}
              />
            </div>
          ))}
        </div>
        <div className="min-w-0 text-small text-pretty">
          <p className="font-semibold text-ink">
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
      <div className="flex flex-col items-start gap-3 border-t border-line pt-6">
        {/* One live region for both states, so saving is announced. */}
        <p role="status" className={`flex items-start gap-2 text-small ${isSaved ? "text-sage" : "text-ink-2"}`}>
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
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (account !== "guest") {
    const setup = account === "artist-setup" ? "/studio/onboarding" : "/start";
    return (
      <div className="flex flex-col items-start gap-3 border-t border-line pt-6">
        <p className="text-small text-ink-2">To save {name}, finish your profile. Your shades will be filled in for you.</p>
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
      <div className="flex flex-col items-start gap-3 border-t border-line pt-6">
        <p className="text-small text-ink-2">
          {photo === "no-face"
            ? `To save ${name} to a profile, add a photo where we can see your face.`
            : `To save ${name} to a profile, add a photo of your face first.`}{" "}
          Only your shades are saved, never your photo.
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <a href="#shade-photo" className="btn btn-secondary">
            {photo === "no-face" ? "Try another photo" : "Add a photo"}
          </a>
          {login}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-3 border-t border-line pt-6">
      <p className="text-small text-ink-2">
        Save {name} to a profile. Only your shades are saved, never your photo.
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Link href={`/signup?${q}`} className="btn btn-primary">
          Sign up to save
        </Link>
        {login}
      </div>
    </div>
  );
}
