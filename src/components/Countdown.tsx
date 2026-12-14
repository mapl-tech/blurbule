"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useIsClient } from "./AuthForms";
import { Clock } from "./icons";

/** "2 days 4 h left", "3 h 12 min left", "8:05 left" (minutes and seconds in the last hour). */
function left(ms: number) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400), h = Math.floor((s % 86_400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} day${d === 1 ? "" : "s"} ${h} h left`;
  if (h > 0) return `${h} h ${m} min left`;
  return `${m}:${String(s % 60).padStart(2, "0")} left`;
}

/** The same, in words for screen readers: "2 days 4 hours left", "3 hours 12 minutes left", "8 minutes 5 seconds left". */
function spoken(ms: number) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400), h = Math.floor((s % 86_400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? "" : "s"}`;
  if (d > 0) return `${n(d, "day")} ${n(h, "hour")} left`;
  if (h > 0) return `${n(h, "hour")} ${n(m, "minute")} left`;
  return `${n(m, "minute")} ${n(sec, "second")} left`;
}

/**
 * A real deadline, counting down on the page (the user, 2026-12-12): never a made-up one. When it passes, the page
 * reloads to show what happened. `label` says what it's for, for screen readers and as a tooltip.
 */
export function Countdown({ until, label, className = "" }: { until: string; label: string; className?: string }) {
  const client = useIsClient();
  const router = useRouter();
  const end = Date.parse(until);
  const [now, setNow] = useState(() => Date.now());
  const ms = end - now;
  useEffect(() => {
    if (ms <= 0) return;
    // Every second in the last hour, else every 30 seconds.
    const t = setTimeout(() => setNow(Date.now()), ms < 3_600_000 ? 1000 : 30_000);
    return () => clearTimeout(t);
  }, [now, ms]);
  useEffect(() => {
    if (client && ms <= 0) router.refresh();
  }, [client, ms <= 0, router]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!client) return <span className={`chip invisible ${className}`} aria-hidden>0 h 00 min left</span>;
  const urgent = ms > 0 && ms < 3_600_000;
  return (
    <span role="timer" title={label} aria-label={`${label}: ${ms > 0 ? spoken(ms) : "time’s up"}`} className={`chip gap-1.5 tabular-nums ${urgent ? "chip-strong" : ""} ${className}`}>
      <Clock className="size-4" />
      {ms > 0 ? left(ms) : "Time’s up"}
    </span>
  );
}
