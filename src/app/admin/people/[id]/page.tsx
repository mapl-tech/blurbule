import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { artistSide, isSale, LIVE_BOOKED_STATUSES, LIVE_HELD_STATUSES, learnerSide, lookStatusWords, person, teamActions, type ArtistLook, type Person, type Sale, type SessionRow } from "@/lib/admin-people";
import { heardAboutLabel } from "@/lib/heard-about";
import { bookingLabel } from "@/lib/bookings";
import { knownUndertone, shadesName, toShades } from "@/lib/face";
import { formatUsd } from "@/lib/money";
import { expertBalance } from "@/lib/payments";
import { accountWords, bankWords, payoutAccount } from "@/lib/payout-account";
import { currencyPlural } from "@/lib/payout-routes";
import { lookKindLabel } from "@/lib/look-kinds";
import { problemReasonLabel } from "@/lib/problem-reasons";
import { taxProfile, taxWords } from "@/lib/tax";
import { one, parseJson } from "@/lib/db";
import { videoLength } from "@/lib/video";
import { adminZone, formatInZone, zoneLabel } from "@/lib/zones";
import { showArtist } from "@/app/actions/admin";
import { BackLink, PageSkeleton, learnerPriceCents, tutorialPriceCents } from "@/components/ui";
import { mediaUrl } from "@/lib/media";
import { isPlaylist } from "@/lib/storage-keys";
import { StoredVideo } from "@/components/StoredVideo";
import { BadgeForm, FacePhotoForm, ListingForm, SuspendForm, type ListingChoice } from "@/components/admin/PersonActions";
import { REMOVE_FOR_EVERYONE } from "@/lib/listing-choices";
import { Segmented, Stats } from "@/components/admin/Dash";
import { CheckChip, CheckList } from "@/components/admin/CheckChip";
import { checklistsSince, sessionChecks, tutorialCheckState, tutorialSaleChecks, verifiedBadgeState, type CheckItem } from "@/lib/admin-checklists";
import { badgeWords } from "@/components/admin/BadgeChip";
import { lengthShort } from "@/lib/booking-rules";
import { cardExpiry } from "@/lib/payment-issues";
import { FREE_LOOKS, looksWords, spotsOf } from "@/lib/look-spots";

export const metadata = { title: "Admin: Person" };

