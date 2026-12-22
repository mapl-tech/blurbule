"use client";

import { startTransition, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { confirmTimezone } from "@/app/actions/timezone";
import { canonicalZone, zoneChoices, zoneLabel, type ZoneChoice } from "@/lib/zones";
import { useIsClient } from "./AuthForms";
import { Clock } from "./icons";

/** The zone the device is set to, once in the browser (empty while rendering on the server). */
function useDeviceZone() {
  const client = useIsClient();
  return client ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
}

/**
 * The time zone, chosen first, every time, before someone picks a time or says when they're free (the user, 2026-12-12:
 * "so it doesn't become an excuse later"). What follows stays closed until they confirm it; it's saved as theirs, and
 * the page reloads its times in it.
 */
export function ZoneFirstForm({
  current,
  confirmedBefore,
  before,
  named,
  currentLabel,
  children,
}: {
  current: string;
  confirmedBefore: boolean;
  before: string;
  /** The named zones and their order, as the server worked them out (see ZoneFirst). */
  named: ZoneChoice[];
  /** `current`'s name, as the server gives it. */
  currentLabel: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const device = useDeviceZone();
  const client = useIsClient();
  // Named zones first (EST, GMT, CET, IST…), from the server, then every other place by its UTC offset. That second list
  // comes from the browser's own zone list, so it's drawn once in the browser: the server's can differ by a few names.
  const other = client ? zoneChoices().other : [];
  // UTC is what an account gets when the browser gave nothing, so it's never assumed: the device's zone is offered then.
  const suggested = confirmedBefore || current !== "UTC" ? current : device;
  const [picked, setPicked] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  // Toronto keeps New York’s clock and name, so it’s chosen as Eastern.
  const value = picked || canonicalZone(suggested);
  const places = named.find((z) => z.value === value)?.places;

  if (confirmed) {
    return (
      <div className="flex flex-col gap-6">
        <p id="timezone" className="flex scroll-mt-24 flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-2">
          <Clock className="size-[18px] text-rose-700" />
          <span>
            Times are in <strong className="font-semibold text-ink">{zoneLabel(current)}</strong>.
          </span>
          <button type="button" className="link font-semibold" onClick={() => setConfirmed(false)}>
            Change
          </button>
        </p>
        {children}
      </div>
    );
  }

  return (
    <form
      id="timezone"
      className="card flex scroll-mt-24 flex-col gap-4 p-5 md:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        start(async () => {
          const r = await confirmTimezone(value);
          if (r.error) return setError(r.error);
          // Together, so what opens already shows its times in the zone just confirmed.
          startTransition(() => {
            router.refresh();
            setConfirmed(true);
          });
        });
      }}
    >
      <div>
        <h2 className="text-title font-semibold text-ink">First, your time zone</h2>
        <p className="mt-1 max-w-[36rem] text-small text-ink-2">Check it’s where you’ll be {before}. Every time here is shown in it.</p>
      </div>
      <div className="flex flex-col items-start gap-3">
        <div className="w-full max-w-[40rem]">
          <label htmlFor="zone-first" className="field-label">
            Your time zone
          </label>
          <select
            id="zone-first"
            value={value}
            onChange={(e) => setPicked(e.target.value)}
            required
            className="input"
            aria-describedby={places ? "zone-first-places" : undefined}
          >
            {value ? null : <option value="">Choose your time zone…</option>}
            {value && !named.some((z) => z.value === value) && !(client && other.some((z) => z.value === value)) ? <option value={value}>{value === canonicalZone(current) ? currentLabel : zoneLabel(value)}</option> : null}
            <optgroup label="Time zones">
              {named.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.label}
                </option>
              ))}
            </optgroup>
            {client && (
              <optgroup label="Other places, by UTC offset">
                {other.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {places ? (
            <p id="zone-first-places" className="field-hint mt-1.5">
              Includes {places}
            </p>
          ) : null}
        </div>
        <button className="btn btn-primary" disabled={!value || pending}>
          {pending ? "Saving…" : "Use this time zone"}
        </button>
      </div>
      {device && canonicalZone(device) !== value && (
        <p className="text-label text-ink-2">
          Your device is set to {zoneLabel(device)}.{" "}
          <button type="button" className="link font-semibold" onClick={() => setPicked(canonicalZone(device))}>
            Use that
          </button>
        </p>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
