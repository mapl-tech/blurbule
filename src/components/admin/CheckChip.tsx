import type { CheckItem, CheckState } from "@/lib/admin-checklists";
import { formatInZone } from "@/lib/zones";

/*
 * A checklist's state as a chip, in the same words on every admin page (lib/admin-checklists.ts): "Completed" or "Not
 * completed" (the user, 2026-12-13), with when, or why not, on the line under it. The words carry it; the colour only
 * backs them up: green completed with everything ticked, amber completed with something unticked (or an artist's form
 * their pay waits for), peach a problem reported, grey nothing to do or not completed.
 */

export type CheckKind = CheckItem["kind"];

const TONES = {
  good: "bg-sage-soft text-sage",
  warn: "bg-amber-soft text-amber",
  report: "bg-tint-peach text-tangerine-ink",
  plain: "bg-paper-2 text-ink-2",
} as const;

const date = (iso: string, tz: string) => formatInZone(iso, tz, { month: "short", day: "numeric" });
const dateTime = (iso: string, tz: string) => formatInZone(iso, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const COMPLETED = "Completed";
const NOT_COMPLETED = "Not completed";

/**
 * Why there isn't one, for the line under "Not completed": "Not ticked: uploaded before checklists began" becomes
 * "Uploaded before checklists began", "No video to tick" "No video yet", and "After the session" "Due after the session".
 */
function noneWhy(why: string) {
  if (why === "No video to tick") return "No video yet";
  const rest = why.replace(/^Not ticked(: )?/, "");
  if (!rest) return undefined;
  const line = /^(After|Once) /.test(rest) ? `Due ${rest[0].toLowerCase()}${rest.slice(1)}` : rest;
  return line[0].toUpperCase() + line.slice(1);
}

/** The words and tone for a checklist's state: "Completed" or "Not completed" for the chip, and `sub`, a line under it. */
export function checkWords(s: CheckState, kind: CheckKind, tz: string): { text: string; sub?: string; tone: keyof typeof TONES } {
  switch (s.state) {
    case "done":
      if (kind === "tick") return s.later ? { text: COMPLETED, sub: `${date(s.at, tz)}, after this sale`, tone: "warn" } : { text: COMPLETED, sub: date(s.at, tz), tone: "good" };
      if (kind === "ready") return { text: COMPLETED, sub: dateTime(s.at, tz), tone: "good" };
      return s.missed
        ? { text: COMPLETED, sub: `${date(s.at, tz)}: ${s.missed} ${s.missed === 1 ? "item" : "items"} not ticked`, tone: "warn" }
        : { text: COMPLETED, sub: `${date(s.at, tz)}: every item ticked`, tone: "good" };
    case "due":
      return { text: NOT_COMPLETED, sub: `Due by ${dateTime(s.until, tz)}`, tone: "plain" };
    case "waiting":
      return { text: NOT_COMPLETED, sub: "Their pay waits for it", tone: "warn" };
    case "late":
      return { text: NOT_COMPLETED, sub: "Time ran out", tone: "plain" };
    case "reported":
      return { text: NOT_COMPLETED, sub: `Reported a problem ${date(s.at, tz)}`, tone: "report" };
    case "none":
      return { text: NOT_COMPLETED, sub: noneWhy(s.why), tone: "plain" };
  }
}

/** One checklist's state as a chip, with its line of detail under it (or beside it, `inline`). */
export function CheckChip({ s, kind, tz, inline = false }: { s: CheckState; kind: CheckKind; tz: string; inline?: boolean }) {
  const w = checkWords(s, kind, tz);
  return (
    <span className={`inline-flex ${inline ? "flex-wrap items-center gap-x-1.5" : "flex-col items-start gap-0.5"}`}>
      <span className={`inline-block max-w-full rounded-[10px] px-2.5 py-0.5 text-tag font-semibold ${TONES[w.tone]}`}>{w.text}</span>
      {w.sub && <span className="text-tag text-ink-2">{w.sub}</span>}
    </span>
  );
}

/** Who filled what: a small label over each chip, for a cell or a card with more than one. */
export function CheckList({ items, tz }: { items: CheckItem[]; tz: string }) {
  return (
    <dl className="flex flex-col gap-1.5">
      {items.map((i) => (
        <div key={i.label} className="flex flex-col items-start gap-0.5">
          <dt className="text-tag text-ink-2">{i.label}</dt>
          <dd>
            <CheckChip s={i.s} kind={i.kind} tz={tz} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
