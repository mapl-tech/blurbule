# Blurbule

Learners upload bare-face photos and get matched with makeup artists who share their skin tone, undertone and facial features. They then unlock an artist's video tutorial with its full product list, or book a recorded one-to-one live session.

## Run it

Requires **Node 22.18+** (it uses Node's built-in SQLite, and runs the TypeScript scripts in `scripts/` directly).

```bash
npm install        # also copies the face-scan model into /public (needs internet once)
npm run seed       # demo data: 8 artists, 1 learner, 1 admin
npm run dev        # http://localhost:3000
```

Demo accounts (password `makeup123`):

| Role | Email |
| --- | --- |
| Learner | `ada@makemeup.test` |
| Artist | `nia@makemeup.test` (also amara, meilin, priya, sofia, hana, zainab, grace) |
| Admin | `admin@makemeup.test` |

Test checkout: card `4242 4242 4242 4242` succeeds, `4000 0000 0000 0002` is declined.

To start over: **stop the dev server first**, then `npm run reset-db`, then `npm run dev`. The running server keeps the old database file open.

To try something against a copy of the data instead of the real thing, point `MMU_DATA_DIR` at another folder holding a `makemeup.db` (and, if you like, `vapid.json`): `MMU_DATA_DIR=/path/to/copy npm run dev`. Uploads still come from `storage/`.

The demo's faces are generated photos of people who don't exist. Its looks have no video file. Most of its product links are checked; Sephora's, and some of Fenty's, block automatic checks and wait for a hand-check on the admin page.

## Business rules (where they live)

| Rule | Code |
| --- | --- |
| 20% platform fee: +10% on the learner, −10% from the artist | `src/lib/money.ts` |
| Skin tone = nine steps, Fair to Deep (one shade, or two neighbouring ones) + undertone; features auto-detected, then confirmed by the person | `src/lib/face.ts`, `src/lib/faceScan.ts` |
| Match score: skin tone 45%, undertone 10%, confirmed features 35%, measured proportions 10%; shortlist ≥ 55; ordered by score; ties go to the learner's skin type (normal/dry/oily/combination, AAD), then to more Verified videos | `src/lib/face.ts` (`matchScore`), `src/lib/queries.ts` (`shortlist`), `src/lib/skin-types.ts` |
| Verified is per video: our team checks each published video shows the complete look with every product listed (admin queue: Verify, or send back with a note); verified videos list first; a new video or product change sends it back for another check; looks can be full or partial (eyes, lips, brows, base, cheeks) | `src/app/actions/admin.ts` (`reviewLook`), `src/lib/studio.ts` (`reviewAgain`), `src/lib/look-kinds.ts` |
| Fees are private: public pages and learner receipts show one all-in price; only the Artist portal shows an artist their rate | `src/lib/money.ts`, `src/components/StudioForms.tsx` (`PriceField`) |
| Product links: platform affiliate code only; artist codes stripped, shorteners refused; "verified" = page exists and matches brand + name | `src/lib/affiliate.ts` |
| Live sessions: one length + flat price per artist; paid in full at booking and held until the session ends; more than 24h ahead a learner can cancel for 50% back or move it once; inside 24h no cancelling; an artist's cancel or no-show is always fully refunded; recorded with consent | `src/lib/bookings.ts`, `src/lib/booking-rules.ts` |
| Tutorial access is permanent once paid | `purchases` table, `src/lib/files.ts` (`canAccessFile`) |
| Matches deck: swipe or press right (or →) to save an artist, left (or ←) to pass; a passed artist is never gone, only moved to the Passed list on the Saved page, where they can be saved or put back in the deck | `artist_picks` table, `src/app/actions/picks.ts`, `src/components/SwipeDeck.tsx` |

## How it's built

- **Next.js 16** App Router with Cache Components, React 19, Tailwind 4.
- **SQLite** via `node:sqlite` in `data/`; uploads in `storage/`. Neither is ever served directly: every file goes through `/api/media/[id]`, which checks access.
- **Face scan**: MediaPipe Face Landmarker runs in the browser. Photos are re-encoded on the device, which strips GPS and other metadata, before upload.
- **Payments**: `src/lib/payments.ts`. Learners pay on Blurbule's own checkout page (`/checkout/[id]`): PayPal's button (`src/lib/paypal.ts`), then Stripe's embedded form for cards, Apple Pay, Google Pay and Link (`src/components/CheckoutMethods.tsx`). Test mode by default, with a built-in test card form; set the Stripe keys to use Stripe (Connect destination charges for tutorials: the artist's share goes straight to them, Blurbule keeps its fee). Stripe's webhook: `/api/stripe/webhook`; PayPal's: `/api/paypal/webhook`.
- **Installable app**: `src/app/manifest.ts` and `public/sw.js`. From a phone's home screen (or a desktop browser's Install button) the site opens in its own window at `/open`, which sends each person to their own start page: matches, studio or admin. Offline, the service worker shows `public/offline.html`; it caches nothing else, so no one sees stale or private pages. Change `CACHE` in `sw.js` when the offline page changes.
- **Look and feel**: the colours, type and effects are all in `src/app/globals.css`, with the measured contrast of each pairing beside it. Colour is flat, with no glows or shimmer. Motion is either the person's doing (dragging, scrolling, saving) or under five seconds, and all of it stops for people who ask their device for reduced motion. The home page's sections are colour scenes (`scene-*`), with a collage of the artists' own looks (`src/components/Scrapbook.tsx`, filled from the database) and a glossy makeup object per scene (`src/components/MakeupObject.tsx`, generated images in `src/assets/objects/`).
- **Live sessions**: browser-to-browser WebRTC, signalled through `/api/rooms/[id]/signal`. The artist's browser records both cameras side by side and streams the recording to the server every 4 seconds.

