import type { NextConfig } from "next";

// What the server never needs, kept out of the server bundle: Netlify takes one of at most 250 MB. The site reads
// files under process.cwd() (the blog and the legal pages), and tracing such reads can sweep in whole folders: public/
// (served by the CDN, with the speech-to-text and face-scan files: about 120 MB), the brand pack, the video worker
// and the scripts. The packages are the browser's (speech-to-text and the face scan) or the video worker's.
const SERVER_NEVER_READS = [
  "./public/**/*",
  "./brand/**/*",
  "./worker/**/*",
  "./scripts/**/*",
  "./db/**/*",
  "./data/**/*",
  "./storage/**/*",
  "./netlify/**/*",
  "./node_modules/onnxruntime-node/**/*",
  "./node_modules/onnxruntime-web/**/*",
  "./node_modules/onnxruntime-common/**/*",
  "./node_modules/@huggingface/**/*",
  "./node_modules/@mediapipe/**/*",
  "./node_modules/ffmpeg-static/**/*",
  "./node_modules/typescript/**/*",
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingIncludes: {
    // Read from disk as pages are made: the blog's posts (lib/blog.ts) and the legal pages (lib/legal-doc.ts).
    "/*": ["./src/content/**/*.md"],
    // A look's link preview picture (lib/share-card.tsx): the site's letters and logo, read from disk as it's drawn.
    "/looks/[id]/share-card": ["./src/assets/share-card/*"],
  },
  outputFileTracingExcludes: {
    "/*": SERVER_NEVER_READS,
    "next-server": SERVER_NEVER_READS,
  },
  async redirects() {
    return [
      // The Looks tab became Reports (the user, 2026-12-13): old links and bookmarks land there.
      { source: "/admin/looks", destination: "/admin/reports", permanent: false },
      // The Payouts page's Payout history tab folded into the Earnings page's History table (the user, 2026-12-15).
      { source: "/studio/payouts", has: [{ type: "query", key: "tab", value: "history" }], destination: "/studio/earnings#history", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        // Standard protections on every response: browsers don't guess a file's type, other sites can't show these pages
        // in a frame (so they can't be dressed up to trick someone into a click), and links to other sites pass on only
        // the domain, never the page.
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // The speech-to-text files an artist's device fetches once to draft a transcript (about 95 MB). Sent as they
        // are rather than compressed on the fly, so each keeps its length: the download progress is measured with it.
        source: "/speech/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, no-transform" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
