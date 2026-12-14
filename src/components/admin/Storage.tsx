import { setHostingPrices } from "@/app/actions/admin";
import { formatUsd } from "@/lib/money";
import { sizeText, storageReport } from "@/lib/storage-report";
import { formatInZone } from "@/lib/zones";

const dollars = (n: number) => (n > 0 && n < 0.01 ? "under $0.01" : formatUsd(Math.round(n * 100)));
const price = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What storage keeps and what's sent, what it costs, and how the video worker is getting on (lib/storage-report.ts). */
export async function Storage({ saved, zone }: { saved: boolean; zone: string }) {
  const r = await storageReport();
  const when = (iso: string) => formatInZone(iso, zone, { weekday: "short", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const anyPrice = r.prices.storage !== null || r.prices.traffic !== null;
  const total = (r.cost.storage ?? 0) + (r.cost.traffic ?? 0);
  return (
    <section className="mt-14" aria-labelledby="storage-h">
      <h2 id="storage-h" className="display display-4 scroll-mt-24 text-ink">
        Storage and traffic
      </h2>
      <p className="mt-2 max-w-[44rem] text-small text-ink-2">
        What storage keeps of people’s photos and videos, and what’s sent when they’re viewed. Videos are compressed to 500
        MB or less as they come in, and photos to 2,400 pixels across.
      </p>

      <div className="mt-8 grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="self-start">
        <table className="w-full text-small">
          <caption className="mb-2 text-left text-body font-semibold text-ink">Kept in storage</caption>
          <thead>
            <tr className="border-b border-line text-left text-label text-ink-2">
              <th scope="col" className="py-2 pr-4 font-normal">What</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">Files</th>
              <th scope="col" className="py-2 text-right font-normal">Size</th>
            </tr>
          </thead>
          <tbody>
            {r.stored.map((s) => (
              <tr key={s.label} className="border-b border-line">
                <th scope="row" className="py-2.5 pr-4 text-left font-normal text-ink">{s.label}</th>
                <td className="py-2.5 pr-4 text-right tabular-nums text-ink-2">{s.files.toLocaleString("en-US")}</td>
                <td className="py-2.5 text-right tabular-nums text-ink">{sizeText(s.bytes)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="py-2.5 pr-4 text-left font-semibold text-ink">All together</th>
              <td />
              <td className="py-2.5 text-right font-semibold tabular-nums text-ink">{sizeText(r.storedBytes)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-3 text-small text-ink-2">
          {r.walk ? (
            <>
              Storage itself held {count(r.walk.all.objects, "file")}, {sizeText(r.walk.all.bytes)} in all, when the clean-up last counted ({when(r.walk.at)}).
              {r.walk.removed.objects > 0 && ` It removed ${count(r.walk.removed.objects, "file")} no account owned any more (${sizeText(r.walk.removed.bytes)}).`}
              {r.walk.unknown.objects > 0 && ` ${count(r.walk.unknown.objects, "file")} (${sizeText(r.walk.unknown.bytes)}) didn’t follow the site’s naming, so they were left alone: worth a look in the storage dashboard.`}
            </>
          ) : (
            "Smaller copies of photos are counted by the clean-up, which runs every 6 hours."
          )}
        </p>
        </div>

        <table className="w-full self-start text-small">
          <caption className="mb-2 text-left text-body font-semibold text-ink">Sent to people’s screens</caption>
          <thead>
            <tr className="border-b border-line text-left text-label text-ink-2">
              <th scope="col" className="py-2 pr-4 font-normal">What</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">This month so far</th>
              <th scope="col" className="py-2 text-right font-normal">Last month</th>
            </tr>
          </thead>
          <tbody>
            {r.sent.map((s) => (
              <tr key={s.label} className="border-b border-line">
                <th scope="row" className="py-2.5 pr-4 text-left font-normal text-ink">{s.label}</th>
                <td className="py-2.5 pr-4 text-right tabular-nums text-ink">{sizeText(s.thisMonth)}</td>
                <td className="py-2.5 text-right tabular-nums text-ink-2">{sizeText(s.lastMonth)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="py-2.5 pr-4 text-left font-semibold text-ink">All together</th>
              <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-ink">{sizeText(r.sentThisMonth)}</td>
              <td className="py-2.5 text-right tabular-nums text-ink-2">{sizeText(r.sentLastMonth)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <h3 className="text-title font-semibold text-ink">What it costs</h3>
          {anyPrice ? (
            <>
              <p className="mt-2 text-body text-ink">
                About <span className="font-semibold">{dollars(total)}</span> this month
                {(r.cost.storage === null || r.cost.traffic === null) && " so far"}
              </p>
              <ul role="list" className="mt-2 flex flex-col gap-1 text-small text-ink-2">
                {r.cost.storage !== null && (
                  <li>
                    Storage: {dollars(r.cost.storage)} ({sizeText(r.storedBytes)} at {price(r.prices.storage!)} a GB a month)
                  </li>
                )}
                {r.prices.traffic !== null &&
                  (r.cost.traffic !== null && r.sentByMonthEnd !== null ? (
                    <li>
                      Traffic: {dollars(r.cost.traffic)} (about {sizeText(r.sentByMonthEnd)} by the end of the month, at {price(r.prices.traffic)} a GB)
                    </li>
                  ) : (
                    <li>Traffic: shown from the second day of the month, once there’s a day to go on.</li>
                  ))}
              </ul>
            </>
          ) : (
            <p className="mt-2 text-small text-ink-2">Enter your hosting prices to see what storage and traffic cost each month.</p>
          )}
          <form action={setHostingPrices} className="mt-5 flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="price-storage" className="field-label">
                  Storage, $ a GB a month
                </label>
                <input id="price-storage" name="storage" inputMode="decimal" defaultValue={r.prices.storage ?? ""} placeholder="e.g. 0.015" className="input" aria-describedby="prices-hint" />
              </div>
              <div>
                <label htmlFor="price-traffic" className="field-label">
                  Traffic, $ a GB
                </label>
                <input id="price-traffic" name="traffic" inputMode="decimal" defaultValue={r.prices.traffic ?? ""} placeholder="e.g. 0.05" className="input" aria-describedby="prices-hint" />
              </div>
            </div>
            <p id="prices-hint" className="field-hint !mt-0">
              From your hosting plan. Leave a box empty if it’s included in what you already pay.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <button className="btn btn-secondary btn-sm">Save prices</button>
              {saved && (
                <p className="text-small font-semibold text-sage" role="status">
                  Saved
                </p>
              )}
            </div>
          </form>
        </div>

        <div>
          <h3 className="text-title font-semibold text-ink">Video processing</h3>
          <p className="mt-2 text-small text-ink-2">
            The video worker, a program on a computer of its own, makes each new tutorial video ready: compressed to 500 MB
            or less, in short pieces that stream smoothly. Session recordings are made ready the same way once the session is
            over, at about half the size.
          </p>
          {r.worker.active ? (
            <p className="mt-3 text-small text-ink">
              <span className="font-semibold">The video worker is running.</span> It last checked for work {when(r.worker.seenAt!)}.
            </p>
          ) : (
            <p className="notice notice-warn mt-3 text-small" role="status">
              {r.worker.seenAt
                ? `The video worker hasn’t checked for work since ${when(r.worker.seenAt)}. New videos and recordings wait safely until it’s back: start it again on its computer.`
                : "The video worker hasn’t run yet, so new tutorial videos wait to be made ready. Set it up on a computer of its own (worker/README.md in the site’s code)."}
            </p>
          )}
          <dl className="mt-4 border-t border-line text-small">
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Being made ready</dt>
              <dd className="text-right text-ink">
                {r.videos.running
                  ? `“${r.videos.running.title}”${r.videos.running.progress ? `, ${Math.round(r.videos.running.progress * 100)}%` : ""}`
                  : r.recordings.preparing
                    ? "A session recording"
                    : "Nothing right now"}
              </dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Tutorial videos waiting</dt>
              <dd className="tabular-nums text-ink">{r.videos.waiting}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Done in the last week</dt>
              <dd className="tabular-nums text-ink">{r.videos.done}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Couldn’t be used in the last week</dt>
              <dd className={`tabular-nums ${r.videos.failed ? "font-semibold text-danger" : "text-ink"}`}>{r.videos.failed}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Session recordings waiting</dt>
              <dd className="tabular-nums text-ink">{r.recordings.waiting}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Recordings made ready</dt>
              <dd className="text-right tabular-nums text-ink">
                {r.recordings.shrunk}
                {r.recordings.saved > 0 && <span className="text-ink-2">, saving {sizeText(r.recordings.saved)}</span>}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
}