## Before a real launch

- **Delete the sample accounts on launch day.** They aren't real people, so they don't stay on the live site. Back up `data/` and `storage/`, then run `npm run remove-samples` to see what goes and `npm run remove-samples -- --apply` to delete every `@makemeup.test` account with its looks, photos, videos, bookings and payments. Your own accounts and real sign-ups stay. Restart the site afterwards. Don't run `npm run seed` on the live server, and don't copy `data/` or `storage/` from a computer with demo data in it: the demo accounts all share the password above, the admin's included. (At a public `SITE_URL` they can't log in anyway, and nobody can sign up with an `@makemeup.test` address; `DEMO_LOGIN=on` opens them for a private preview.)
- **Make yourself admin**: sign up on the live site with your own email address, confirm it, then run `npm run make-admin -- you@yourdomain.com` on the server.
- **Sign in with Google** (optional, beside email and password): make an OAuth client in Google Cloud console (type "Web application", consent screen named Blurbule, scopes `openid email profile`) with `SITE_URL` + `/api/auth/google/callback` as an authorised redirect URI, then set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The "Continue with Google" button appears on the login, sign-up and account pages once both are set (`src/lib/google.ts`).
- **Settings** (all in `.env.example`): `SITE_URL`, `CONTACT_EMAIL`, an email service (`EMAIL_PROVIDER` with `RESEND_API_KEY` or `POSTMARK_SERVER_TOKEN`, and `EMAIL_FROM` on a domain the service has verified), the Stripe keys, VAPID keys for notifications, and a TURN server for calls. Without an email service, members can't confirm their address, so nobody can pay, and password resets and receipts aren't sent.
- **Legal**: the Privacy Policy and Terms of Service (`src/content/`) are drafts written to match what the site does. Fill in their `[PLACEHOLDERS]` (company details, governing law and so on) and have a lawyer review them, the face-data consent and retention above all: face measurements are biometric data in some places (e.g. Illinois BIPA, GDPR).
- **Stripe**: the Stripe code path is written but has not been run against a real Stripe account. Test it with Stripe test keys first. Set `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `STRIPE_WEBHOOK_SECRET` (a webhook at `SITE_URL` + `/api/stripe/webhook`, event: `checkout.session.completed`). For paying artists, turn on Connect (Express accounts) and add a second webhook at the same address for events on connected accounts (event: `account.updated`), with its secret in `STRIPE_CONNECT_WEBHOOK_SECRET`; without it an artist's account is checked each time they open their Payouts page. Blurbule's Stripe account is in the United States unless `STRIPE_PLATFORM_COUNTRY` says otherwise, and that decides which countries Stripe can pay artists in (the US, the UK, the EEA, Canada and Switzerland from a US account); artists anywhere else give a PayPal address, and the admin page lists what to send them. In the Stripe Dashboard: turn on cards, Apple Pay, Google Pay and Link under payment methods (the checkout only ever offers those four, whatever else is on), register the site's domain under Settings → Payment method domains so Apple Pay shows, and set the support email to orders@.
- **PayPal**: from Blurbule's own PayPal Business account (log in as orders@). At developer.paypal.com make a REST app, set `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`, and try it with `PAYPAL_ENV=sandbox` before `PAYPAL_ENV=live`. Add a webhook to the app at `SITE_URL` + `/api/paypal/webhook` (events `PAYMENT.CAPTURE.COMPLETED` and `PAYMENT.CAPTURE.DENIED`) and set `PAYPAL_WEBHOOK_ID`. PayPal's own fee (about 3.49% + 49¢ in the US) comes out of Blurbule's share, as Stripe's does. PayPal money stays in PayPal, while artists' shares of PayPal sales are sent from the Stripe balance, so move PayPal money into Stripe (or keep enough there) for those transfers; a share that can't be sent yet is tried again each day for a month, and is never lost from the artist's earnings.
- **Product links**: Sephora and Fenty block automated page checks (HTTP 403/429), so their links aren't shown to learners until someone at Blurbule opens them and confirms them on the admin page (one answer covers every look that uses the page). Checking at scale needs the retailers' or affiliate networks' product APIs.
- **Video calls**: add a TURN server, or switch to a hosted provider such as Daily or LiveKit, for reliability across networks. Recording happens in the artist's browser, so a background tab can lower the recording's frame rate.
- **Hosting**: SQLite and local files need one server with a persistent disk; back up `data/` and `storage/`. To run on more than one server, move to Postgres + object storage.
