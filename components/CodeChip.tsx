import type { CSSProperties } from "react";

/**
 * Colour-accented chip for a raw code (audit item 11). Neutral when the
 * code has no palette entry — the label always carries the meaning.
 *
 * Text colour adapts to the active theme through the .chip-adaptive class
 * (WCAG AA on the tinted background, audit item 15): the palette hex goes
 * in as the --chip-color custom property; globals.css mixes it toward
 * --text by --chip-adapt (30% dark / 50% light).
 */
export function CodeChip({ label, color }: { label: string; color: string | null }) {
  if (!color) return <span className="badge">{label}</span>;
  return (
    <span
      className="badge chip-adaptive"
      style={{
        background: `${color}1c`,
        borderColor: `${color}55`,
        "--chip-color": color,
      } as CSSProperties}
    >
      {label}
    </span>
  );
}