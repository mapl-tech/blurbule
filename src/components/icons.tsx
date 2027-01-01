// Small line icons, drawn on a 20px grid. All are decorative: the text beside them carries the meaning.

type IconProps = { className?: string };

export function ChevronLeft({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Ends a button that opens another page of the site. */
export function ChevronRight({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Marks a link that opens another site in a new tab. */
export function ExternalLink({ className = "size-4" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M8 4.5H5.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V12M11.5 4.5h4v4M15.5 4.5 9 11" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A white tick in a filled circle, in the text's colour: the lines of a list of what you get. */
export function CheckBadge({ className = "size-6" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="12" cy="12" r="12" fill="currentColor" />
      <path d="M7.4 12.4l3.1 3 6.1-6.2" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CheckCircle({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="9" fill="currentColor" opacity=".12" />
      <path d="M6 10.2l2.6 2.5L14 7.4" stroke="currentColor" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Something to double-check (a product link the checker couldn't match): a warning, not a fault. */
export function AlertCircle({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="9" fill="currentColor" opacity=".16" />
      <path d="M10 5.6v5.4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
      <circle cx="10" cy="14.2" r="1.15" fill="currentColor" />
    </svg>
  );
}

export function Lock({ className = "size-4" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="4.5" y="9" width="11" height="8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M7 9V6.8a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Pass on an artist. */
export function Cross({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M5 5l10 10M15 5 5 15" {...line} strokeWidth={2.1} />
    </svg>
  );
}

/**
 * Save an artist: the deck's Save button and its swipe stamp, the bookmark on an artist's page, and the Saved tab. Filled
 * once saved. All of Save, so the heart only ever means a favourite look (the user, 2026-12-20: "use a save icon for the
 * save functionality").
 */
export function Bookmark({ className = "size-5", filled }: IconProps & { filled?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M5.5 3.5h9a1 1 0 0 1 1 1v12.2l-5.5-3.6-5.5 3.6V4.5a1 1 0 0 1 1-1z" {...line} fill={filled ? "currentColor" : "none"} />
    </svg>
  );
}

/** A favourite look (LookFavorite), and the bubbles that float up after a save (HeartBubbles, the user, 2026-12-12). */
export function Heart({ className = "size-5", filled }: IconProps & { filled?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path
        d="M10 16.4S3.2 12.3 3.2 7.7C3.2 5.6 4.8 4 6.8 4c1.4 0 2.6.8 3.2 2 .6-1.2 1.8-2 3.2-2 2 0 3.6 1.6 3.6 3.7 0 4.6-6.8 8.7-6.8 8.7z"
        {...line}
        fill={filled ? "currentColor" : "none"}
      />
    </svg>
  );
}

/**
 * The look an artist stars for their card in learners' decks (their Looks page, CardLookStar.tsx; the user, 2026-12-20:
 * "the look gets a corresponding favorite/star badge"): filled on the one learners see.
 */
export function Star({ className = "size-5", filled }: IconProps & { filled?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path
        d="M10 2.9 12.09 7.83 17.42 8.29 13.38 11.8 14.58 17.01 10 14.25 5.42 17.01 6.62 11.8 2.58 8.29 7.91 7.83Z"
        {...line}
        fill={filled ? "currentColor" : "none"}
      />
    </svg>
  );
}

/** Bring back the last card. */
export function UndoArrow({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M7.5 4.5 4 8l3.5 3.5" {...line} />
      <path d="M4.5 8h7a4.5 4.5 0 0 1 0 9H9" {...line} />
    </svg>
  );
}

/** The matches tab: a stack of cards. */
export function CardStack({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="5" y="3.5" width="10" height="13" rx="2" {...line} />
      <path d="M3 6.5v8M17 6.5v8" {...line} />
    </svg>
  );
}

/** Browse: every artist, to explore. */
export function Compass({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="7.5" {...line} />
      <path d="M12.9 7.1 11.2 11.2 7.1 12.9 8.8 8.8z" {...line} />
    </svg>
  );
}

/** Library: a tutorial to play. */
export function PlaySquare({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="2.5" y="4" width="15" height="12" rx="2.5" {...line} />
      <path d="M8.5 7.6v4.8l4-2.4z" fill="currentColor" />
    </svg>
  );
}

/** Live sessions: a video camera. */
export function Camera({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="2.5" y="5.5" width="10.5" height="9" rx="2" {...line} />
      <path d="m13 9 4.5-2.5v7L13 11" {...line} />
    </svg>
  );
}

/** A photo camera: taking or posting a photo (Camera is the video camera of live sessions). */
export function PhotoCamera({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h2l1.2-2h4.6l1.2 2h2A1.5 1.5 0 0 1 17 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z" {...line} />
      <circle cx="10" cy="10.75" r="2.75" {...line} />
    </svg>
  );
}

/** A person: an artist's profile. */
export function Person({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="7" r="3.5" {...line} />
      <path d="M3.5 17c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" {...line} />
    </svg>
  );
}

/** An artist's studio: their home. */
export function Studio({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="3" y="3" width="6" height="6" rx="1.5" {...line} />
      <rect x="11" y="3" width="6" height="6" rx="1.5" {...line} />
      <rect x="3" y="11" width="6" height="6" rx="1.5" {...line} />
      <rect x="11" y="11" width="6" height="6" rx="1.5" {...line} />
    </svg>
  );
}

/** An artist's earnings. */
export function Coins({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="7" {...line} />
      <path d="M12 7.6c-.4-.7-1.2-1.1-2.1-1.1-1.2 0-2.1.7-2.1 1.7 0 2.3 4.4 1.2 4.4 3.6 0 1-1 1.7-2.3 1.7-1 0-1.9-.5-2.2-1.3M10 5.2v1.3M10 13.5v1.3" {...line} strokeWidth={1.6} />
    </svg>
  );
}

/** Where an artist is paid: their payout account. */
export function Bank({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M3 7.6 10 3.6l7 4M3.8 7.6h12.4" {...line} />
      <path d="M5.6 9.8v4.6M8.5 9.8v4.6M11.5 9.8v4.6M14.4 9.8v4.6M3.4 16.6h13.2" {...line} />
    </svg>
  );
}

/** A saved payment card. */
export function PayCard({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="2.6" y="4.6" width="14.8" height="10.8" rx="2.2" {...line} />
      <path d="M2.6 8.3h14.8M5.6 12.3h3.2" {...line} />
    </svg>
  );
}

/** Notifications. */
export function Bell({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M5 13.5V9a5 5 0 0 1 10 0v4.5l1.5 2h-13z" {...line} />
      <path d="M8.3 17.3a1.9 1.9 0 0 0 3.4 0" {...line} />
    </svg>
  );
}

/** A portal's overview: home. */
export function Home({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M3.5 9 10 3.5 16.5 9v6.5a1 1 0 0 1-1 1h-3.2V12H7.7v4.5H4.5a1 1 0 0 1-1-1z" {...line} />
    </svg>
  );
}

/** Payments: a receipt. */
export function Receipt({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M5 2.8h10v14.4l-2-1.3-1.5 1.3-1.5-1.3-1.5 1.3L7 15.9l-2 1.3z" {...line} />
      <path d="M7.6 7h4.8M7.6 10h4.8M7.6 13h2.6" {...line} strokeWidth={1.6} />
    </svg>
  );
}

/** Dates and free times. */
export function Calendar({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="3" y="4.5" width="14" height="12.5" rx="2" {...line} />
      <path d="M3 8.5h14M7 2.8v3M13 2.8v3" {...line} />
    </svg>
  );
}

/** The account: someone in a circle, the usual sign for one (the user, 2026-12-11). */
export function UserCircle({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="7.6" {...line} />
      <circle cx="10" cy="7.9" r="2.5" {...line} />
      <path d="M4.9 15.4c1.1-1.8 2.9-2.7 5.1-2.7s4 .9 5.1 2.7" {...line} />
    </svg>
  );
}

/** More: the rest of a menu. */
export function MoreDots({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="4.5" cy="10" r="1.6" fill="currentColor" />
      <circle cx="10" cy="10" r="1.6" fill="currentColor" />
      <circle cx="15.5" cy="10" r="1.6" fill="currentColor" />
    </svg>
  );
}

/** Logging out: through the door. */
export function LogOut({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M8 3.5H5a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 5 16.5h3M12.5 6.5 16 10l-3.5 3.5M16 10H8" {...line} />
    </svg>
  );
}

// ---------- For the home page's Sorbet look ----------

export function ArrowRight({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M4 10h11.5M11 5.5 15.5 10 11 14.5" {...line} />
    </svg>
  );
}

export function Check({ className = "size-4" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="m4.5 10.5 3.5 3.5 7.5-8" {...line} strokeWidth={2.2} />
    </svg>
  );
}

export function ChevronDown({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="m5 7.5 5 5 5-5" {...line} strokeWidth={2} />
    </svg>
  );
}

/** A drop of foundation: skin tone. */
export function Drop({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M10 2.8c2.7 3.3 5 6.2 5 9a5 5 0 0 1-10 0c0-2.8 2.3-5.7 5-9Z" {...line} />
      <path d="M7.6 12.4a2.5 2.5 0 0 0 2.2 2.3" {...line} />
    </svg>
  );
}

/** Three overlapping swatches: undertones. */
export function Swatches({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="7.2" cy="7.6" r="4" {...line} />
      <circle cx="12.8" cy="7.6" r="4" {...line} />
      <circle cx="10" cy="12.4" r="4" {...line} />
    </svg>
  );
}

export function Sparkle({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M10 2.5c.5 3.6 1.9 5 5.5 5.5-3.6.5-5 1.9-5.5 5.5-.5-3.6-1.9-5-5.5-5.5 3.6-.5 5-1.9 5.5-5.5Z" {...line} />
      <path d="M15.5 13.5c.2 1.4.7 1.9 2 2-1.3.2-1.8.7-2 2-.2-1.3-.7-1.8-2-2 1.3-.1 1.8-.6 2-2Z" {...line} strokeWidth={1.5} />
    </svg>
  );
}

/** An email waiting to be opened. */
export function Envelope({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="2.5" y="4.5" width="15" height="11" rx="2" {...line} />
      <path d="m3.2 5.6 6.8 5.4 6.8-5.4" {...line} />
    </svg>
  );
}

/** Switching between the Learner portal and the Artist portal: two arrows passing. */
export function Swap({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M3.5 7h12M12 3.5 15.5 7 12 10.5M16.5 13h-12M8 9.5 4.5 13 8 16.5" {...line} />
    </svg>
  );
}

/** Adding something new: a plus (the Looks page's New look). */
export function Plus({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M10 4.5v11M4.5 10h11" {...line} />
    </svg>
  );
}

/** Adding the other side to an account: a plus in a circle. */
export function PlusCircle({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="7" {...line} />
      <path d="M10 6.8v6.4M6.8 10h6.4" {...line} />
    </svg>
  );
}

export function Shield({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M10 2.5 16 5v4.6c0 3.7-2.5 6.6-6 7.9-3.5-1.3-6-4.2-6-7.9V5l6-2.5Z" {...line} />
      <path d="m7.4 10 1.9 1.9 3.4-3.6" {...line} />
    </svg>
  );
}

export function Phone({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="5.5" y="2.5" width="9" height="15" rx="2.2" {...line} />
      <path d="M8.8 14.6h2.4" {...line} />
    </svg>
  );
}

/** A face in outline: features. */
export function Face({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <ellipse cx="10" cy="10" rx="6.2" ry="7.5" {...line} />
      <path d="M7.4 8.6h.01M12.6 8.6h.01" {...line} strokeWidth={2.4} />
      <path d="M7.8 12.6c1.3 1 3.1 1 4.4 0" {...line} />
    </svg>
  );
}

/** Taking a photo: a still camera. */
export function Snapshot({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M2.8 7.3c0-.9.7-1.6 1.6-1.6h2.1l1.3-1.9h4.4l1.3 1.9h2.1c.9 0 1.6.7 1.6 1.6v7.3c0 .9-.7 1.6-1.6 1.6H4.4c-.9 0-1.6-.7-1.6-1.6z" {...line} />
      <circle cx="10" cy="10.8" r="2.9" {...line} />
    </svg>
  );
}

/** Uploading a file: an arrow rising out of a tray. */
export function Upload({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M10 12.6V3.4M6.4 7 10 3.4 13.6 7" {...line} />
      <path d="M3.4 12.6v2.3c0 .9.7 1.6 1.6 1.6h10c.9 0 1.6-.7 1.6-1.6v-2.3" {...line} />
    </svg>
  );
}

/** Showing a password: an open eye. */
export function Eye({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M1.9 10S4.9 4.6 10 4.6s8.1 5.4 8.1 5.4-3 5.4-8.1 5.4S1.9 10 1.9 10z" {...line} />
      <circle cx="10" cy="10" r="2.5" {...line} />
    </svg>
  );
}

/** Hiding a password: the eye, struck through. */
export function EyeOff({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M8.2 4.8a7.6 7.6 0 0 1 1.8-.2c5.1 0 8.1 5.4 8.1 5.4a13.8 13.8 0 0 1-2.2 2.9M12.3 15a7.4 7.4 0 0 1-2.3.4C4.9 15.4 1.9 10 1.9 10a14 14 0 0 1 3.3-3.9" {...line} />
      <path d="M8.2 8.2a2.5 2.5 0 0 0 3.6 3.6M3.2 3.2l13.6 13.6" {...line} />
    </svg>
  );
}

/** Time left before a deadline. */
export function Clock({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <circle cx="10" cy="10" r="7" {...line} />
      <path d="M10 6v4.2l2.8 1.8" {...line} />
    </svg>
  );
}

/** Sharing a link: an arrow rising out of an open box, as phones draw it. */
export function ShareUp({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M10 12.2V3.2M6.6 6.4 10 3l3.4 3.4" {...line} />
      <path d="M7.2 9H5.6c-.9 0-1.6.7-1.6 1.6v5c0 .9.7 1.6 1.6 1.6h8.8c.9 0 1.6-.7 1.6-1.6v-5c0-.9-.7-1.6-1.6-1.6h-1.6" {...line} />
    </svg>
  );
}

/** A link to copy: two chain links. */
export function LinkChain({ className = "size-5" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={`shrink-0 ${className}`}>
      <path d="M8.6 11.4a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-1 1" {...line} />
      <path d="M11.4 8.6a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l1-1" {...line} />
    </svg>
  );
}
