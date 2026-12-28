// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { passageBarPosition } from "./ReaderPassageBar";

describe("passageBarPosition", () => {
  const viewport = { width: 400, height: 800 };

  it("va debajo del renglón si hay sitio sobre el dock", () => {
    expect(passageBarPosition({ top: 100, bottom: 120, left: 150, width: 100 }, viewport)).toEqual({
      x: 200,
      y: 120,
      placement: "bottom",
    });
  });

  it("sube encima cuando el renglón está cerca del dock", () => {
    expect(passageBarPosition({ top: 700, bottom: 720, left: 150, width: 100 }, viewport)).toMatchObject({
      y: 700,
      placement: "top",
    });
  });

  it("no se sale por los bordes", () => {
    const { x } = passageBarPosition({ top: 100, bottom: 120, left: 0, width: 10 }, viewport);
    expect(x).toBeGreaterThanOrEqual(180);
  });
});
