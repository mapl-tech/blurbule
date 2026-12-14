# Blurbule

Learners upload bare-face photos and get matched with makeup artists who share their skin tone, undertone and facial features. They then unlock an artist's video tutorial with its full product list, or book a recorded one-to-one live session.

## Run it

Requires **Node 22.18+** (it runs the TypeScript scripts in `scripts/` directly), a PostgreSQL database and an S3-compatible bucket (MinIO works on a computer). Copy `.env.example` to `.env` and fill in `DATABASE_URL` and the `STORAGE_` settings at least.

```bash
npm install                                   # also fetches the face-scan and speech-to-text files into /public (needs internet once)
npm run seed                                  # sample data into data/makemeup.db and storage/: 8 artists, 1 learner, 1 admin
npm run copy-sqlite -- data/makemeup.db       # builds the tables in the database and copies the sample data in
npm run copy-storage -- --from storage --go   # puts the sample photos in the bucket
npm run dev                                   # http://localhost:3000
npm run video-worker                          # in a second terminal: makes uploaded videos ready to watch
```

Demo accounts (password `makeup123`):

| Role | Email |
| --- | --- |
| Learner | `ada@makemeup.test` |
| Artist | `nia@makemeup.test` (also amara, meilin, priya, sofia, hana, zainab, grace) |
| Admin | `admin@makemeup.test` |

Test checkout: card `4242 4242 4242 4242` succeeds, `4000 0000 0000 0002` is declined.

To start over: delete `data/makemeup.db` and `storage/`, run `npm run seed`, then `npm run copy-sqlite -- data/makemeup.db --replace=<your schema>`, which empties the schema first.

The demo's faces are generated photos of people who don't exist. Its looks have no video file. Most of its product links are checked; Sephora's, and some of Fenty's, block automatic checks and wait for a hand-check on the admin page.

## Business rules (where they live)

| Rule | Code |
| --- | --- |
| 20% platform fee: +10% on the learner, −10% from the artist | `src/lib/money.ts` |
| Skin tone = nine steps, Fair to Deep (one shade, or two neighbouring ones) + undertone; features auto-detected, then confirmed by the person | `src/lib/face.ts`, `src/lib/faceScan.ts` |
| Match score: skin tone 45%, undertone 10%, confirmed features 35%, measured proportions 10%; shortlist ≥ 55; ordered by score; ties go to the learner's skin type (normal/dry/oily/combination, AAD), then to more Verified videos | `src/lib/face.ts` (`matchScore`), `src/lib/queries.ts` (`shortlist`), `src/lib/skin-types.ts` |
| Verified, tutorial checklists, reports and the team's decisions on them | `src/lib/checklist-items.ts`, `src/app/actions/checklists.ts`, `src/app/actions/admin.ts` |
| Fees are private: public pages and learner receipts show one all-in price; only the Artist portal shows an artist their rate | `src/lib/money.ts`, `src/components/StudioForms.tsx` (`PriceField`) |
| Product links: artists' referral and discount codes are stripped, shorteners refused; "verified" = page exists and matches brand + name | `src/lib/affiliate.ts` |
| Live sessions: booking, confirming, moving, cancelling, no-shows, what each side pays or gets back, and the deadlines for each (shown with live countdowns) | `src/lib/booking-rules.ts`, `src/lib/bookings.ts` |
| Tutorial access is permanent once paid | `purchases` table, `src/lib/files.ts` (`canAccessFile`) |
| Matches deck: swipe or press right (or →) to save an artist, left (or ←) to pass; a passed artist is never gone, only moved to the Passed list on the Saved page, where they can be saved or put back in the deck | `artist_picks` table, `src/app/actions/picks.ts`, `src/components/SwipeDeck.tsx` |

## How it's built

