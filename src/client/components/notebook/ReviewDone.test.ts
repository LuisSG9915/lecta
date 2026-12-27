// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { nextReviewNote, reviewDoneTitle } from "./ReviewDone";

describe("nextReviewNote", () => {
  const end = 1_000_000;

  it("con vencidas pendientes dice cuántas quedan, no «vuelve en ahora»", () => {
    expect(nextReviewNote(1, end + 5_000, end)).toBe(" Te queda 1 palabra para repasar.");
    expect(nextReviewNote(12, end + 5_000, end)).toBe(" Te quedan 12 palabras para repasar.");
  });

  it("una palabra fallada que vuelve en segundos se anuncia como «en un momento»", () => {
    expect(nextReviewNote(0, end + 20_000, end, 1)).toBe(" Una palabra fallada vuelve en un momento.");
  });

  it("si no hubo fallos en la sesión jamás acusa «Una palabra fallada» aunque wait < 1h y aclara que vuelve para afianzarla", () => {
    expect(nextReviewNote(0, end + 20_000, end, 0)).toBe(
      " La próxima vuelve en un momento para afianzarla.",
    );
    expect(nextReviewNote(0, end + 2 * 60_000, end, 0)).toBe(
      " La próxima vuelve en 2 min para afianzarla.",
    );
    expect(nextReviewNote(0, end + 6 * 60_000, end, 0)).toBe(
      " La próxima vuelve en 6 min para afianzarla.",
    );
  });

  it("con una espera real da el intervalo", () => {
    expect(nextReviewNote(0, end + 10 * 60_000, end, 1)).toBe(" Una palabra fallada vuelve en 10 min.");
    expect(nextReviewNote(0, end + 2 * 3_600_000, end, 0)).toBe(" La próxima vuelve en 2 h.");
    expect(nextReviewNote(0, end + 3 * 86_400_000, end, 0)).toBe(" La próxima vuelve en 3 d.");
  });

  it("sin próximas fechas no hay nada pendiente", () => {
    expect(nextReviewNote(0, Infinity, end)).toBe(" Nada pendiente por ahora.");
    expect(nextReviewNote(0, end + 60_000, null)).toBe(" Nada pendiente por ahora.");
  });
});

describe("reviewDoneTitle", () => {
  const end = new Date(2026, 10, 30, 10, 0).getTime();

  it("una fallada real que vuelve en minutos no dice «Terminado por hoy.»", () => {
    expect(reviewDoneTitle(0, end + 6 * 60_000, end, 1)).toBe("Repaso terminado.");
  });

  it("sin fallos pero con una palabra en < 1 h (p. ej. acertada con pista) evita «Terminado por hoy.» y muestra «Buen repaso.»", () => {
    expect(reviewDoneTitle(0, end + 2 * 60_000, end, 0)).toBe("Buen repaso.");
    expect(reviewDoneTitle(0, end + 6 * 60_000, end, 0)).toBe("Buen repaso.");
  });

  it("una sesión 100 % acertada sin pendientes ni próxima en < 1 h celebra «Terminado por hoy.»", () => {
    expect(reviewDoneTitle(0, end + 60 * 60_000, end, 0)).toBe("Terminado por hoy.");
    expect(reviewDoneTitle(0, end + 2 * 3_600_000, end, 0)).toBe("Terminado por hoy.");
    expect(reviewDoneTitle(0, Infinity, end, 0)).toBe("Terminado por hoy.");
    expect(reviewDoneTitle(0, end + 2 * 60_000, null, 0)).toBe("Terminado por hoy.");
  });

  it("con vencidas pendientes tampoco", () => {
    expect(reviewDoneTitle(3, end + 86_400_000, end, 0)).toBe("Repaso terminado.");
  });

  it("solo es «Terminado por hoy.» si lo siguiente es mañana o después cuando hubo fallos", () => {
    expect(reviewDoneTitle(0, new Date(2026, 11, 1, 0, 5).getTime(), end, 1)).toBe(
      "Terminado por hoy.",
    );
    expect(reviewDoneTitle(0, Infinity, end, 1)).toBe("Terminado por hoy.");
  });
});
