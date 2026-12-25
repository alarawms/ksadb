import { renderMarkdown } from "@/lib/md";

/** Renders curated Markdown (wiki/blog) with the site's prose styles.
 *  The renderer HTML-escapes its input first — safe for PR contributions. */
export function MarkdownView({ source }: { source: string }) {
  return (
    <div
      className="prose-ksadb"
      dangerouslySetInnerHTML={{ __html: renderMarkdown(source) }}
    />
  );
}