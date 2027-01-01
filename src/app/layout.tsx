import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Inter, Poppins } from "next/font/google";
import { Suspense, type ReactNode } from "react";
import { cacheLife } from "next/cache";
import { NewsletterForm } from "@/components/NewsletterForm";
import { SocialLinks } from "@/components/SocialLinks";
import { SiteHeader, HeaderFallback } from "@/components/SiteHeader";
import { SITE_GROUPS } from "@/lib/site-nav";
import { BrandLogo } from "@/components/Logo";
import { InPageFocus } from "@/components/InPageFocus";
import { BrokenPhotos } from "@/components/BrokenPhotos";
import { Flash } from "@/components/Flash";
import { HeardAsk } from "@/components/HeardAsk";
import { CookieSettingsButton } from "@/components/Analytics";
import { AnalyticsGate } from "@/components/AnalyticsGate";
import { SITE_URL } from "@/lib/site-url";
import { one } from "@/lib/db";
import "./globals.css";

// Poppins Bold for headlines: round, friendly and confident. Inter for everything people read and tap. (The logo is
// artwork, so it needs neither.)
const heading = Poppins({ variable: "--font-heading", subsets: ["latin"], weight: ["700"] });
const text = Inter({ variable: "--font-text", subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Blurbule: find your makeup crush and steal their tricks", template: "%s | Blurbule" },
  description:
    "Get matched with makeup pros who share your skin tone, undertone and features, then steal their tricks in video tutorials and live sessions.",
  applicationName: "Blurbule",
  // Shared links show the share image (app/opengraph-image.jpg) with the page's own title.
  openGraph: { type: "website", siteName: "Blurbule", locale: "en_US" },
  twitter: { card: "summary_large_image" },
  // Added to an iPhone's home screen, it opens like an app (and can then show push notifications).
  appleWebApp: { capable: true, title: "Blurbule", statusBarStyle: "default" },
};

// Light only: the palette is built on a cream ground, so native controls stay light even when the device is in dark mode.
// viewportFit "cover": the page runs edge to edge on notched phones, and env(safe-area-inset-*) keeps content and the
// bars pinned to the bottom of the screen clear of the notch and the home indicator.
export const viewport: Viewport = { themeColor: "#fff8f1", colorScheme: "light", viewportFit: "cover" };

const APP_SCRIPT = `addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__installPrompt=e;dispatchEvent(new Event("mmu:installable"))});if("serviceWorker" in navigator)addEventListener("load",function(){navigator.serviceWorker.register("/sw.js").catch(function(){})});`;

// A page opened at a section (/privacy#biometric-data, /account#delete) jumps there rather than sliding: a slide already
// under way keeps heading for where the section was (on phones it ended up under the header). The browser's own jump
// misses a section that streams in after it has looked, so the section is lined up as soon as the page has been read in
// full, and kept there while what's above it settles (fonts, pictures, a box that appears once the page runs, which
// Safari doesn't hold the section against), until the person scrolls, taps, clicks or types, or 3 seconds after everything
// has loaded. Section links used later still slide.
/**
 * "Skip to content" in a portal: past its side menu and its top bar too, to the page itself (#portal-page, PortalFrame),
 * so a keyboard doesn't go through every row of the menu that now leads the page (WCAG 2.4.1). Only the portal on
 * screen counts: a page left behind is still in the document, hidden (next.config cacheComponents). Without it, or
 * before this runs, the link goes to #main as before.
 */
const SKIP_SCRIPT = `document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href="#main"]');if(!a)return;var t=Array.prototype.find.call(document.querySelectorAll("#portal-page"),function(el){return el.getClientRects().length>0&&el.closest(".portal").querySelector(":scope>.portal-side:not(:empty)")});if(!t)return;e.preventDefault();t.focus({preventScroll:true});t.scrollIntoView({block:"start"});});`;

const HASH_SCRIPT = `if(location.hash.length>1){var d=document.documentElement,moved=false,watch=null,stop=function(){moved=true},line=function(){if(moved)return;var el=null;try{el=document.getElementById(decodeURIComponent(location.hash.slice(1)))}catch(e){}if(!el)return;var gap=el.getBoundingClientRect().top-(parseFloat(getComputedStyle(d).scrollPaddingTop)||0);if(Math.abs(gap)>2)el.scrollIntoView({block:"start"})},end=function(){if(watch)watch.disconnect();watch=null;d.style.scrollBehavior=""};d.style.scrollBehavior="auto";["wheel","touchstart","pointerdown","keydown"].forEach(function(t){addEventListener(t,stop,{once:true,passive:true})});document.addEventListener("DOMContentLoaded",function(){line();if(window.ResizeObserver){watch=new ResizeObserver(function(){requestAnimationFrame(line)});watch.observe(document.body)}setTimeout(end,15000)});addEventListener("load",function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){requestAnimationFrame(line)});setTimeout(end,3000)})}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning className={`${heading.variable} ${text.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {/* Runs before the page is interactive, so neither is missed: Chrome's offer to install the app, kept for the
            "Install the app" button (InstallApp), and the service worker that shows the offline page (public/sw.js). */}
        <script dangerouslySetInnerHTML={{ __html: APP_SCRIPT + HASH_SCRIPT + SKIP_SCRIPT }} />
        <a href="#main" className="sr-only-focusable btn btn-primary fixed left-[max(1rem,env(safe-area-inset-left))] top-3 z-50">
          Skip to content
        </a>
        <Suspense fallback={<HeaderFallback />}>
          <SiteHeader />
        </Suspense>
        {/* Google Analytics' cookie card, and visit counts after a yes (components/Analytics.tsx). In Suspense: it reads the
            page's address (usePathname) and whether someone is signed in, which a prerendered page only knows at request
            time. */}
        <Suspense fallback={null}>
          <AnalyticsGate />
        </Suspense>
        <main id="main" className="flex-1 pb-24">
          <Suspense fallback={null}>
            <Flash />
          </Suspense>
          {/* Asked once after a Google or Apple sign-up, which skips the form that asks it (components/HeardAsk.tsx). */}
          <Suspense fallback={null}>
            <HeardAsk />
          </Suspense>
          {children}
        </main>
        <SiteFooter />
        <InPageFocus />
        <BrokenPhotos />
      </body>
    </html>
  );
}

