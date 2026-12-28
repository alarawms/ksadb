import type { Metadata } from "next";

import { CurateConsole } from "./CurateConsole";

// Internal curation tool: not linked from the site nav and kept out of
// search indexes. The workbench sits behind an admin sign-in (Pages env
// CURATE_USER / CURATE_PASS); while those are unset every write route is
// dark and the console falls back to local-only staging. Either way the
// center-name map itself is never edited from the UI — decisions travel
// as provenance-carrying patches (overlay rule), so nothing here can
// silently mutate the catalog.
export const metadata: Metadata = {
  title: "Curation console",
  robots: { index: false, follow: false },
};

export default function CuratePage() {
  return <CurateConsole />;
}