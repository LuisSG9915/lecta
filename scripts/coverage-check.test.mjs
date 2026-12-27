import { describe, expect, it } from "vitest";
import { compare, measure, parseLcov } from "./coverage-check.mjs";

const LCOV = `TN:
SF:src/shared/a.ts
FNF:4
FNH:3
DA:1,1
DA:2,0
end_of_record
SF:src/worker/b.ts
FNF:0
FNH:0
DA:1,5
DA:2,1
end_of_record
`;

describe("cobertura por carpeta", () => {
  const files = parseLcov(LCOV);

  it("suma líneas y funciones de los archivos de cada prefijo", () => {
    expect(measure(files, "src/shared/")).toEqual({ lines: 50, functions: 75 });
    expect(measure(files, "src/worker/")).toEqual({ lines: 100, functions: 100 });
    expect(measure(files, "total")).toEqual({ lines: 75, functions: 75 });
  });

  it("falla por debajo del umbral y cuando un prefijo no encuentra archivos", () => {
    const { failures } = compare(files, {
      "src/shared/": { lines: 60, functions: 75 },
      "src/nada/": { lines: 1 },
    });
    expect(failures).toEqual([
      "src/shared/: lines 50 % < 60 %",
      "src/nada/: ningún archivo coincide",
    ]);
  });

  it("el ratchet sube los umbrales y nunca los baja", () => {
    const { raised } = compare(files, { "src/shared/": { lines: 60, functions: 70 } });
    expect(raised).toEqual({ "src/shared/": { lines: 60, functions: 75 } });
  });
});
