// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// iOS amplía la página al enfocar un campo de menos de 16 px.
describe("campos en táctil", () => {
  it("base.css fuerza 16 px mínimo en campos de texto y selectores", () => {
    const css = readFileSync(resolve(process.cwd(), "src/client/styles/base.css"), "utf8").replace(
      /\s+/g,
      " ",
    );
    const block = css.match(/@media \(pointer: coarse\) \{([^}]*)\}/)?.[1] ?? "";
    expect(block).toContain("select");
    expect(block).toContain("textarea");
    expect(block).toContain("font-size: max(16px, 1rem) !important");
  });
});
