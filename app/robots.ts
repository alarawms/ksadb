import type { MetadataRoute } from "next";

/**
 * Own robots.txt (replaces Cloudflare's managed content-signals version).
 * The /api surface is public but crawler-hostile: search counts scan D1,
 * so keeping crawlers off it protects the free-tier read quota.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/"],
      },
    ],
    sitemap: "https://ksadb.malarawi.sa/sitemap.xml",
  };
}