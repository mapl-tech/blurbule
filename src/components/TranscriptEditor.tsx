"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useActionForm } from "./useActionForm";
import { CheckedForm, useEditChecklist } from "./EditChecklist";
import { saveTranscript, deleteTranscript, type FormState } from "@/app/actions/studio";
import { readSpeechAudio, SpeechAudioError } from "@/lib/speech/readAudio";
import { TRANSCRIPT_LINE_MAX, spokenTime, videoTime } from "@/lib/video";

type Line = { key: number; start: number; end: number; text: string };
type Phase =
  | { name: "idle" }
  | { name: "reading"; fraction: number }
  | { name: "loading"; loaded: number; total: number }
  | { name: "writing"; done: number; total: number };

/** About what the speech files weigh, for the first time a device drafts a transcript. */
const DOWNLOAD_MB = 95;
// A whole list is keyed by position, so the server and the browser give each line the same key (and its textarea the
// same id). Lines that arrive one by one while drafting, only ever in the browser, take keys from far above that range.
let nextKey = 1_000_000;
const keyed = (lines: Omit<Line, "key">[]) => lines.map((l, i) => ({ ...l, key: i + 1 }));

const REASONS: Record<SpeechAudioError["reason"], string> = {
  "no-sound": "This video has no sound to write down.",
  "too-large": "This video is too large to read on this device in its format. Upload it as an MP4 or MOV, which can be read at any size.",
  unreadable: "The sound couldn’t be read from this video. Check your connection and try again.",
};

/**
 * Section 4 of the look editor. The artist drafts a transcript from the video's sound on their own device, checks each
 * line (they can hear any line again) and saves it. An unsaved draft is kept on this device, so leaving the page
 * doesn't lose minutes of work.
 */
