import { setHostingPrices } from "@/app/actions/admin";
import { formatUsd } from "@/lib/money";
import { diskFilling, diskLow, sizeText, storageReport } from "@/lib/storage-report";

const dollars = (n: number) => (n > 0 && n < 0.01 ? "under $0.01" : formatUsd(Math.round(n * 100)));
const price = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;

/** What the server keeps and sends, what it costs, and how video processing is going (lib/storage-report.ts). */
export async function Storage({ saved }: { saved: boolean }) {
  const r = await storageReport();
  const used = r.disk.total - r.disk.free;
  const low = diskLow(r.disk);
  const filling = diskFilling(r.disk);
  const anyPrice = r.prices.storage !== null || r.prices.traffic !== null;
  const total = (r.cost.storage ?? 0) + (r.cost.traffic ?? 0);
  return (
    <section className="mt-14" aria-labelledby="storage-h">
      <h2 id="storage-h" className="display display-4 scroll-mt-24 text-ink">
        Storage and traffic
      </h2>
      <p className="mt-2 max-w-[44rem] text-small text-ink-2">
        What the server keeps of people’s photos and videos, and what it sends when they’re viewed. Videos are compressed
        to 500 MB or less as they come in, and photos to 2,400 pixels across.
      </p>

      {filling && (
        <p className={`notice ${low ? "notice-error" : "notice-warn"} mt-5 max-w-[44rem]`} role={low ? "alert" : "status"}>
          {low ? "The disk is nearly full" : "The disk is filling up"}: {sizeText(r.disk.free)} free. New videos are turned away when there isn’t room for them. Add
          space, or move videos to other storage.
        </p>
      )}

      <div className="mt-6 max-w-[44rem]">
        <p className="text-small text-ink">
          <span className="font-semibold">Server disk:</span> {sizeText(used)} used of {sizeText(r.disk.total)}, {sizeText(r.disk.free)} free
        </p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-blush-100" aria-hidden>
          <div className={`h-full ${low ? "bg-danger" : filling ? "bg-amber" : "bg-rose-700"}`} style={{ width: `${Math.min(100, (used / r.disk.total) * 100)}%` }} />
        </div>
      </div>

      <div className="mt-8 grid gap-10 lg:grid-cols-2 lg:gap-16">
        <table className="w-full self-start text-small">
          <caption className="mb-2 text-left text-body font-semibold text-ink">Kept on the server</caption>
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
                <input id="price-storage" name="storage" inputMode="decimal" defaultValue={r.prices.storage ?? ""} placeholder="e.g. 0.02" className="input" aria-describedby="prices-hint" />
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
          {r.videos.ffmpeg ? (
            <p className="mt-2 text-small text-ink-2">
              Tutorial videos are compressed on this server, one at a time. Once our team has checked a session recording, it’s
              made about half the size too.
            </p>
          ) : (
            <p className="notice notice-warn mt-3 text-small">
              ffmpeg isn’t installed, so videos up to 500 MB are kept as they were uploaded, bigger ones are turned away, and
              session recordings stay full size. Run npm install, or set FFMPEG_PATH to where ffmpeg is.
            </p>
          )}
          <dl className="mt-4 border-t border-line text-small">
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Being compressed</dt>
              <dd className="text-right text-ink">
                {r.videos.running
                  ? `“${r.videos.running.title}”${r.videos.running.progress ? `, ${Math.round(r.videos.running.progress * 100)}%` : ""}`
                  : r.recordings.running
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
              <dt className="text-ink-2">Checked recordings waiting</dt>
              <dd className="tabular-nums text-ink">{r.recordings.waiting}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line py-2.5">
              <dt className="text-ink-2">Recordings made smaller</dt>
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
