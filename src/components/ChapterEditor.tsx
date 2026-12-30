"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formResult, useActionForm } from "./useActionForm";
import { useEditChecklist } from "./EditChecklist";
import { noteVideoLength, saveChapters, type FormState } from "@/app/actions/studio";
import { CHAPTER_TITLE_MAX, MIN_CHAPTER_GAP, parseVideoTime, videoTime } from "@/lib/video";
import { StoredVideo } from "./StoredVideo";
import { CHAPTER_WORDS as CW } from "@/lib/look-editor-words";

type Saved = { id: string; start_sec: number; title: string };
type Row = { key: number; id?: string; start: number; time: string; title: string };

// A whole list is keyed by position, so the server and the browser give each row the same key (and its inputs the same
// ids). Rows added later, only ever in the browser, take keys from far above that range.
let nextKey = 1_000_000;
const toRows = (chapters: Saved[]): Row[] =>
  chapters.map((c, i) => ({ key: i + 1, id: c.id, start: c.start_sec, time: videoTime(c.start_sec), title: c.title }));
/** What a list of chapters says, ignoring ids and stray spaces: equal means nothing to save. */
const sig = (list: { start: number; title: string }[]) => JSON.stringify(list.map((c) => [c.start, c.title.trim()]));

/**
 * Section 3 of the look editor: the video, with its chapters under it. The artist plays the video and adds a chapter
 * wherever a step starts; chapters keep themselves in time order. Checked here the same way the server checks them.
 */
