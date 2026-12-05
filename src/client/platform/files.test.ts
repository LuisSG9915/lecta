import { describe, expect, it } from "vitest";
import { safeFileName } from "./files";

describe("safeFileName", () => {
  it("quita rutas, comodines y puntos iniciales", () => {
    expect(safeFileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(safeFileName("a/b\\c:d*.csv")).toBe("a_b_c_d_.csv");
    expect(safeFileName(".oculto")).toBe("oculto");
  });
  it("nunca devuelve vacío y acota el largo", () => {
    expect(safeFileName("")).toBe("archivo");
    expect(safeFileName("x".repeat(500)).length).toBe(120);
  });
});
