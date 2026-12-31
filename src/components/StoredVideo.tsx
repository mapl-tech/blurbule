"use client";

import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type MouseEvent, type RefObject } from "react";
import { HLS_MIME } from "@/lib/storage-keys";

type HlsPlayer = import("hls.js").default;

type Props = Omit<ComponentPropsWithoutRef<"video">, "src"> & {
  /** The video's address on our site (/api/media/<id>). */
  src: string;
  /** It's a playlist of short pieces, not a single file. */
  hls: boolean;
  /** For a player that controls the video itself (jumping to a chapter, say). */
  videoRef?: RefObject<HTMLVideoElement | null>;
  /** Watched here, never downloaded: no download button, and no "Save video as" (tutorials and recordings, the terms). */
  watchOnly?: boolean;
};

/**
 * A video we keep (a tutorial or a session recording), played from our media route. A video that's ready to watch is
 * a playlist of 6-second pieces (HLS, lib/storage-keys.ts): Safari and iPhones play that themselves, and every other
 * browser plays it through hls.js (its smaller build), loaded only when such a video is on the page. Pieces are fetched only once someone
 * presses play, like a plain video with preload="metadata", so opening a page costs next to nothing. A video still as it
 * was uploaded or recorded plays as an ordinary file.
 *
 * If it stops loading (the connection dropped, or access ended part way, such as after a refund), it says so, with a
 * button to try again from where it stopped.
 */
export function StoredVideo(props: Props) {
  // A different video starts afresh.
  return <Player key={props.src} {...props} />;
}

function Player({ src, hls, videoRef, watchOnly, children, ...props }: Props) {
  const own = useRef<HTMLVideoElement | null>(null);
  const elementRef = videoRef ?? own;
  const [failed, setFailed] = useState(false);
  // Each try sets the video up afresh; a retry picks up where it stopped, and plays.
  const [attempt, setAttempt] = useState(0);

  // Full screen on a phone turns a landscape video sideways (the user, 2026-12-30: "allow videos to be rotatable (to
  // landscape) on mobile screen"), where the browser lets a page turn the screen (Chrome on Android), and lets go when
  // full screen ends. Safari on an iPhone plays full screen in its own player, which turns with the phone by itself.
  useEffect(() => {
    const el = elementRef.current;
    const orientation = typeof screen !== "undefined" ? (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }) : null;
    if (!el || !orientation?.lock) return;
    let locked = false;
    const full = () => document.fullscreenElement === el;
    // Sideways for a wide (or square) video; a tall one stays upright. A video not started yet has no size until it
    // loads, so that waits for its first frame's size.
    const turn = () => {
      if (!full() || !el.videoWidth || el.videoWidth < el.videoHeight) return;
      orientation.lock!("landscape").then(
        () => {
          locked = true;
          // Left full screen while the phone was turning.
          if (!full()) {
            locked = false;
            try {
              orientation.unlock();
            } catch {}
          }
        },
        () => {},
      );
    };
    const onChange = () => {
      if (full()) {
        const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;
        if (!phone) return;
        if (el.videoWidth) turn();
        else el.addEventListener("loadedmetadata", turn, { once: true });
      } else if (locked) {
        locked = false;
        try {
          orientation.unlock();
        } catch {}
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      el.removeEventListener("loadedmetadata", turn);
    };
  }, [elementRef]);
  const resumeAt = useRef(0);

  useEffect(() => {
    const el = elementRef.current;
    if (!el) return;
    const retrying = attempt > 0;
    const at = resumeAt.current;
    let player: HlsPlayer | null = null;
    let stopped = false;
    // Pressing play, or choosing a chapter, can come before hls.js has loaded: it's remembered (and where from), and
    // the pieces start loading as soon as hls.js is ready. Otherwise the video would sit there, "playing" nothing.
    let wanted = retrying;
    let wantedAt = 0;
    let begin: (() => void) | null = null;
    const onPlay = () => {
      wanted = true;
      if (el.currentTime > 0) wantedAt = el.currentTime;
      begin?.();
    };
    const fail = () => {
      if (stopped) return;
      resumeAt.current = el.currentTime || at;
      setFailed(true);
    };
    const resume = () => {
      if (!retrying) return;
      if (at > 0) el.currentTime = at;
      void el.play().catch(() => {});
    };

    // The browser plays it itself: a single file, or pieces in Safari and on iPhones.
    const playNatively = () => {
      el.addEventListener("error", fail);
      if (hls) el.src = src;
      else if (retrying) el.load();
      resume();
    };

    // Safari, and every browser on iPhones and iPads (they're all Safari's engine underneath), plays pieces best itself:
    // AirPlay works, and it's easiest on the battery. Other browsers may say they can too (Chrome does), but can't play
    // ours, so they use hls.js.
    const apple = /^Apple/.test(navigator.vendor) && el.canPlayType(HLS_MIME) !== "";
    if (!hls || apple) playNatively();
    else {
      el.addEventListener("play", onPlay);
      void import("hls.js/light").then(({ default: Hls }) => {
        if (stopped) return;
        if (!Hls.isSupported()) {
          // No way for hls.js to play here (a very old browser): the browser's own player, if it says it has one.
          el.removeEventListener("play", onPlay);
          if (el.canPlayType(HLS_MIME)) playNatively();
          else fail();
          return;
        }
        const p = new Hls({ autoStartLoad: false, startPosition: at > 0 ? at : -1, backBufferLength: 90 });
        player = p;
        let parsed = false;
        let started = false;
        let recovered = false;
        // Pressed play before the page had finished loading (the "play" went by before anything listened).
        if (!el.paused) wanted = true;
        begin = () => {
          if (!parsed || started) return;
          started = true;
          const from = el.currentTime > 0 ? el.currentTime : wantedAt || at;
          p.startLoad(from > 0 ? from : -1);
        };
        p.on(Hls.Events.MANIFEST_PARSED, () => {
          parsed = true;
          if (wanted) begin?.();
        });
        p.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          // A hiccup in decoding is usually fixed by resetting the decoder, once.
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            p.recoverMediaError();
            return;
          }
          fail();
          p.destroy();
          if (player === p) player = null;
        });
        // Nothing is fetched until it's played (choosing a chapter plays it too).
        p.attachMedia(el);
        p.loadSource(src);
        if (retrying) void el.play().catch(() => {});
      });
    }

    return () => {
      stopped = true;
      begin = null;
      el.removeEventListener("error", fail);
      el.removeEventListener("play", onPlay);
      player?.destroy();
      player = null;
    };
  }, [src, hls, attempt, elementRef]);

  return (
    <>
      <video
        ref={elementRef}
        src={hls ? undefined : src}
        {...(watchOnly ? { controlsList: "nodownload", onContextMenu: (e: MouseEvent<HTMLVideoElement>) => e.preventDefault() } : {})}
        {...props}
      >
        {children}
      </video>
      {failed && (
        <p role="alert" className="notice notice-warn mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>The video stopped loading. Check your connection, then try again.</span>
          <button
            type="button"
            className="-my-2 inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </p>
      )}
    </>
  );
}
