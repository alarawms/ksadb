import { describe, it, expect } from "vitest";
import { decodePaperTitle } from "./papers";

describe("decodePaperTitle", () => {
  it("decodes markup entities and strips the tags they hid", () => {
    expect(
      decodePaperTitle("&lt;i&gt;Streptococcus equi&lt;/i&gt; between horses"),
    ).toBe("Streptococcus equi between horses");
  });
  it("decodes &amp; to a literal ampersand", () => {
    expect(decodePaperTitle("Genomics &amp; Health")).toBe("Genomics & Health");
  });
  it("leaves a plain title unchanged", () => {
    expect(decodePaperTitle("Whole genome sequencing of MRSA")).toBe(
      "Whole genome sequencing of MRSA",
    );
  });
  it("returns empty string for null / undefined / empty", () => {
    expect(decodePaperTitle(null)).toBe("");
    expect(decodePaperTitle(undefined)).toBe("");
    expect(decodePaperTitle("")).toBe("");
  });
  it("collapses whitespace and trims", () => {
    expect(decodePaperTitle("  lots   of \t space  ")).toBe("lots of space");
  });
});