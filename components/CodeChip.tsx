/**
 * Colour-accented chip for a raw code (audit item 11). Neutral when the
 * code has no palette entry — the label always carries the meaning.
 */
export function CodeChip({ label, color }: { label: string; color: string | null }) {
  if (!color) return <span className="badge">{label}</span>;
  return (
    <span
      className="badge"
      style={{ background: `${color}1c`, borderColor: `${color}55`, color }}
    >
      {label}
    </span>
  );
}