export function ChapterEditor({
  lookId,
  base,
  videoUrl,
  hls,
  chapters,
  videoSeconds,
  toCheck = false,
  children,
}: {
  lookId: string;
  /** The timestamps and their video as this page opened them, as a code (lib/studio.ts chaptersBase). */
  base: string;
  videoUrl: string;
  /** The video is ready to watch as short pieces (StoredVideo). */
  hls: boolean;
  chapters: Saved[];
  videoSeconds: number | null;
  /**
   * The steps were saved for the video this one replaced: learners don't see them until they're saved again for this
   * one (lib/snapshots.ts chaptersToCheck), so saving them unchanged is allowed.
   */
  toCheck?: boolean;
  /** The upload button, shown under the player. */
  children?: ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [rows, setRows] = useState<Row[]>(() => toRows(chapters));
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState<number | null>(videoSeconds);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const noted = useRef(false);

  const savedSig = useMemo(() => sig(chapters.map((c) => ({ start: c.start_sec, title: c.title }))), [chapters]);
  const dirty = sig(rows) !== savedSig;
  // After a save the page sends the chapters back with their ids: take them, unless there are edits in progress. The code
  // sent with a save is that of the timestamps shown: kept while edits are in progress, so a save over a change made
  // elsewhere is refused rather than putting the old ones back (actions/studio.ts saveChapters).
  const [shownSig, setShownSig] = useState(savedSig);
  const [shownBase, setShownBase] = useState(base);
  if (savedSig !== shownSig) {
    setShownSig(savedSig);
    if (!dirty) {
      setRows(toRows(chapters));
      setShownBase(base);
    }
  }

  const action = useMemo(() => saveChapters.bind(null, lookId), [lookId]);
  // On a tutorial on sale, the checklist comes first (EditChecklist.tsx).
  const ask = useEditChecklist();
  const [state, formAction, pending] = useActionForm<FormState, FormData>(action, undefined, ask && (() => ask(CW.save)));
  // Each save hands back the code of what it saved.
  const [answer, setAnswer] = useState(state);
  if (state !== answer) {
    setAnswer(state);
    if (state?.ok && state.base) setShownBase(state.base);
  }

  // A chapter just added gets the cursor in its name.
  useEffect(() => {
    if (focusKey == null) return;
    document.getElementById(`chapter-title-${focusKey}`)?.focus();
  }, [focusKey]);

  // Leaving with unsaved chapters asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const sorted = (list: Row[]) => [...list].sort((a, b) => a.start - b.start);
  const at = Math.floor(now);
  const playingKey = (() => {
    let key: number | null = null;
    for (const r of rows) if (r.start <= now) key = r.key;
    return key;
  })();

  function add() {
    const start = rows.length ? at : 0;
    const row: Row = { key: nextKey++, start, time: videoTime(start), title: "" };
    setRows((rs) => sorted([...rs, row]));
    setErrors({});
    setFocusKey(row.key);
  }

  /**
   * What a time box keeps of what's typed: digits and colons, nothing else, so letters never get in. A phone's number
   * pad has no colon, so its point or comma becomes one ("4.05" is 4:05). Long enough for 1:02:03 and no longer.
   */
  const cleanTime = (text: string) => text.replace(/[.,]/g, ":").replace(/[^\d:]/g, "").replace(/:{2,}/g, ":").slice(0, 8);

  function update(key: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  /**
   * A typed time takes effect when the field is left; the list then puts itself back in order, and the times are
   * checked there and then (a time that isn't one, past the end of the video, or too close to the step before), so a
   * wrong one is never kept quietly until saving. Names are checked at saving, once there's been a chance to write them.
   */
  function commitTime(key: number) {
    const next = sorted(
      rows.map((r) => {
        if (r.key !== key) return r;
        const s = parseVideoTime(r.time);
        return s == null ? r : { ...r, start: s, time: videoTime(s) };
      }),
    );
    setRows(next);
    setErrors((prev) => {
      const out = check(next, false);
      // A name already asked for stays asked for until it's written.
      for (const r of next) if (!out[r.key] && prev[r.key] && !r.title.trim()) out[r.key] = CW.errors.name;
      return out;
    });
  }

  function play(start: number) {
    const v = video.current;
    if (!v) return;
    v.currentTime = start;
    void v.play();
  }

  function check(list: Row[], names = true) {
    const out: Record<number, string> = {};
    list.forEach((r, i) => {
      const s = parseVideoTime(r.time);
      if (s == null) out[r.key] = CW.errors.time;
      else if (duration && s >= duration) out[r.key] = CW.errors.pastEnd(videoTime(duration));
      else if (i > 0 && s - list[i - 1].start < MIN_CHAPTER_GAP)
        out[r.key] = CW.errors.tooClose(MIN_CHAPTER_GAP);
      else if (names && !r.title.trim()) out[r.key] = CW.errors.name;
    });
    return out;
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <StoredVideo
          videoRef={video}
          hls={hls}
          controls
          preload="metadata"
          src={videoUrl}
          className="aspect-video w-full max-w-[640px] rounded-[12px] bg-ink"
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          onSeeked={(e) => setNow(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (!Number.isFinite(d) || d <= 0) return;
            setDuration(d);
            // Learners see how long the tutorial is: keep the stored length right, once per visit.
            if (!noted.current && Math.round(d) !== videoSeconds) {
              noted.current = true;
              void noteVideoLength(lookId, d);
            }
          }}
        />
        {children}
      </div>

      <div>
        <h3 className="text-title font-semibold text-ink">{CW.title}</h3>
        <p className="mt-1 max-w-[40rem] text-small text-ink-2">{CW.hint}</p>
        {toCheck && (
          <div id="chapters-check" className="notice notice-warn mt-4 max-w-[40rem] scroll-mt-24" role="note">
            <p className="font-semibold">{CW.check.title}</p>
            <p className="mt-1">{CW.check.body}</p>
          </div>
        )}

        <form
          onSubmit={(e) => {
            const list = sorted(rows.map((r) => ({ ...r, start: parseVideoTime(r.time) ?? r.start })));
            const found = check(list);
            setErrors(found);
            if (Object.keys(found).length) {
              e.preventDefault();
              const first = list.find((r) => found[r.key]);
              if (first) document.getElementById(`chapter-title-${first.key}`)?.focus();
              // Not saved: a page waiting for it (LookSteps) hears so.
              formResult(e.currentTarget, { ok: false });
              return;
            }
            const input = e.currentTarget.elements.namedItem("chapters") as HTMLInputElement;
            input.value = JSON.stringify(list.map((r) => ({ id: r.id, start: r.start, title: r.title.trim() })));
            formAction(e);
          }}
          className="mt-5 flex flex-col gap-5"
          noValidate
          data-draft=""
          data-dirty={dirty ? "" : undefined}
        >
          <input type="hidden" name="chapters" />
          <input type="hidden" name="base" value={shownBase} />
          <input type="hidden" name="seconds" value={duration ? Math.round(duration) : ""} />
          {rows.length > 0 && (
            <ol role="list" className="border-y border-line">
              {rows.map((r, i) => {
                const err = errors[r.key];
                const current = r.key === playingKey;
                return (
                  <li key={r.key} className={`flex flex-col gap-2 border-b border-line px-3 py-4 last:border-b-0 ${current ? "bg-blush-100" : ""}`}>
                    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-end gap-3">
                      <div>
                        <label htmlFor={`chapter-time-${r.key}`} className="field-label">
                          {CW.startsAt}
                        </label>
                        <input
                          id={`chapter-time-${r.key}`}
                          value={r.time}
                          onChange={(e) => update(r.key, { time: cleanTime(e.target.value) })}
                          onBlur={() => commitTime(r.key)}
                          readOnly={i === 0}
                          inputMode="decimal"
                          maxLength={8}
                          autoComplete="off"
                          className="input tabular-nums read-only:bg-blush-100/60 read-only:text-ink-2"
                          aria-describedby={i === 0 ? `chapter-first-${r.key}` : err ? `chapter-err-${r.key}` : undefined}
                          aria-invalid={!!err}
                        />
                      </div>
                      <div>
                        <div className="flex items-baseline justify-between gap-3">
                          <label htmlFor={`chapter-title-${r.key}`} className="field-label">
                            {CW.step(i + 1)}
                            {current && <span className="ml-2 font-normal text-rose-700">{CW.playing}</span>}
                          </label>
                          {/* The count shows near the limit, so the box never just stops taking letters unexplained. */}
                          {r.title.length >= CHAPTER_TITLE_MAX - 10 && (
                            <span id={`chapter-count-${r.key}`} className={`shrink-0 text-label tabular-nums ${r.title.length >= CHAPTER_TITLE_MAX ? "font-semibold text-rose-800" : "text-ink-2"}`}>
                              {CW.count(r.title.length, CHAPTER_TITLE_MAX)}
                            </span>
                          )}
                        </div>
                        <input
                          id={`chapter-title-${r.key}`}
                          value={r.title}
                          maxLength={CHAPTER_TITLE_MAX}
                          onChange={(e) => update(r.key, { title: e.target.value })}
                          placeholder={CW.placeholder(i === 0)}
                          className="input"
                          aria-describedby={[err && `chapter-err-${r.key}`, r.title.length >= CHAPTER_TITLE_MAX - 10 && `chapter-count-${r.key}`].filter(Boolean).join(" ") || undefined}
                          aria-invalid={!!err}
                        />
                      </div>
                    </div>
                    {i === 0 && (
                      <p id={`chapter-first-${r.key}`} className="text-label text-ink-2">
                        {CW.first}
                      </p>
                    )}
                    {err && (
                      <p id={`chapter-err-${r.key}`} className="text-label text-danger" role="alert">
                        {err}
                      </p>
                    )}
                    <div className="-ml-3.5 flex flex-wrap gap-1">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => play(r.start)} aria-label={CW.playLabel(i + 1, r.time)}>
                        {CW.playFrom}
                      </button>
                      {i > 0 && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setRows((rs) => sorted(rs.map((x) => (x.key === r.key ? { ...x, start: at, time: videoTime(at) } : x))))}
                          aria-label={CW.startAtLabel(i + 1, videoTime(at))}
                        >
                          {CW.startAt(videoTime(at))}
                        </button>
                      )}
                      {(i > 0 || rows.length === 1) && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm text-danger"
                          onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                          aria-label={CW.removeLabel(i + 1)}
                        >
                          {CW.remove}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
            <button type="button" className="btn btn-secondary" onClick={add}>
              {CW.add(rows.length ? videoTime(at) : null)}
            </button>
            {(dirty || chapters.length > 0) && (
              <button className="btn btn-primary" disabled={pending || (!dirty && !toCheck)}>
                {pending ? CW.saving : CW.save}
              </button>
            )}
            {dirty && chapters.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setRows(toRows(chapters));
                  setErrors({});
                }}
              >
                {CW.undo}
              </button>
            )}
          </div>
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
        </form>
      </div>
    </div>
  );
}