- **Next.js 16** App Router with Cache Components, React 19, Tailwind 4, hosted on **Netlify** (`netlify.toml`).
- **PostgreSQL on Supabase** (`src/lib/db.ts`; tables, keys and indexes in `db/`). Statements are written as they were for SQLite where the two agree; `src/lib/sql-dialect.ts` translates the rest.
- **Files** live in a private bucket, Cloudflare R2 (`src/lib/storage.ts`), and none is ever public. Photos go through `/api/media/[id]`, which checks access. Videos play in small pieces (HLS), each checked and then sent from the bucket by a link that lasts minutes. Browsers upload videos straight to the bucket, in parts that survive a dropped connection (`src/lib/uploads.ts`).
- **The video worker** (`worker/`) runs on a computer of its own with ffmpeg: it makes each upload ready to watch, and joins and shrinks session recordings. See `worker/README.md`.
- **Scheduled jobs** (bookings, payments, the clean-up, the blog's round-up and the newsletter) are in `src/lib/scheduled.ts`. Netlify's timer (`netlify/functions/scheduled-jobs.mts`) runs them every 5 minutes through `/api/cron`.
- **Face scan**: MediaPipe Face Landmarker runs in the browser. Photos are re-encoded on the device, which strips GPS and other metadata, before upload.
- **Payments**: `src/lib/payments.ts`. Learners pay on Blurbule's own checkout page (`/checkout/[id]`) with Stripe's embedded form for cards, Apple Pay, Google Pay and Link (`src/components/CheckoutMethods.tsx`). Test mode by default, with a built-in test card form; set the Stripe keys to use Stripe. Stripe's webhook: `/api/stripe/webhook`. Artists are paid through Wise (`src/lib/wise.ts`).
- **Installable app**: `src/app/manifest.ts` and `public/sw.js`. From a phone's home screen (or a desktop browser's Install button) the site opens in its own window at `/open`, which sends each person to their own start page: matches, studio or admin. Offline, the service worker shows `public/offline.html`; it caches nothing else, so no one sees stale or private pages. Change `CACHE` in `sw.js` when the offline page changes.
- **Look and feel**: the colours, type and effects are all in `src/app/globals.css`, with the measured contrast of each pairing beside it. Colour is flat, with no glows or shimmer. Motion is either the person's doing (dragging, scrolling, saving) or under five seconds, and all of it stops for people who ask their device for reduced motion. The home page's sections are colour scenes (`scene-*`), with a collage of the artists' own looks (`src/components/Scrapbook.tsx`, filled from the database) and a glossy makeup object per scene (`src/components/MakeupObject.tsx`, generated images in `src/assets/objects/`).
- **Live sessions**: browser-to-browser WebRTC, signalled through `/api/rooms/[id]/signal`. The artist's browser records both cameras side by side and sends the recording to the site in pieces every 4 seconds, kept in the bucket; the video worker joins them once the session is over.

## Before a real launch

- **Delete the sample accounts on launch day.** They aren't real people, so they don't stay on the live site. With the live site's settings in `.env`, run `npm run remove-samples` to see what goes and `npm run remove-samples -- --apply` to delete every `@makemeup.test` account with its looks, photos, videos, bookings and payments, in the database and the bucket. Your own accounts and real sign-ups stay. Don't run `npm run seed` against the live database: the demo accounts all share the password above, the admin's included. (At a public `SITE_URL` they can't log in anyway, and nobody can sign up with an `@makemeup.test` address; `DEMO_LOGIN=on` opens them for a private preview.)
- **Make yourself admin**: sign up on the live site with your own email address, confirm it, then run `npm run make-admin -- you@yourdomain.com` with the live site's `DATABASE_URL` in `.env`.
- **Sign in with Google** (optional, beside email and password): make an OAuth client in Google Cloud console (type "Web application", consent screen named Blurbule, scopes `openid email profile`) with `SITE_URL` + `/api/auth/google/callback` as an authorised redirect URI, then set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The "Continue with Google" button appears on the login, sign-up and account pages once both are set (`src/lib/google.ts`).
- **Settings**: every one is described in `.env.example`, and on Netlify they're set in the dashboard. Without an email service, members can't confirm their address, so nobody can pay, and password resets and receipts aren't sent. A live site needs `SEALED_DATA_KEY` (keep a copy somewhere safe) and, for push notifications, the VAPID keys.
- **Legal**: the Privacy Policy and Terms of Service (`src/content/`) are drafts written to match what the site does. Fill in their `[PLACEHOLDERS]` (company details, governing law and so on) and have a lawyer review them, the face-data consent and retention above all: face measurements are biometric data in some places (e.g. Illinois BIPA, GDPR).
- **Stripe**: set `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `STRIPE_WEBHOOK_SECRET`, with a webhook at `SITE_URL` + `/api/stripe/webhook` for `checkout.session.completed`, `charge.dispute.created`, `charge.dispute.updated` and `charge.dispute.closed`. In the Stripe Dashboard: turn on cards, Apple Pay, Google Pay and Link under payment methods (the checkout only ever offers those four, whatever else is on), register the site's domain under Settings → Payment method domains so Apple Pay shows, and set the support email to orders@.
- **Wise** pays artists: set `WISE_API_TOKEN` (a personal API token), `WISE_PROFILE_ID` (the business profile) and `WISE_ENV=live`, and keep Wise's "Payment Approvals" off, or transfers made by the site wait for someone to approve them.
- **Product links**: Sephora and Fenty block automated page checks (HTTP 403/429), so their links aren't shown to learners until someone at Blurbule opens them and confirms them on the admin page (one answer covers every look that uses the page). Checking at scale needs the retailers' or affiliate networks' product APIs.
- **Video calls**: add a TURN server, or switch to a hosted provider such as Daily or LiveKit, for reliability across networks. Recording happens in the artist's browser, so a background tab can lower the recording's frame rate.
- **Hosting**: the site on Netlify, the database on Supabase, files in R2 (set its CORS rule with `npm run storage-setup`, which prints it and checks it), and the video worker on a computer of its own (`worker/README.md`). On Netlify's Free plan every site pauses when the month's credits run out, and Supabase's Free plan keeps no backups: a live site wants a paid plan on both.
