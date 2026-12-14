import Link from "next/link";

type Step = { title: string; text: string };

/**
 * /teach and /learn: starting the other side with the account someone already has (one account can learn and teach).
 * What changes, the steps ahead in order, and the one button that starts it.
 */
export function AddSide({
  title,
  lede,
  steps,
  note,
  action,
  button,
  back,
}: {
  title: string;
  lede: string;
  steps: Step[];
  note?: string;
  action: () => Promise<void>;
  button: string;
  back: string;
}) {
  return (
    <div className="container-page py-12 md:py-20">
      <div className="mx-auto w-full max-w-[600px]">
        <h1 className="display display-2 text-ink">{title}</h1>
        <p className="lede mt-4">{lede}</p>
        <ol role="list" className="mt-10 flex flex-col gap-6 border-t border-line pt-8">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <span aria-hidden className="display grid size-10 shrink-0 place-items-center rounded-full bg-blush-100 text-[18px] text-rose-800 tabular-nums">
                {i + 1}
              </span>
              <div>
                <h2 className="text-body font-semibold text-ink">{s.title}</h2>
                <p className="mt-1 text-body text-ink-2">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        {note && <p className="notice notice-info mt-8">{note}</p>}
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <form action={action}>
            <button className="btn btn-primary w-full sm:w-auto">{button}</button>
          </form>
          <Link href={back} className="btn btn-secondary">
            Not now
          </Link>
        </div>
      </div>
    </div>
  );
}
