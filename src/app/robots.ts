import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

// Search engines get the public pages. Everything behind a log-in, and the one-time links sent by email, stay out.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/account",
        "/admin",
        "/app-open",
        "/browse",
        "/checkout",
        "/library",
        "/matches",
        "/notifications",
        "/profile",
        "/reset-password",
        "/sessions",
        "/studio",
        "/verify-email",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
