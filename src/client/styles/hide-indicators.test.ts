// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { applyReadingPreset, applyStrategyPreset, READER_DEFAULTS } from "../lib/settings";

// «Ocultar indicadores secundarios» (modo Inmersiva) quita la píldora de
// vocabulario del dock, la píldora flotante y la línea de progreso de la barra,
// sin apagarlos en la lectura normal por defecto.
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("hideSecondaryIndicators", () => {
  it("el lector expone el ajuste como data-hide-indicators", () => {
    expect(read("src/client/components/Reader.tsx")).toContain(
      "data-hide-indicators={settings.hideSecondaryIndicators || undefined}",
    );
  });

  it("la hoja del lector oculta las píldoras y la línea de progreso", () => {
    const css = read("src/client/styles/reader.css").replace(/\s+/g, " ");
    expect(css).toContain(".reader[data-hide-indicators] .reader-bar-progress");
    expect(css).toContain(".reader[data-hide-indicators] .reader-progress-invisible-pill");
    expect(css).toContain(".reader[data-hide-indicators] .smart-dock-pill");
  });

  it("viene apagado por defecto y en modo Limpia, y activo solo en modo Inmersiva", () => {
    expect(READER_DEFAULTS.hideSecondaryIndicators).toBe(false);
    expect(applyReadingPreset(READER_DEFAULTS, "clean").hideSecondaryIndicators).toBe(false);
    expect(applyStrategyPreset("immersive", READER_DEFAULTS).hideSecondaryIndicators).toBe(true);
  });
});
