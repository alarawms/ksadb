import { describe, expect, it } from "vitest";
import { timingSafeStringEqual } from "./_auth";

describe("timingSafeStringEqual", () => {
  it("matches identical strings", () => {
    expect(timingSafeStringEqual("hunter2", "hunter2")).toBe(true);
    expect(timingSafeStringEqual("", "")).toBe(true);
    expect(timingSafeStringEqual("A.B.C.D.E.F.G.H.I.J.K.L.M.N.O.P.Q.R.S.T.U.V.W.X.Y.Z.1234567890.-_", "A.B.C.D.E.F.G.H.I.J.K.L.M.N.O.P.Q.R.S.T.U.V.W.X.Y.Z.1234567890.-_")).toBe(true);
  });

  it("rejects different strings of the same length", () => {
    expect(timingSafeStringEqual("hunter2", "hunter3")).toBe(false);
    expect(timingSafeStringEqual("hunter2", "Hunter2")).toBe(false);
    expect(timingSafeStringEqual("***", "abcd")).toBe(false);
  });

  it("rejects strings of different lengths", () => {
    expect(timingSafeStringEqual("abc", "abcd")).toBe(false);
    expect(timingSafeStringEqual("", "x")).toBe(false);
    expect(timingSafeStringEqual("longer-string", "short")).toBe(false);
  });
});
