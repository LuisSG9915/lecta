// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// El aviso fijo del capítulo (.reader-prep, z 15) quedaba bajo el dock (z 40)
// con las barras visibles. Sube por posición (fijo), sin tocar el hueco de
// .reader-body: en páginas, mostrar u ocultar el dock no repagina.
const css = readFileSync(resolve(process.cwd(), "src/client/styles/reader.css"), "utf8").replace(/\s+/g, " ");

describe("aviso del capítulo con el dock visible", () => {
  it("sube por encima del dock solo cuando las barras están visibles", () => {
    expect(css).toMatch(
      /\.reader\[data-dock-ghost="false"\] \.reader-prep \{ inset-block-end: calc\(var\(--dock-block\) \+ env\(safe-area-inset-bottom\)\); \}/,
    );
  });

  it("el hueco del visor no depende del estado del dock", () => {
    expect(css).not.toMatch(/data-dock-ghost[^{]*\.reader-body/);
  });
});
