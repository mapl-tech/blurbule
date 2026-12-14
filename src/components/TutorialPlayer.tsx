"use client";

import { useRef, useState } from "react";
import { spokenTime, videoTime } from "@/lib/video";
import { StoredVideo } from "./StoredVideo";

type Chapter = { id: string; start: number; title: string; products: string[] };

/** The last item that has started by time t (items are in time order); -1 before the first. */
function indexAt<T extends { start: number }>(items: T[], t: number) {
  let found = -1;
  for (let i = 0; i < items.length && items[i].start <= t; i++) found = i;
  return found;
}

/**
 * An unlocked tutorial: the video, with captions in the player's own menu when the artist made them, and its chapters
 * (the one playing is marked, and a bar under the video shows where you are in each). No transcript list (the user,
 * 2026-12-12: "remove the transcript portion on the video tutorials").
 */
export function TutorialPlayer({
  videoUrl,
  hls,
  poster,
  captionsUrl,
  duration,
  chapters,
  watchedUrl = null,
}: {
  /** Where to say how far a buyer has watched (started, then each quarter), once each; none for anyone else. */
  watchedUrl?: string | null;
  videoUrl: string | null;
  /** The video is ready to watch as short pieces (StoredVideo). */
  hls: boolean;
  poster: string | null;
  captionsUrl: string | null;
  duration: number | null;
  chapters: Chapter[];
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(duration ?? 0);
  const [playing, setPlaying] = useState(false);

  const chapter = indexAt(chapters, now);
  // The furthest quarter already sent, so each is sent once per visit (the server keeps each once per purchase).
  const sent = useRef(-1);
  function progress(t: number, total: number) {
    if (!watchedUrl || !total) return;
    const quarter = t >= total - 2 ? 100 : Math.floor((t / total) * 4) * 25;
    if (quarter <= sent.current) return;
    sent.current = quarter;
    void fetch(watchedUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ percent: quarter }), keepalive: true }).catch(() => {});
  }

  function seek(t: number) {
    const v = video.current;
    if (!v) return;
    v.currentTime = t;
    setNow(t);
    void v.play().catch(() => {});
    const r = v.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      v.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    }
  }

  const ends = chapters.map((c, i) => chapters[i + 1]?.start ?? length);

  return (
    <div className="flex flex-col gap-12">
      <section aria-labelledby="video-h">
        <h2 id="video-h" className="display display-3 mb-5 text-ink">
          Video tutorial
        </h2>
        {videoUrl ? (
          <StoredVideo
            videoRef={video}
            hls={hls}
            controls
            // A tutorial is watched here, never downloaded (the terms, "What learners get").
            watchOnly
            preload="metadata"
            poster={poster ?? undefined}
            className="aspect-video w-full rounded-[14px] bg-ink"
            src={videoUrl}
            onTimeUpdate={(e) => {
              setNow(e.currentTarget.currentTime);
              progress(e.currentTarget.currentTime, e.currentTarget.duration || length);
            }}
            onSeeked={(e) => setNow(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
          >
            {captionsUrl && <track kind="captions" src={captionsUrl} srcLang="en" label="English" />}
          </StoredVideo>
        ) : (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-[14px] bg-blush-100 p-6 text-center">
            <p className="font-semibold text-ink">The video isn&apos;t here yet</p>
            <p className="max-w-[28rem] text-small text-ink-2">The timestamps below show where each step starts in it.</p>
          </div>
        )}

        {/* Where you are, chapter by chapter. The list below does the same job for keyboards and screen readers. */}
        {videoUrl && chapters.length > 1 && length > 0 && (
          <div className="mt-3">
            <div aria-hidden className="flex h-1.5 gap-[3px]">
              {chapters.map((c, i) => {
                const span = Math.max(ends[i] - c.start, 0.001);
                const fill = Math.min(1, Math.max(0, (now - c.start) / span));
                return (
                  <div key={c.id} className="relative overflow-hidden rounded-full bg-blush-200" style={{ flexGrow: span, flexBasis: 0 }}>
                    <div className="absolute inset-y-0 left-0 rounded-full bg-rose-700" style={{ width: `${fill * 100}%` }} />
                  </div>
                );
              })}
            </div>
            {chapter >= 0 && (
              <p className="mt-2 text-small text-ink-2">
                Step {chapter + 1} of {chapters.length}: <span className="font-semibold text-ink">{chapters[chapter].title}</span>
              </p>
            )}
          </div>
        )}
      </section>

      {chapters.length > 0 && (
        <section aria-labelledby="chapters-h">
          <h2 id="chapters-h" className="display display-4 text-ink">
            Steps in this video
          </h2>
          <ol role="list" className="mt-4 border-t border-line">
            {chapters.map((c, i) => {
              const current = videoUrl && i === chapter && (playing || now > 0);
              const body = (
                <>
                  <span className={`w-16 shrink-0 text-small font-semibold tabular-nums ${videoUrl ? "text-rose-700" : "text-ink-2"}`}>{videoTime(c.start)}</span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-body font-semibold leading-snug text-ink ${videoUrl ? "group-hover:underline group-hover:decoration-rose-700/50 group-hover:underline-offset-4" : ""}`}>
                      {c.title}
                    </span>
                    {c.products.length > 0 && <span className="mt-0.5 block text-small text-ink-2">{c.products.join(", ")}</span>}
                  </span>
                  {current && <span className="shrink-0 text-label font-semibold text-rose-700">Playing</span>}
                </>
              );
              return (
                <li key={c.id} className="border-b border-line">
                  {videoUrl ? (
                    <button
                      type="button"
                      onClick={() => seek(c.start)}
                      aria-current={current ? "true" : undefined}
                      aria-label={`${c.title}, from ${spokenTime(c.start)}${c.products.length ? `. Uses ${c.products.join(", ")}` : ""}`}
                      className={`group -mx-3 flex w-[calc(100%+1.5rem)] items-baseline gap-4 rounded-[12px] px-3 py-4 text-left ${current ? "bg-blush-100" : ""}`}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className="flex items-baseline gap-4 py-4">{body}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

    </div>
  );
}
