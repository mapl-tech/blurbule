import Link from "next/link";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="container-page py-16 md:py-28">
      <div className="max-w-[560px]">
        <h1 className="display display-2 text-ink">We can&apos;t find that page</h1>
        <p className="lede mt-4">The link may be old, or the page may have moved.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/" className="btn btn-primary">
            Go to the home page
          </Link>
          <Link href="/contact?topic=bug" className="btn btn-secondary">
            Report a broken link
          </Link>
        </div>
      </div>
    </div>
  );
}
