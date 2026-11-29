import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// «Ocultar indicadores secundarios» (modos Limpia e Inmersiva) quita la
// píldora de vocabulario del dock y la línea de progreso de la barra.
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("hideSecondaryIndicators", () => {
  it("el lector expone el ajuste como data-hide-indicators", () => {
    expect(read("src/client/components/Reader.tsx")).toContain(
      "data-hide-indicators={settings.hideSecondaryIndicators || undefined}",
    );
  });

  it("la hoja del lector oculta la píldora y la línea de progreso", () => {
    const css = read("src/client/styles/reader.css").replace(/\s+/g, " ");
    expect(css).toContain(".reader[data-hide-indicators] .reader-bar-progress");
    expect(css).toContain(".reader[data-hide-indicators] .smart-dock-pill");
  });
});
