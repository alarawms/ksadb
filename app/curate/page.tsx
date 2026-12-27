import type { Metadata } from "next";

import { CurateConsole } from "./CurateConsole";

// Internal curation tool: not linked from the site nav and kept out of
// search indexes. Anyone with the URL can open the workbench, but decisions
// stay staged in their own browser until exported — there is no public
// write path, so nothing here can mutate the catalog.
export const metadata: Metadata = {
  title: "Curation console",
  robots: { index: false, follow: false },
};

export default function CuratePage() {
  return <CurateConsole />;
}