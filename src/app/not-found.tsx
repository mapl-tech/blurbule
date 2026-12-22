import Link from "next/link";
import { LogoMark } from "@/components/Logo";

export const metadata = { title: "Page not found" };

/** Any address the site doesn't have: the bee, a plain explanation and the two ways on, in the middle of the page. */
export default function NotFound() {
  return (
    <div className="container-page py-14 md:py-24">
      <div className="mx-auto flex max-w-[36rem] flex-col items-center text-center">
        <LogoMark className="h-20 w-auto md:h-24" />
        <p className="s-label s-label-peach mt-6 mb-4">Page not found</p>
        <h1 className="display display-2 text-balance text-ink">
          This page <span className="grad-words">wandered off</span>
        </h1>
        <p className="lede mt-4 max-w-[30rem]">The link may be old, or the page may have moved. Here’s the way back.</p>
        <div className="mt-8 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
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
