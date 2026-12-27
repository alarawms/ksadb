/**
 * The literature aggregate stores publication titles with embedded HTML
 * markup entities (e.g. "&lt;i&gt;Streptococcus equi&lt;/i&gt;" from Europe
 * PMC / NCBI). For display we want the plain text: decode the common entities,
 * then strip any tags the entities were hiding. Pure and side-effect free so
 * it can be unit-tested without a DOM.
 */
export function decodePaperTitle(s: string | null | undefined): string {
  if (!s) return "";
  const out = s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return out;
}