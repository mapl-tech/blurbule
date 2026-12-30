import { appBody, appJson, appUser } from "@/lib/app-auth";
import { appFees, artistTabGate } from "@/lib/app-studio";
import { appAvailability, appLiveLine } from "@/lib/app-availability";
import { saveHours, saveLiveSettings } from "@/app/actions/studio";
import { confirmTimezone } from "@/app/actions/timezone";
import { getCurrentUser } from "@/lib/auth";

// The Availability page in the iPhone app (lib/app-availability.ts): GET is the page, as the site's /studio/live shows
// it; POST saves one change through the very actions the site's forms use, and answers with how it went and the page as
// it is now. `do`: "settings" (enabled, recordingConsent), "zone" (timezone) or "hours" (timezone, dates, slots, each
// slot "YYYY-MM-DD|HH:MM|HH:MM" as the site's calendar sends it). ?device= is the phone's own time zone, offered when
// the one picked isn't it.

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your availability." }, 401);
  const gate = await artistTabGate(user, "availability");
  if (gate) return gate;
  return appJson(await appAvailability(user, appFees(req), new URL(req.url).searchParams.get("device")));
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to change your availability." }, 401);
  const gate = await artistTabGate(user, "availability");
  if (gate) return gate;
  // A whole calendar's hours: up to 14 dates of 24 times each, as the site's form can send.
  const read = await appBody(req, 32768);
  if (!read.ok) return read.response;
  const body = read.body;
  const fees = appFees(req);

  let state: { error?: string; fieldErrors?: Record<string, string>; ok?: string } | undefined;
  switch (body.do) {
    case "settings": {
      const form = new FormData();
      if (body.enabled === true) form.set("enabled", "on");
      if (body.recordingConsent === true) form.set("recordingConsent", "on");
      state = await saveLiveSettings(undefined, form);
      break;
    }
    case "zone":
      state = await confirmTimezone(typeof body.timezone === "string" ? body.timezone : "");
      break;
    case "hours": {
      const form = new FormData();
      form.set("timezone", typeof body.timezone === "string" ? body.timezone : "");
      for (const d of strings(body.dates)) form.append("date", d);
      for (const s of strings(body.slots)) form.append("slot", s);
      state = await saveHours(undefined, form);
      break;
    }
    default:
      return appJson({ error: "That change isn’t one we know. Update the app and try again." }, 400);
  }
  // The page as it is now, in the zone just confirmed when that was the change.
  const now = (await getCurrentUser()) ?? user;
  const fieldErrors = state?.fieldErrors ? Object.fromEntries(Object.entries(state.fieldErrors).map(([k, v]) => [k, appLiveLine(v, fees)])) : undefined;
  return appJson({
    ok: state?.ok,
    error: state?.error ? appLiveLine(state.error, fees) : undefined,
    fieldErrors,
    page: await appAvailability(now, fees, new URL(req.url).searchParams.get("device")),
  });
}
