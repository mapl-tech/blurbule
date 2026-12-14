import type { MetadataRoute } from "next";

// What a phone or computer uses when Blurbule is added to the home screen or installed: it then opens full screen,
// like an app. iPhones need this to show push notifications. It starts at /open, which sends someone logged in
// straight to their matches (or an artist to their studio) and everyone else to the home page.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Blurbule",
    short_name: "Blurbule",
    description: "Get matched with makeup pros who share your skin tone and features, and steal their tricks.",
    start_url: "/open",
    scope: "/",
    display: "standalone",
    background_color: "#fff8f1",
    theme_color: "#fff8f1",
    categories: ["beauty", "education", "lifestyle"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
