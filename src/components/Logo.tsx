import Image, { type StaticImageData } from "next/image";
import logoSvg from "./brand/blurbule-logo.svg";
import markSvg from "./brand/blurbule-icon-small.svg";

// The logo: the crowned, winking bee with a blusher brush over the name "Blurbule", redrawn from the user's own
// picture in the site's colours (bee in the site's gold), on a clear background (the user's choice, 2026-12-11).
// The SVGs are generated artwork (gradients and shared ids), so they load as images: one cached file serves the
// header and the footer, and their internal ids can never clash with the page's.
const LOGO = logoSvg as StaticImageData;
const MARK = markSvg as StaticImageData;

type LogoProps = {
  className?: string;
  /** Only when nothing around it names it, such as a link with its own aria-label. */
  label?: string;
  /** Above the fold: skip lazy loading. */
  eager?: boolean;
};

/** The Blurbule logo, the bee over the name. Decorative by default. */
export function BrandLogo({ className, label, eager }: LogoProps) {
  return <Image src={LOGO} alt={label ?? ""} className={className} loading={eager ? "eager" : undefined} />;
}

/** The bee on its own, on a clear background. */
export function LogoMark({ className, label, eager }: LogoProps) {
  return <Image src={MARK} alt={label ?? ""} className={className} loading={eager ? "eager" : undefined} />;
}
