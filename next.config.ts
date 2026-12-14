import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // ffmpeg-static finds its program next to its own files, so it's loaded as installed rather than bundled.
  serverExternalPackages: ["ffmpeg-static"],
  async redirects() {
    // The Looks tab became Reports (the user, 2026-12-13): old links and bookmarks land there.
    return [{ source: "/admin/looks", destination: "/admin/reports", permanent: false }];
  },
  async headers() {
    return [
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
