// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Puntos de referencia para lector de pantalla y teclado.
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("puntos de referencia", () => {
  it("la app ofrece «Saltar al contenido» hacia el main", () => {
    const app = read("src/client/App.tsx");
    expect(app).toContain('<a className="skip-link" href="#contenido">');
    expect(app).toContain('<main id="contenido" tabIndex={-1} className="app-main">');
  });

  it("el lector es la región principal", () => {
    expect(read("src/client/components/Reader.tsx")).toMatch(
      /role="main"\s+className="reader reader-shell"/,
    );
  });

  it("la estantería tiene encabezado de nivel 1", () => {
    expect(read("src/client/components/Shelf.tsx")).toContain(
      '<h1 className="shelf-heading-title">Biblioteca</h1>',
    );
  });
});
