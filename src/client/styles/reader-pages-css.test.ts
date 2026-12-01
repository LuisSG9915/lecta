import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "reader.css"), "utf8");

describe("reader.css en páginas", () => {
  it("tablas y citas fluyen entre columnas; las filas no se parten", () => {
    const avoid = css.match(/\.book-content :is\(([^)]*)\)\s*\{\s*break-inside: avoid;/g) ?? [];
    expect(avoid.join("\n")).not.toMatch(/\btable\b|blockquote/);
    expect(css).toMatch(/:is\(table, blockquote\)\s*\{\s*break-inside: auto;/);
    expect(css).toMatch(/\.book-content tr\s*\{\s*break-inside: avoid;/);
  });

  it("el documento no se desplaza con el lector en páginas", () => {
    expect(css).toMatch(/:root:has\(\.reader\[data-layout="pages"\]\)\s*\{\s*overflow: hidden;/);
  });

  it("pantalla baja: el aviso no reserva 152px y el dock se compacta", () => {
    const i = css.lastIndexOf("@media (max-height: 30rem)");
    expect(i).toBeGreaterThan(0);
    const block = css.slice(i);
    expect(block).toContain(".reader-prep:not(.reader-fatigue-action-pill)) .reader-body");
    expect(block).not.toContain("152px");
    expect(block).toMatch(/\.reader-dock\s*\{/);
  });
});
