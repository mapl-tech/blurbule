"use client";

import Link from "next/link";
import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** When a page fails to load: try again, or go somewhere that works. The reference matches the server's log. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = typeof error === "object" && error && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  const path = usePathname();
  const report = `/contact?topic=bug&from=${encodeURIComponent(path)}${digest ? `&ref=${encodeURIComponent(digest)}` : ""}`;
  return (
    <div className="container-page py-16 md:py-28">
      <div className="max-w-[560px]" role="alert">
        <h1 className="display display-2 text-ink">This page didn&apos;t load</h1>
        <p className="lede mt-4">
          Something went wrong on our side. Try again, and if it keeps happening,{" "}
          <Link href={report as "/contact"} className="link font-semibold">
            tell us
          </Link>
          {digest ? ". We’ll include the reference below for you" : ""}.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <button type="button" onClick={() => retry()} className="btn btn-primary">
            Try again
          </button>
          <Link href="/" className="btn btn-secondary">
            Go to the home page
          </Link>
        </div>
        {digest && <p className="mt-6 text-label text-ink-2">Reference: {digest}</p>}
      </div>
    </div>
  );
}