const day = (iso: string | null | undefined, tz: string) => (iso ? formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric" }) : null);
const when = (iso: string, tz: string) => formatInZone(iso, tz, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** A titled block of the file. */
function Block({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="card mt-4 p-5 md:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 id={`${id}-h`} className="text-title font-semibold text-ink">
          {title}
        </h3>
        {note && <p className="text-small text-ink-2">{note}</p>}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Label and value pairs, in columns. */
function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-label font-semibold text-ink-2">{k}</dt>
          <dd className="mt-1 text-small break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-small text-ink-2">{children}</p>;

/** A photo they uploaded, opened full size in a new tab, with what it is underneath. */
function Photo({ id, label, alt }: { id: string | null; label: string; alt: string }) {
  if (!id) return null;
  const src = mediaUrl(id)!;
  return (
    <figure className="flex w-32 shrink-0 flex-col gap-1.5">
      <a href={src} target="_blank" rel="noopener" className="block overflow-hidden rounded-[14px] bg-blush-100 ring-1 ring-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${src}?w=320`} alt={alt} loading="lazy" className="aspect-[3/4] w-full object-cover" />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <figcaption className="text-tag text-ink-2">{label}</figcaption>
    </figure>
  );
}

/** A video they uploaded, or a session recording, to watch here. */
function Clip({ id, path, label }: { id: string; path: string | null; label: ReactNode }) {
  return (
    <figure className="flex flex-col gap-1.5">
      <StoredVideo controls preload="metadata" src={mediaUrl(id)!} hls={!!path && isPlaylist(path)} className="aspect-video w-full rounded-[14px] bg-cocoa" />
      <figcaption className="text-tag text-ink-2">{label}</figcaption>
    </figure>
  );
}

const size = (bytes: number | null) => (bytes ? (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`) : null);

/** Recordings of their live sessions: watch only (the user, 2026-12-12). */
function Recordings({ rows, tz, other }: { rows: { file_id: string; created_at: string; booking_id: string; starts_at: string; other: string; other_id: string; size: number | null; path: string | null }[]; tz: string; other: "learner" | "artist" }) {
  return (
    <Block id="recordings" title="Session recordings" note="Watch only: kept while the learner’s account is open">
      {rows.length ? (
        <ul role="list" className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <li key={r.file_id}>
              <Clip
                id={r.file_id}
                path={r.path}
                label={
                  <>
                    Session on {when(r.starts_at, tz)} with <PersonLink id={r.other_id} name={r.other} deleted={0} side={other} />
                    {size(r.size) ? `, ${size(r.size)}` : ""}.{" "}
                    <Link href={`/admin/cases/${r.booking_id}`} className="link">Case file</Link>
                  </>
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No recordings.</Empty>
      )}
    </Block>
  );
}

/**
 * Their face photo (private: only they and our team see it), and deleting it so they take a new one. Both their
 * profiles share one (2026-12-14), so the Learner and Artist tabs show the same photo.
 */
function FaceBlock({ userId, side, face, tz, learns, teaches }: { userId: string; side: "learner" | "artist"; face: Awaited<ReturnType<typeof learnerSide>>["face"]; tz: string; learns: boolean; teaches: boolean }) {
  const onSide = side === "learner" ? learns : teaches;
  return (
    <Block id={`face-${side}`} title="Face photo" note={learns && teaches ? "Private: only they and our team see it. Both their profiles use it." : "Private: only they and our team see it"}>
      {face ? (
        <div className="flex flex-col gap-5 md:flex-row md:items-start">
          <div className="flex gap-3">
            <Photo id={face.photo_front} label={`Taken ${day(face.taken_at ?? face.consent_at, tz) ?? ""}`.trim()} alt="Their face photo" />
            <Photo id={face.photo_left} label="Left side" alt="Their face photo, left side" />
            <Photo id={face.photo_right} label="Right side" alt="Their face photo, right side" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-5">
            <Facts
              items={[
                ["Photo taken", day(face.taken_at ?? face.consent_at, tz) ?? "–"],
                ["Last changed", day(face.updated_at, tz) ?? "–"],
                ["Skin", face.skin_depth ? `${shadesName(toShades(face.skin_depth, face.skin_depth_2))}${knownUndertone(face.undertone) ? `, ${face.undertone} undertone` : ""}` : "Not set"],
                ["Skin type", face.skin_type ?? "Not given"],
              ]}
            />
            {onSide && <FacePhotoForm userId={userId} learns={learns} teaches={teaches} />}
          </div>
        </div>
      ) : (
        <Empty>
          {onSide
            ? side === "learner"
              ? "No face photo yet, so they can’t see matches or browse artists."
              : "No face photo yet, so learners can’t find them."
            : side === "learner"
              ? teaches
                ? "Their learner profile is deleted. Their face photo, if they have one, is on the Artist tab."
                : "Deleted with their learner profile."
              : learns
                ? "Their artist profile is deleted. Their face photo, if they have one, is on the Learner tab."
                : "Deleted with their artist profile."}
        </Empty>
      )}
    </Block>
  );
}

/** Another person, linked to their file on the right side. */
function PersonLink({ id, name, deleted, side }: { id: string; name: string; deleted: number; side: "learner" | "artist" }) {
  return (
    <Link href={`/admin/people/${id}?side=${side}`} className="font-medium text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
      {deleted ? "Deleted account" : name}
    </Link>
  );
}

/** What happened to a payment, in words. */
function payWords(p: { status: string; refunded_cents: number | null; total_cents: number | null }) {
  if (p.status === "refunded") return p.refunded_cents && p.total_cents && p.refunded_cents < p.total_cents ? `Part refunded (${formatUsd(p.refunded_cents)})` : "Refunded";
  if (p.status === "authorized") return "Card reserved, not charged yet";
  // Only a live session's card hold is let go (payments.releasePayment): declined, not answered in time, or withdrawn.
  if (p.status === "released") return "Card reservation released, not charged";
  if (p.refunded_cents) return `Part refunded (${formatUsd(p.refunded_cents)})`;
  return "Paid";
}

/** A sale's checklists: a tutorial's (the artist's before upload, the learner's after watching), or a session's. */
async function saleChecks(s: Sale, since: string) {
  if (s.kind === "live") {
    if (!s.starts_at || !s.ends_at || !s.booking_status) return [];
    return (await sessionChecks({ id: s.ref_id, status: s.booking_status, starts_at: s.starts_at, ends_at: s.ends_at }, s, since)).items;
  }
  const items = await tutorialSaleChecks({ id: s.ref_id, video_file: s.video_file, published_at: s.published_at, video_at: s.video_at }, s, since);
  // A deleted tutorial took its artist's checklist with it.
  return s.title === null ? items.slice(1) : items;
}

/** A row's checklists, or a dash when there are none. Given while they're still being looked up, so each row's come in together. */
async function Checks({ items: pending, tz }: { items: Promise<CheckItem[]>; tz: string }) {
  const items = await pending;
  return items.length ? <CheckList items={items} tz={tz} /> : <span className="text-ink-2">–</span>;
}

const th = "py-3 pr-4 text-left text-label font-semibold text-ink-2";
const td = "py-3 pr-4 align-top";

/** A table that scrolls sideways on a narrow screen rather than squeezing. */
function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="relative -mx-5 overflow-x-auto px-5 md:-mx-6 md:px-6">
      <table className="w-full min-w-[640px] text-small">
        <thead className="border-b border-line">
          <tr>{head}</tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line [&>tr:last-child]:border-0">{children}</tbody>
      </table>
    </div>
  );
}

async function SessionsTable({ rows, tz, other }: { rows: SessionRow[]; tz: string; other: "learner" | "artist" }) {
  const since = await checklistsSince();
  return (
    <Table
      head={
        <>
          <th scope="col" className={th}>Session</th>
          <th scope="col" className={th}>{other === "artist" ? "Artist" : "Learner"}</th>
          <th scope="col" className={th}>Status</th>
          <th scope="col" className={th}>Booked</th>
          <th scope="col" className={`${th} text-right`}>{other === "artist" ? "Paid" : "Their price"}</th>
          <th scope="col" className={th}>Checklists</th>
          <th scope="col" className={`${th} pr-0`}><span className="sr-only">Case file</span></th>
        </>
      }
    >
      {rows.map((b) => (
        <tr key={b.id}>
          <td className={`${td} whitespace-nowrap`}>
            {when(b.starts_at, tz)}
            <span className="block text-tag text-ink-2">{lengthShort(b.minutes)}</span>
          </td>
          <td className={td}>
            <PersonLink id={b.other_id} name={b.other} deleted={b.other_deleted} side={other} />
          </td>
          <td className={td}>{bookingLabel(b)}</td>
          <td className={`${td} whitespace-nowrap`}>{day(b.requested_at ?? b.created_at, tz)}</td>
          <td className={`${td} text-right tabular-nums`}>{(other === "artist" ? b.total_cents : b.price_cents) != null ? formatUsd((other === "artist" ? b.total_cents : b.price_cents)!) : "–"}</td>
          <td className={td}>
            <Checks items={sessionChecks(b, b.payment_id && b.payment_status ? { id: b.payment_id, status: b.payment_status, paid_at: b.paid_at } : null, since).then((c) => c.items)} tz={tz} />
          </td>
          <td className={`${td} pr-0 text-right whitespace-nowrap`}>
            <Link href={`/admin/cases/${b.id}`} className="link">Case file</Link>
          </td>
        </tr>
      ))}
    </Table>
  );
}

async function PersonFile({ params, searchParams }: { params: PageProps<"/admin/people/[id]">["params"]; searchParams: PageProps<"/admin/people/[id]">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/people");
  const tz = adminZone(me.timezone);
  const { id } = await params;
  const sp = await searchParams;
  const p = await person(id);
  if (!p) notFound();
  // The side asked for, if they've ever been on it; else the one they have.
  const side: "learner" | "artist" =
    sp.side === "artist" && p.ever_artist ? "artist" : sp.side === "learner" && p.ever_learner ? "learner" : p.ever_learner ? "learner" : "artist";

  const onSide = side === "learner" ? !!p.learner_since : !!p.artist_since;
  const signIn = [p.has_password && "Email and password", p.google && "Google"].filter(Boolean).join(" and ") || (p.deleted ? "None (deleted)" : "Not set");

  return (
    <div className="container-page pt-6">
      <BackLink href={`/admin/people${side === "artist" ? "?side=artist" : ""}`}>{side === "artist" ? "All artists" : "All learners"}</BackLink>

      <header className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <h1 className="display display-3 text-ink">{p.deleted ? "Deleted account" : p.name}</h1>
          <p className="mt-2 text-ink-2">
            {p.deleted ? (
              <>Deleted {day(p.deleted_at, tz) ?? "(date not recorded)"}. Name and email were removed; what they bought, sold and booked is kept for the records.</>
            ) : (
              <>
                <a href={`mailto:${p.email}`} className="link">{p.email}</a>
                <span className="text-ink-3">, account {p.id.slice(0, 8)}</span>
              </>
            )}
          </p>
        </div>
        {p.ever_learner && p.ever_artist ? (
          <Segmented
            label="Learner or artist side"
            items={[
              { label: "As a learner", href: `/admin/people/${id}?side=learner`, current: side === "learner" },
              { label: "As an artist", href: `/admin/people/${id}?side=artist`, current: side === "artist" },
            ]}
          />
        ) : null}
      </header>

      <Block id="account" title="Account">
        <Facts
          items={[
            ["Signed up", day(p.created_at, tz)],
            ["Last visit", day(p.last_seen_at, tz) ?? (p.deleted ? "–" : "Not since signing up")],
            ["Email confirmed", day(p.email_verified_at, tz) ?? (p.deleted ? "–" : "Not yet")],
            ["Signs in with", signIn],
            ["Learner since", p.learner_since ? day(p.learner_since, tz) : p.learner_left_at ? `Deleted ${day(p.learner_left_at, tz)}` : p.ever_learner ? "Deleted (date not recorded)" : "Not a learner"],
            ["Artist since", p.artist_since ? day(p.artist_since, tz) : p.artist_left_at ? `Deleted ${day(p.artist_left_at, tz)}` : p.ever_artist ? "Deleted (date not recorded)" : "Not an artist"],
            ["Account deleted", p.deleted ? (day(p.deleted_at, tz) ?? "Date not recorded") : "No"],
            ["Time zone", zoneLabel(p.timezone)],
            // "How did you hear about us?" at sign-up (optional, lib/heard-about.ts).
            ["Heard about us", heardAboutLabel(p.heard_about) ? `${heardAboutLabel(p.heard_about)}${p.heard_about_other ? `: “${p.heard_about_other}”` : ""}` : "Didn’t say"],
          ]}
        />
      </Block>

      {!p.deleted && (
        <section aria-labelledby="standing-h" className={`card mt-4 p-5 md:p-6 ${p.suspended_at ? "border-rose-400" : ""}`}>
          <h3 id="standing-h" className="text-title font-semibold text-ink">
            {p.suspended_at ? `Suspended since ${day(p.suspended_at, tz)}` : "In good standing"}
          </h3>
          <p className="mt-1 text-small text-ink-2">
            {p.suspended_at
              ? `${p.suspended_note ?? ""} They can sign in and watch what they bought, but can’t buy, book or sell.`
              : "Suspending lets them sign in and watch what they bought, but stops them buying, booking or selling. An artist is hidden from learners. Sessions already booked still go ahead."}
          </p>
          <div className="mt-4 max-w-[36rem]">
            <SuspendForm userId={p.id} suspended={!!p.suspended_at} />
          </div>
        </section>
      )}

      {side === "learner" ? <LearnerFile p={p} tz={tz} /> : <ArtistFile p={p} tz={tz} onSide={onSide} />}

      <TeamActions id={p.id} tz={tz} />
    </div>
  );
}

/** What our team did about them, newest first. */
async function TeamActions({ id, tz }: { id: string; tz: string }) {
  const rows = await teamActions(id);
  return (
    <Block id="team" title="What our team did" note="From the admin log">
      {rows.length ? (
        <ul role="list" className="flex flex-col divide-y divide-line text-small">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-0.5 py-2.5 first:pt-0 sm:flex-row sm:gap-6">
              <span className="shrink-0 text-ink-2 sm:w-56">{when(r.created_at, tz)}</span>
              <span className="text-ink">{r.summary}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>Nothing yet.</Empty>
      )}
    </Block>
  );
}

async function LearnerFile({ p, tz }: { p: Person; tz: string }) {
  const l = await learnerSide(p.id);
  const since = await checklistsSince();
  const saved = l.picks.filter((x) => x.choice === "saved");
  const passed = l.picks.filter((x) => x.choice === "passed");
  // Booked and held as on the learners list (lib/admin-people.ts); the list below still shows every request.
  const now = new Date().toISOString();
  const booked = l.sessions.filter((s) => LIVE_BOOKED_STATUSES.includes(s.status));
  const held = l.sessions.filter((s) => LIVE_HELD_STATUSES.includes(s.status)).length;
  const upcoming = booked.filter((s) => s.status === "confirmed" && s.ends_at > now).length;
  const waiting = l.sessions.filter((s) => s.status === "requested" && s.ends_at > now).length;
  return (
    <>
      <Stats
        label="As a learner, in figures"
        items={[
          { label: "Tutorials bought", value: String(l.purchases.filter((x) => x.status !== "refunded").length) },
          {
            label: "Live sessions booked",
            value: String(booked.length),
            note: [booked.length ? `${held} held` : "", upcoming ? `${upcoming} coming up` : "", waiting ? `${waiting} waiting for the artist` : ""].filter(Boolean).join(", ") || "none yet",
          },
          { label: "Spent", value: formatUsd(l.money.spent - l.money.refunded), note: l.money.refunded ? `after ${formatUsd(l.money.refunded)} refunded` : "nothing refunded" },
          { label: "Owes Blurbule", value: formatUsd(l.owes), tone: l.owes ? "warn" : "plain", note: l.owes ? "after a bank dispute ruled not valid" : "nothing owed" },
        ]}
      />

      <FaceBlock userId={p.id} side="learner" face={l.face} tz={tz} learns={!!p.learner_since} teaches={!!p.artist_since} />

      <Block id="bought" title="Tutorials bought" note={l.purchases.length ? `${l.purchases.length} in all` : undefined}>
        {l.purchases.length ? (
          <Table
            head={
              <>
                <th scope="col" className={th}>Bought</th>
                <th scope="col" className={th}>Tutorial</th>
                <th scope="col" className={th}>Artist</th>
                <th scope="col" className={`${th} text-right`}>Paid</th>
                <th scope="col" className={th}>Status</th>
                <th scope="col" className={th}>Checklists</th>
                <th scope="col" className={`${th} pr-0`}><span className="sr-only">Case file</span></th>
              </>
            }
          >
            {l.purchases.map((s) => (
              <tr key={s.id}>
                <td className={`${td} whitespace-nowrap`}>{day(s.paid_at ?? s.created_at, tz)}</td>
                <td className={td}>
                  <Link href={`/looks/${s.ref_id}`} className="link">{s.title ?? "A tutorial since deleted"}</Link>
                </td>
                <td className={td}>
                  <PersonLink id={s.expert_id} name={s.seller} deleted={s.seller_deleted} side="artist" />
                </td>
                <td className={`${td} text-right tabular-nums`}>{formatUsd(s.total_cents)}</td>
                <td className={td}>{payWords(s)}</td>
                <td className={td}>
                  <Checks items={saleChecks(s, since)} tz={tz} />
                </td>
                <td className={`${td} pr-0 text-right whitespace-nowrap`}>
                  <Link href={`/admin/cases/${s.id}`} className="link">Case file</Link>
                </td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty>Nothing bought yet.</Empty>
        )}
      </Block>

      <Block id="sessions" title="Live sessions" note={l.sessions.length ? "Times in your time zone" : undefined}>
        {l.sessions.length ? <SessionsTable rows={l.sessions} tz={tz} other="artist" /> : <Empty>No live sessions booked.</Empty>}
      </Block>

      <Block id="saved" title="Saved artists" note={`${saved.length} saved, ${passed.length} passed`}>
        {saved.length ? (
          <ul role="list" className="flex flex-wrap gap-x-5 gap-y-2 text-small">
            {saved.map((x) => (
              <li key={x.expert_id}>
                <PersonLink id={x.expert_id} name={x.name} deleted={0} side="artist" />
                <span className="text-ink-2"> on {day(x.created_at, tz)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No saved artists.</Empty>
        )}
      </Block>

      <Recordings rows={l.recordings} tz={tz} other="artist" />


      {l.reports.length > 0 && (
        <Block id="reports" title="Problems they reported">
          <ul role="list" className="flex flex-col gap-2 text-small">
            {l.reports.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span>
                  {day(r.created_at, tz)}: {problemReasonLabel(r.kind, r.reason)} <span className="text-ink-2">({r.status === "open" ? "open" : "decided"})</span>
                </span>
                <Link href={`/admin/cases/${r.payment_id}`} className="link">Case file</Link>
              </li>
            ))}
          </ul>
        </Block>
      )}
    </>
  );
}

async function ArtistFile({ p, tz, onSide }: { p: Person; tz: string; onSide: boolean }) {
  const a = await artistSide(p.id);
  const bal = await expertBalance(p.id);
  const account = await payoutAccount(p.id);
  const tax = await taxProfile(p.id);
  const pr = a.profile;
  // Look spots (lib/look-spots.ts): their first looks are free (one taught both ways counts as 2), and each look above them takes a spot a month.
  const spots = await spotsOf(p.id);
  const spotsFree = spots.until
    ? !!(await one("SELECT 1 FROM look_spots WHERE expert_id = ? AND cycle_end = ? AND kind = 'grace'", p.id, spots.until))
    : false;
  const up = a.looks.filter((l) => l.status === "published").length;
  const liveUp = a.looks.filter((l) => l.status === "published" && l.sell_live).length;
  // Counted as the People list counts them (isSale): a live session only once it's booked, held or missed by the learner.
  const sold = a.sales.filter(isSale);
  const soldFor = (kind: "video" | "live") => sold.filter((s) => s.kind === kind).reduce((n, s) => n + s.price_cents, 0);
  const styles = parseJson<string[]>(pr?.specialties ?? null, []);
  const upcoming = a.sessions.filter((s) => s.ends_at > a.now && (s.status === "confirmed" || s.status === "requested")).length;

  return (
    <>
      <Stats
        label="As an artist, in figures"
        items={[
          { label: "Looks up", value: String(up), note: `${a.looks.length - up} not on sale (drafts or off sale)` },
          { label: "Sales", value: String(sold.length), note: `${formatUsd(soldFor("video"))} in tutorials, ${formatUsd(soldFor("live"))} in live sessions, at their prices` },
          { label: "Earned", value: formatUsd(bal.lifetime), note: `${formatUsd(bal.sent)} sent, ${formatUsd(bal.waiting)} still to send` },
          { label: "Owes Blurbule", value: formatUsd(bal.owed), tone: bal.owed ? "warn" : "plain", note: bal.owed ? "charged to their card, else off their next payouts" : "nothing owed" },
        ]}
      />

      {pr?.hidden_at && !pr.left_at && onSide && (
        <section aria-labelledby="hidden-h" className="card mt-4 border-rose-400 p-5 md:p-6">
          <h3 id="hidden-h" className="text-title font-semibold text-ink">Hidden from learners since {day(pr.hidden_at, tz)}</h3>
          {pr.hidden_note && (
            <p className="mt-1 text-small text-ink">{pr.hidden_note.startsWith("Account suspended:") ? pr.hidden_note : `After a report: ${pr.hidden_note}`}</p>
          )}
          {pr.hidden_booking_id && (
            <p className="mt-1 text-small text-ink">
              After missing{" "}
              <Link href={`/admin/cases/${pr.hidden_booking_id}`} className="link">
                {pr.hidden_session_at ? `the session with ${pr.hidden_learner ?? "a learner"} on ${day(pr.hidden_session_at, tz)}` : "a live session"}
              </Link>
              .
            </p>
          )}
          {!pr.hidden_note && !pr.hidden_booking_id && <p className="mt-1 text-small text-ink">After missing a live session.</p>}
          <p className="mt-2 max-w-[44rem] text-small text-ink-2">
            While hidden: no matches, page, sales or new bookings. Their booked sessions still go ahead, and buyers keep their tutorials. Look into what
            happened, and show them again when they should be. What they owe is charged to their saved card, or comes off their next payouts if it can’t be.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {p.suspended_at ? (
              <p className="text-small font-medium text-ink">Their account is suspended, so they stay hidden until the suspension is lifted.</p>
            ) : (
              <form action={showArtist.bind(null, p.id)}>
                <button className="btn btn-primary btn-sm">Show them to learners again</button>
              </form>
            )}
            {!p.deleted && (
              <a
                href={`mailto:${p.email}?subject=${encodeURIComponent(pr.hidden_note?.startsWith("Account suspended:") ? "Your Blurbule account" : pr.hidden_note ? "A report about your Blurbule page" : "Your missed session on Blurbule")}`}
                className="btn btn-secondary btn-sm"
              >
                Email them
              </a>
            )}
          </div>
        </section>
      )}

      <FaceBlock userId={p.id} side="artist" face={a.face} tz={tz} learns={!!p.learner_since} teaches={!!p.artist_since} />

      <Block id="profile" title="Artist profile">
        {pr && onSide ? (
          <Facts
            items={[
              ["Experience", pr.years_experience != null ? `${pr.years_experience} year${pr.years_experience === 1 ? "" : "s"}` : "Not given"],
              ["Styles", styles.length ? styles.join(", ") : "None chosen"],
              [
                "Live sessions",
                pr.live_enabled
                  ? `On, ${liveUp} look${liveUp === 1 ? "" : "s"} taught live, each with its own length and price (below)`
                  : "Off",
              ],
              ["Live sessions coming up", String(upcoming)],
              [
                "Paid to",
                !account
                  ? "No payout account yet"
                  : account.method === "local"
                    ? `${accountWords(account)}${bankWords(account) ? ` (${bankWords(account)})` : ""}, paid by Wise in ${currencyPlural(account.currency)}`
                    : `${account.method === "wise" ? "Wise account" : "US bank account"} ending ${account.account_last4}`,
              ],
              ["Tax information", tax ? taxWords(tax, tz) : "Not given yet: payouts and new live bookings wait for it"],
              // Expired, new bookings and publishing pause until a new card is saved (the user, 2026-12-15).
              ["Card on file", pr.card_last4
                ? `${pr.card_brand ?? "Card"} ending ${pr.card_last4}${pr.card_exp ? `, expires ${pr.card_exp}` : ""}${cardExpiry(pr.card_exp) === "expired" ? ". Expired: new bookings and publishing are paused" : ""}`
                : "None saved, so they can’t publish looks or be booked"],
              [
                "Look spots",
                `${looksWords(spots.looks)} counted, ${FREE_LOOKS} free` +
                  (spots.until && spots.paid ? `; ${spots.paid} spot${spots.paid === 1 ? "" : "s"} ${spotsFree ? "free" : "paid"} until ${day(spots.until, tz)}` : "; no spots") +
                  (spots.owed
                    ? `. Renewal owed: ${formatUsd(spots.owed.cents + spots.owed.tax_cents)}, ${looksWords(spots.hidden.length)} hidden until it’s paid, deleted after ${day(spots.owed.cycle_end, tz)}`
                    : ""),
              ],
              ["Videos uploaded", a.uploads ? `${a.uploads.n} (${(a.uploads.bytes / 1e9).toFixed(2)} GB)` : "0"],
              ["Bio", pr.bio || "Not written"],
            ]}
          />
        ) : (
          <Empty>Deleted with their artist profile. Tutorials learners bought are kept for them.</Empty>
        )}
      </Block>

      <Block id="tutorials" title="Looks" note={a.looks.length ? "Prices are the artist’s; learners see a third added (a tutorial’s rounded up to the next whole dollar), and pay the card processing fee and any applicable taxes at checkout" : undefined}>
        {a.looks.length ? (
          <ul role="list" className="flex flex-col divide-y divide-line">
            {a.looks.map((l) => (
              <TutorialRow key={l.id} l={l} tz={tz} />
            ))}
          </ul>
        ) : (
          <Empty>No looks yet.</Empty>
        )}
      </Block>

      <Block id="sales" title="Sales" note={a.sales.length ? "Who bought what, and when" : undefined}>
        {a.sales.length ? <SalesTable rows={a.sales} tz={tz} /> : <Empty>Nothing sold yet.</Empty>}
      </Block>

      <Block id="sessions" title="Live sessions booked with them" note={a.sessions.length ? "Times in your time zone" : undefined}>
        {a.sessions.length ? <SessionsTable rows={a.sessions} tz={tz} other="learner" /> : <Empty>No live sessions booked.</Empty>}
      </Block>

      <Recordings rows={a.recordings} tz={tz} other="learner" />
    </>
  );
}

/**
 * What our team can do to a tutorial as it is now (the user, 2026-12-12). One a learner bought or booked is never
 * deleted (lib/studio lookTakenSql): they keep watching it, or keep its name and products on their session page.
 */
function listingChoices(l: ArtistLook): ListingChoice[] {
  const legal = l.removable ? [REMOVE_FOR_EVERYONE] : [];
  return [...ownChoices(l), ...legal];
}

function ownChoices(l: ArtistLook): ListingChoice[] {
  if (l.left_at || l.deleted_at) return [];
  // One taken down while it was off sale until it's fixed goes back to that (moderation.restoreLook).
  if (l.removed_at) return [{ value: "putback", label: l.held_at ? "Undo the take-down (still off sale until it’s fixed)" : "Put it back on sale" }];
  if (l.held_at) return [{ value: "unhold", label: "Back on sale (fix checked)" }, { value: "takedown", label: "Take it down" }];
  const del = l.taken ? [] : [{ value: "delete" as const, label: "Delete the listing" }];
  if (l.hidden_at) return [{ value: "show", label: "Show it again" }, ...del];
  if (l.status === "published")
    return [
      { value: "hide", label: "Hide it (an unpaid listing, say)" },
      { value: "hold", label: "Off sale until it’s fixed" },
      { value: "takedown", label: "Take it down" },
      ...del,
    ];
  return del;
}

/** One tutorial: its photos and video with their dates, where it stands, and what our team can do. */
async function TutorialRow({ l, tz }: { l: ArtistLook; tz: string }) {
  const choices = listingChoices(l);
  const badge = await verifiedBadgeState(l);
  const why = l.removed_at ? l.removed_note : l.hidden_at ? l.hidden_note : l.held_at ? l.review_note : null;
  return (
    <li className="grid gap-5 py-6 first:pt-0 last:pb-0 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <Link href={`/looks/${l.id}`} className="text-body font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
            {l.title || "Untitled"}
          </Link>
          <span className="chip text-[13px]">{lookStatusWords(l, tz)}</span>
        </div>
        <p className="mt-1 text-small text-ink-2">
          Uploaded {day(l.created_at, tz)}
          {l.kind !== "full" ? `, ${lookKindLabel(l.kind).toLowerCase()} (not used for matching)` : ""}
          {l.sell_tutorial
            ? `, tutorial ${formatUsd(l.price_cents)} (learners see ${formatUsd(tutorialPriceCents(l.price_cents))}), ${badgeWords(badge)}, ${
                l.sold ? `sold ${l.sold} for ${formatUsd(l.sold_cents)}` : "not sold yet"
              }`
            : ""}
          {l.sell_live && l.live_price_cents
            ? `, live ${l.live_minutes ? lengthShort(l.live_minutes) : "(no length set)"} for ${formatUsd(l.live_price_cents)} (learners see ${formatUsd(learnerPriceCents(l.live_price_cents))})`
            : ""}
        </p>
        {why && <p className="mt-2 text-small text-ink">Our note: {why}</p>}
        <div className="mt-4 flex flex-wrap gap-3">
          <Photo id={l.photo_before} label="Before (bare face)" alt={`${l.title}: before`} />
          <Photo id={l.photo_front} label="Finished look" alt={`${l.title}: finished look`} />
          {!l.photo_before && !l.photo_front && <Empty>No photos yet.</Empty>}
        </div>
        <div className="mt-4 max-w-[40rem]">
          {l.video_file ? (
            <Clip
              id={l.video_file}
              path={l.video_path}
              label={`Video uploaded ${day(l.video_uploaded_at ?? l.created_at, tz)}${l.video_seconds ? `, ${videoLength(l.video_seconds)}` : ""}`}
            />
          ) : (
            <Empty>{l.sell_tutorial ? "No video yet." : "Taught live only: no video."}</Empty>
          )}
          {l.video_file && (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-small text-ink-2">
              Their checklist for this video
              <CheckChip s={await tutorialCheckState(l)} kind="tick" tz={tz} />
            </p>
          )}
        </div>
      </div>
      <div className="xl:border-l xl:border-line xl:pl-6">
        {choices.length ? (
          <ListingForm lookId={l.id} choices={choices} />
        ) : (
          <Empty>
            {l.left_at
              ? "The artist deleted their profile. It stays only for the learners who bought it."
              : l.deleted_at
                ? "The artist deleted this look. It stays only for the learners who bought or booked it."
                : "Nothing to do."}
          </Empty>
        )}
        {l.sold > 0 && !l.left_at && !l.deleted_at ? (
          <p className="mt-3 text-tag text-ink-2">Bought by {l.sold} learner{l.sold === 1 ? "" : "s"}, so it can’t be deleted: they keep watching it. Take it down instead.</p>
        ) : l.taken && !l.left_at && !l.deleted_at ? (
          <p className="mt-3 text-tag text-ink-2">Booked for a live session, so it can’t be deleted: learners keep its name and products on their session pages. Take it down instead.</p>
        ) : null}
        {l.sell_tutorial && badge.state !== "not" ? (
          <div className="mt-5 border-t border-line pt-4">
            <p className="mb-2 text-label font-semibold text-ink">{badge.state === "removed" ? "Verified badge, removed by our team" : "Verified badge"}</p>
            <BadgeForm lookId={l.id} removed={badge.state === "removed"} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

async function SalesTable({ rows, tz }: { rows: Sale[]; tz: string }) {
  const since = await checklistsSince();
  return (
    <Table
      head={
        <>
          <th scope="col" className={th}>Sold</th>
          <th scope="col" className={th}>What</th>
          <th scope="col" className={th}>Learner</th>
          <th scope="col" className={`${th} text-right`}>Their price</th>
          <th scope="col" className={`${th} text-right`}>Their share</th>
          <th scope="col" className={th}>Status</th>
          <th scope="col" className={th}>Checklists</th>
          <th scope="col" className={`${th} pr-0`}><span className="sr-only">Case file</span></th>
        </>
      }
    >
      {rows.map((s) => (
        <tr key={s.id}>
          <td className={`${td} whitespace-nowrap`}>{day(s.paid_at ?? s.created_at, tz)}</td>
          <td className={td}>
            {s.kind === "video" ? (
              <Link href={`/looks/${s.ref_id}`} className="link">{s.title ?? "A tutorial since deleted"}</Link>
            ) : (
              <>Live session{s.starts_at ? ` on ${when(s.starts_at, tz)}` : ""}</>
            )}
          </td>
          <td className={td}>
            <PersonLink id={s.user_id} name={s.buyer} deleted={s.buyer_deleted} side="learner" />
          </td>
          <td className={`${td} text-right tabular-nums`}>{formatUsd(s.price_cents)}</td>
          <td className={`${td} text-right tabular-nums`}>{formatUsd(s.expert_net_cents)}</td>
          <td className={td}>{s.kind === "live" && s.booking_status ? bookingLabel({ status: s.booking_status, move_asked_at: null, free_times_at: null }) : payWords(s)}</td>
          <td className={td}>
            <Checks items={saleChecks(s, since)} tz={tz} />
          </td>
          <td className={`${td} pr-0 text-right whitespace-nowrap`}>
            <Link href={`/admin/cases/${s.id}`} className="link">Case file</Link>
          </td>
        </tr>
      ))}
    </Table>
  );
}

export default function PersonPage(props: PageProps<"/admin/people/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PersonFile params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
