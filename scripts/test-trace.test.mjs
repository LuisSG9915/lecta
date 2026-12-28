// El resumen que se imprime cuando el gate falla en pruebas. Lo que se prueba
// aquí es el parser del log: si Bun cambia el formato, esto se entera antes
// que una tarde de diagnóstico perdida.
import { describe, expect, it } from "vitest";
import { formatSummary, summarizeTestLog } from "./test-trace.mjs";

// Salida real de `bun test --parallel=4` (Bun 1.5.0, 2026-12-27).
const LOG_CON_FALLO = `bun test v1.5.0 (9749a871a) 4x PARALLEL

src/shared/b.test.ts:
⊗ src/shared/b.test.ts (worker crashed: SIGKILL)

src/shared/a.test.ts:
error: expect(received).toBe(expected)

Expected: 2
Received: 1

(fail) suite > suma [7.44ms]

src/shared/c.test.ts:

# Unhandled error between tests
-------------------------------
error: carga rota
      at /lecta/src/shared/c.test.ts:1:37
-------------------------------


src/shared/d.test.ts:
(fail) tarda [50.85ms]
  ^ this test timed out after 50ms.

 2 pass
 4 fail
 1 error
 1 expect() calls
Ran 6 tests across 5 files. [388.00ms]
`;

const LOG_LIMPIO = `bun test v1.5.0 (9749a871a) 4x PARALLEL

src/client/components/Vocabulary.test.ts:
Not implemented: HTMLMediaElement's play() method

 5179 pass
 0 fail
 28535 expect() calls
Ran 5179 tests across 379 files. [17.96s]
`;

describe("resumen de la salida de bun test", () => {
  it("nombra archivo y prueba de cada fallo, sin la duración", () => {
    const s = summarizeTestLog(LOG_CON_FALLO);
    expect(s.tests).toContain("src/shared/a.test.ts > suite > suma");
    expect(s.tests).toContain("src/shared/d.test.ts > tarda");
    expect(s.counts).toBe("2 pass | 4 fail | 1 error");
  });

  it("no inventa fallos cuando todo pasa", () => {
    const s = summarizeTestLog(LOG_LIMPIO);
    expect(s.files).toEqual([]);
    expect(s.tests).toEqual([]);
    expect(s.counts).toBe("5179 pass | 0 fail");
  });

  it("reconoce un worker caído y un archivo que no carga", () => {
    const s = summarizeTestLog(LOG_CON_FALLO);
    expect(s.files).toHaveLength(4);
    expect(s.tests).toContain("src/shared/b.test.ts > worker crashed: SIGKILL");
    expect(s.tests).toContain("src/shared/c.test.ts > error fuera de las pruebas");
  });

  it("el texto para la terminal dice qué mirar", () => {
    const texto = formatSummary(summarizeTestLog(LOG_CON_FALLO), "/tmp/log.log");
    expect(texto).toContain("Tests: 2 pass | 4 fail");
    expect(texto).toContain("src/shared/a.test.ts");
    expect(texto).toContain("Pruebas fallidas:");
    expect(texto).toContain("/tmp/log.log");
  });
});
