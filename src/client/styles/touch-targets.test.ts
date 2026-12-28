// @vitest-environment jsdom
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

  it("el botón «ES» de la traducción por párrafo se toca en 44 × 44 px", () => {
    const css = readFileSync(resolve(process.cwd(), "src/client/styles/reader.css"), "utf8").replace(
      /\s+/g,
      " ",
    );
    const rule = /\.book-content \.paragraph-translate-btn::after \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/position: absolute/);
    expect(rule).toMatch(/block-size: 44px/);
    expect(rule).toMatch(/inline-size: 44px/);
    // Hacia abajo desde su renglón: ni el renglón de arriba ni la palabra previa.
    expect(rule).toMatch(/inset-block-start: -0\.4em/);
    expect(rule).not.toMatch(/inset-block:|inset-block-end|inset:/);
    expect(rule).toMatch(/inset-inline-start: -0\.15em/);
    expect(css).toMatch(/\.book-content \.paragraph-translate-btn \{[^}]*position: relative/);
    expect(css).toMatch(
      /\.book-content \.paragraph-translate-btn\[data-target-lang\]::before \{[^}]*content: attr\(data-target-lang\)/,
    );
  });

  it("los botones de la cápsula de glosas locales (escalar y cerrar) alcanzan ≥ 44 px", () => {
    const css = readFileSync(resolve(process.cwd(), "src/client/styles/reader.css"), "utf8").replace(
      /\s+/g,
      " ",
    );
    const escalate =
      /\.book-content \.paragraph-translation__escalate-btn \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(escalate).toMatch(/min-block-size: 44px/);
    expect(escalate).toMatch(/min-inline-size: 44px/);

    const close =
      /\.book-content \.paragraph-translation__close \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(close).toMatch(/min-block-size: 44px/);
    expect(close).toMatch(/min-inline-size: 44px/);
  });
});