export function TranscriptEditor({
  lookId,
  videoId,
  soundUrl,
  soundOnly,
  saved,
  savedForOldVideo,
}: {
  lookId: string;
  videoId: string | null;
  /** Where the video's sound is read from: the video's sound on its own once it's ready to watch, else the video file. */
  soundUrl: string | null;
  /** soundUrl is the sound on its own (an MP3), not a video file. */
  soundOnly: boolean;
  saved: { start: number; end: number; text: string }[] | null;
  /** A transcript exists, but of a video the artist has since replaced. */
  savedForOldVideo: boolean;
}) {
  const storageKey = `mmu:transcript-draft:${lookId}:${videoId}`;
  const [lines, setLines] = useState<Line[]>(() => keyed(saved ?? []));
  const [dirty, setDirty] = useState(false);
  const [restored, setRestored] = useState(false);
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [error, setError] = useState("");
  const [confirmRedraft, setConfirmRedraft] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null);
  const worker = useRef<Worker | null>(null);
  const abort = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const stopAt = useRef(0);

  // After a save or a delete the page sends the new saved transcript: show it, unless there are edits in progress.
  const savedSig = useMemo(() => JSON.stringify(saved ?? []), [saved]);
  const [shownSig, setShownSig] = useState(savedSig);
  if (savedSig !== shownSig) {
    setShownSig(savedSig);
    if (!dirty) setLines(keyed(saved ?? []));
  }

  const action = useMemo(() => saveTranscript.bind(null, lookId), [lookId]);
  // On a tutorial on sale, the checklist comes first (EditChecklist.tsx).
  const ask = useEditChecklist();
  const [state, formAction, pending] = useActionForm<FormState, FormData>(action, undefined, ask && (() => ask("Save captions")));
  const busy = phase.name !== "idle";

  // An unsaved draft from an earlier visit comes back.
  useEffect(() => {
    let live = true;
    const raw = videoId ? localStorage.getItem(storageKey) : null;
    if (!raw) return;
    queueMicrotask(() => {
      if (!live) return;
      try {
        const draft = JSON.parse(raw) as Omit<Line, "key">[];
        if (Array.isArray(draft) && draft.length) {
          setLines(keyed(draft));
          setDirty(true);
          setRestored(true);
        }
      } catch {
        localStorage.removeItem(storageKey);
      }
    });
    return () => {
      live = false;
    };
  }, [storageKey, videoId]);

  // Edits are kept on this device until they're saved.
  useEffect(() => {
    if (!videoId || busy) return;
    if (dirty && lines.length) localStorage.setItem(storageKey, JSON.stringify(lines.map(({ start, end, text }) => ({ start, end, text }))));
  }, [lines, dirty, busy, storageKey, videoId]);

  // Once saved, the device's copy goes.
  useEffect(() => {
    if (!state?.ok) return;
    localStorage.removeItem(storageKey);
    queueMicrotask(() => {
      setDirty(false);
      setRestored(false);
    });
  }, [state, storageKey]);

  useEffect(
    () => () => {
      worker.current?.terminate();
      abort.current?.abort();
    },
    [],
  );

  const stop = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    abort.current?.abort();
    abort.current = null;
    setPhase({ name: "idle" });
  }, []);

  async function draft() {
    if (!soundUrl) return;
    setConfirmRedraft(false);
    setError("");
    setLines([]);
    setDirty(true);
    setRestored(false);
    localStorage.removeItem(storageKey);
    const controller = new AbortController();
    abort.current = controller;
    setPhase({ name: "reading", fraction: 0 });
    let sound: Float32Array;
    try {
      sound = await readSpeechAudio(soundUrl, (fraction) => setPhase({ name: "reading", fraction }), controller.signal, { soundOnly });
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof SpeechAudioError ? REASONS[err.reason] : REASONS.unreadable);
      setPhase({ name: "idle" });
      return;
    }
    if (controller.signal.aborted) return;
    const w = new Worker(new URL("../lib/speech/transcribe.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    setPhase({ name: "loading", loaded: 0, total: DOWNLOAD_MB * 1024 ** 2 });
    w.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "loading") setPhase({ name: "loading", loaded: m.loaded, total: Math.max(m.total, 1) });
      else if (m.type === "progress") setPhase({ name: "writing", done: m.done, total: m.total });
      else if (m.type === "line") setLines((ls) => [...ls, { key: nextKey++, start: m.start, end: m.end, text: m.text }]);
      else if (m.type === "done" || m.type === "error") {
        if (m.type === "error") setError("The captions couldn’t be drafted on this device. Try again, or use a computer with Chrome, Edge, Firefox or Safari.");
        w.terminate();
        worker.current = null;
        setPhase({ name: "idle" });
      }
    };
    w.onerror = () => {
      setError("The captions couldn’t be drafted on this device. Try again, or use a computer with Chrome, Edge, Firefox or Safari.");
      stop();
    };
    w.postMessage({ audio: sound }, [sound.buffer]);
  }

  function listen(l: Line) {
    const a = audio.current;
    if (!a) return;
    if (playing === l.key) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.currentTime = l.start;
    stopAt.current = l.end;
    void a.play().then(() => setPlaying(l.key), () => setPlaying(null));
  }

  function edit(key: number, text: string) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, text } : l)));
    setDirty(true);
  }

  function remove(key: number) {
    setLines((ls) => ls.filter((l) => l.key !== key));
    setDirty(true);
  }

  function discard() {
    localStorage.removeItem(storageKey);
    setLines(keyed(saved ?? []));
    setDirty(false);
    setRestored(false);
    setError("");
  }

  if (!soundUrl) return <p className="text-small text-ink-2">Upload your video first. The captions are drafted from its sound.</p>;

  const percent =
    phase.name === "reading" ? phase.fraction : phase.name === "loading" ? phase.loaded / phase.total : phase.name === "writing" ? phase.done / Math.max(phase.total, 1) : 0;
  const progressText =
    phase.name === "reading"
      ? `Reading the sound from your video: ${Math.round(phase.fraction * 100)}%`
      : phase.name === "loading"
        ? `Getting ready, the first time only: ${Math.round(phase.loaded / 1024 ** 2)} of ${Math.round(phase.total / 1024 ** 2)} MB`
        : phase.name === "writing"
          ? `Writing it down: ${videoTime(phase.done)} of ${videoTime(phase.total)}`
          : "";

  return (
    <div className="flex flex-col gap-5">
      {/* Plays one line's sound at a time, so the artist can check the words against what they said. */}
      <audio
        ref={audio}
        src={soundUrl}
        preload="none"
        className="hidden"
        onTimeUpdate={(e) => {
          if (e.currentTarget.currentTime >= stopAt.current) {
            e.currentTarget.pause();
            setPlaying(null);
          }
        }}
        onPause={() => setPlaying(null)}
      />

      {savedForOldVideo && !dirty && (
        <p className="notice notice-warn">
          These captions were made from the video you had before, so learners don’t see them. Draft them again from the new
          video, or delete them.
        </p>
      )}
      {restored && <p className="notice notice-info">Your unsaved draft from last time is back. Check it and save it when it’s ready.</p>}

      {busy ? (
        <div className="flex flex-col gap-3" aria-live="polite">
          <p className="text-small font-semibold text-ink">{progressText}</p>
          <div
            role="progressbar"
            aria-label="Drafting the captions"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(percent * 100)}
            className="h-2 max-w-[560px] overflow-hidden rounded-full bg-blush-100"
          >
            <div className="h-full bg-rose-700 transition-[width]" style={{ width: `${Math.max(2, percent * 100)}%` }} />
          </div>
          <p className="text-label text-ink-2">Keep this page open while it works. Lines appear below as they’re written.</p>
          <button type="button" className="btn btn-ghost btn-sm -ml-3.5 self-start" onClick={stop}>
            Stop
          </button>
        </div>
      ) : lines.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <button type="button" className="btn btn-secondary" onClick={draft}>
            Draft captions
          </button>
          <p className="field-hint max-w-[40rem]">
            The sound is turned into text on this device: your video isn’t sent anywhere. The first time, this device downloads
            about {DOWNLOAD_MB} MB to do it. A 20-minute video takes a few minutes, and a computer is quickest.
          </p>
        </div>
      ) : null}

      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      {lines.length > 0 && (
        <form
          onSubmit={(e) => {
            const input = e.currentTarget.elements.namedItem("lines") as HTMLInputElement;
            input.value = JSON.stringify(lines.map(({ start, end, text }) => ({ start, end, text })));
            formAction(e);
          }}
          className="flex flex-col gap-5"
          data-draft=""
          data-dirty={dirty ? "" : undefined}
        >
          <input type="hidden" name="lines" />
          {!busy && (
            <p className="max-w-[40rem] text-small text-ink-2">
              Check each line against what you said: product names and shades are the words most often heard wrong. Play a line to
              hear it again.
            </p>
          )}
          <ol role="list" className="max-h-[34rem] overflow-y-auto border-y border-line" aria-label="Caption lines">
            {lines.map((l) => (
              <li key={l.key} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 border-b border-line py-3 last:border-b-0">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm min-w-[5.5rem] justify-start tabular-nums"
                  onClick={() => listen(l)}
                  aria-label={playing === l.key ? "Stop playing" : `Play the line at ${spokenTime(l.start)}`}
                >
                  <span aria-hidden className="text-[11px]">{playing === l.key ? "■" : "▶"}</span>
                  {videoTime(l.start)}
                </button>
                <label className="sr-only" htmlFor={`line-${l.key}`}>
                  Line at {videoTime(l.start)}
                </label>
                <textarea
                  id={`line-${l.key}`}
                  value={l.text}
                  maxLength={TRANSCRIPT_LINE_MAX}
                  rows={Math.max(1, Math.ceil(l.text.length / 70))}
                  onChange={(e) => edit(l.key, e.target.value)}
                  className="input min-h-0 resize-y py-2 text-small leading-relaxed"
                  disabled={busy}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-danger"
                  onClick={() => remove(l.key)}
                  aria-label={`Remove the line at ${videoTime(l.start)}`}
                  disabled={busy}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
          {!busy && (
            <>
              {state?.error && (
                <p className="notice notice-error" role="alert">
                  {state.error}
                </p>
              )}
              {state?.ok && !dirty && (
                <p className="notice notice-success" role="status">
                  {state.ok}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
                <button className="btn btn-primary" disabled={pending || (!dirty && !!saved && !savedForOldVideo)}>
                  {pending ? "Saving…" : "Save captions"}
                </button>
                {dirty && saved && (
                  <button type="button" className="btn btn-ghost" onClick={discard}>
                    Undo changes
                  </button>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmRedraft(true)} aria-expanded={confirmRedraft}>
                  Draft again
                </button>
              </div>
              {confirmRedraft && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[16px] bg-blush-100 px-4 py-3">
                  <p className="text-small text-ink">A new draft replaces these lines.</p>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={draft}>
                    Draft again
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmRedraft(false)}>
                    Keep these lines
                  </button>
                </div>
              )}
            </>
          )}
        </form>
      )}

      {saved && !busy && (
        <CheckedForm action={deleteTranscript.bind(null, lookId)} act="Delete captions" className="-ml-3.5" onGo={() => localStorage.removeItem(storageKey)}>
          <button className="btn btn-ghost btn-sm text-danger">Delete captions</button>
        </CheckedForm>
      )}
    </div>
  );
}
