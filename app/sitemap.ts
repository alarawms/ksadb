import type { MetadataRoute } from "next";

// Static-export build: this route is prerendered into sitemap.xml at build
// time. Keep in sync with the NAV list in components/AppShell.tsx.
const SITE = "https://ksadb.malarawi.sa";

const ROUTES: { path: string; priority: number; frequency: "daily" | "weekly" | "monthly" }[] = [
  { path: "/dashboard", priority: 1.0, frequency: "daily" },
  { path: "/explore", priority: 0.9, frequency: "daily" },
  { path: "/insights", priority: 0.8, frequency: "daily" },
  { path: "/search", priority: 0.8, frequency: "weekly" },
  { path: "/samples", priority: 0.7, frequency: "daily" },
  { path: "/pathogens", priority: 0.7, frequency: "daily" },
  { path: "/genomes", priority: 0.6, frequency: "weekly" },
  { path: "/human", priority: 0.6, frequency: "weekly" },
  { path: "/compare", priority: 0.5, frequency: "weekly" },
  { path: "/institution", priority: 0.5, frequency: "weekly" },
  { path: "/collection", priority: 0.4, frequency: "monthly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return ROUTES.map((r) => ({
    url: `${SITE}${r.path}`,
    lastModified,
    changeFrequency: r.frequency,
    priority: r.priority,
  }));
}