import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// El cierre de la píldora de enfoque se dibuja de 20 px: su zona táctil
// llega a 44 px (20 + 2 × 12) con un ::after invisible.
describe("áreas táctiles del lector", () => {
  it("el cierre de la píldora de enfoque se toca en 44 px", () => {
    const css = readFileSync(resolve(process.cwd(), "src/client/styles/reader.css"), "utf8").replace(
      /\s+/g,
      " ",
    );
    expect(css).toMatch(/\.reader-focus-pill-close::after \{[^}]*inset: -12px/);
    expect(css).toMatch(/\.reader-focus-pill-close \{[^}]*position: relative/);
  });
});
