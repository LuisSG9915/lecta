// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("notebook.css · Más filtros", () => {
  const css = readFileSync(resolve(process.cwd(), "src/client/styles/notebook.css"), "utf8").replace(
    /\s+/g,
    " ",
  );
  it("el flex-basis de 18rem solo afecta a los filtros hijos directos de la fila", () => {
    expect(css).toContain(".nb-tools-row > .nb-filters {");
    expect(css).not.toContain(".nb-tools-row .nb-filters {");
  });
});