function SiteFooter() {
  return (
    <footer data-site-footer className="border-t border-line bg-paper-2">
      {/* The logo and newsletter have the full width above the three link columns until 1024px, so the email box is
          never squeezed; side by side from there. */}
      <div className="container-page grid gap-10 py-12 sm:grid-cols-3 md:py-16 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="flex max-w-[420px] flex-col gap-4 sm:col-span-3 lg:col-span-1">
          <Link href="/" aria-label="Blurbule home" className="inline-flex min-h-11 w-fit items-center text-ink">
            <BrandLogo className="h-24 w-auto" />
          </Link>
          <p className="text-small text-ink-2">
            Find your makeup crush. Steal their tricks.
          </p>
          <SocialLinks />
          <div className="mt-4" id="newsletter" data-footer-newsletter>
            <h2 className="mb-1 text-small font-semibold text-ink">The Blurbule newsletter</h2>
            <p className="mb-3 text-small text-ink-2">New guides from the blog: shades, undertones, eye shapes and more.</p>
            <NewsletterForm tone="compact" />
          </div>
        </div>
        {SITE_GROUPS.map((g) => (
          <nav key={g.id} aria-labelledby={`footer-${g.id}`}>
            <h2 id={`footer-${g.id}`} className="mb-3 text-small font-semibold text-ink">
              {g.title}
            </h2>
            <ul role="list" className="flex flex-col gap-2">
              {g.links.map((l) => (
                <FooterLink key={l.href} href={l.href}>
                  {l.label}
                </FooterLink>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="container-page flex flex-col gap-x-10 gap-y-2 py-4 md:flex-row md:items-center md:justify-between">
          <DemoNotice />
          <ul role="list" className="flex flex-wrap gap-x-5 gap-y-2 md:ml-auto md:shrink-0">
            <FooterLink href="/privacy" small>
              Privacy Policy
            </FooterLink>
            <FooterLink href="/terms" small>
              Terms of Service
            </FooterLink>
            <CookieSettingsButton />
          </ul>
        </div>
      </div>
    </footer>
  );
}

/** While the sample artists and looks are on the site (accounts at makemeup.test), the footer says so. */
async function DemoNotice() {
  "use cache";
  cacheLife("hours");
  if (!await one("SELECT 1 FROM users WHERE email LIKE '%@makemeup.test' LIMIT 1")) return null;
  return <p className="max-w-[40rem] py-2 text-label text-pretty text-ink-3">This is a demo. The artists, looks and faces shown are sample data.</p>;
}

function FooterLink({ href, children, small }: { href: string; children: ReactNode; small?: boolean }) {
  return (
    <li>
      <Link href={href} className={`inline-flex min-h-11 min-w-11 items-center hover:text-rose-700 ${small ? "text-label text-ink-2" : "text-small text-ink-2"}`}>
        {children}
      </Link>
    </li>
  );
}
