import { describe, expect, it } from "vitest";
import { buildDigestHtml, isEmptyDigest } from "./weekly-digest";

describe("isEmptyDigest", () => {
  it("semana en 0 es vacía", () => {
    expect(isEmptyDigest({ minutes: 0, words: 0, reviews: 0, books: 0 })).toBe(true);
  });

  it("cualquier actividad la vuelve enviable", () => {
    expect(isEmptyDigest({ minutes: 1, words: 0, reviews: 0, books: 0 })).toBe(false);
    expect(isEmptyDigest({ minutes: 0, words: 2, reviews: 0, books: 0 })).toBe(false);
    expect(isEmptyDigest({ minutes: 0, words: 0, reviews: 3, books: 0 })).toBe(false);
    expect(isEmptyDigest({ minutes: 0, words: 0, reviews: 0, books: 1 })).toBe(false);
  });

  it("buildDigestHtml incluye la sección Tu coach cuando llega texto", () => {
    const html = buildDigestHtml(
      { minutes: 25, words: 4, reviews: 6, books: 1 },
      "https://lectal.app/api/digest/unsubscribe?token=t",
      "Leíste cuatro días esta semana.",
    );
    expect(html).toContain("Tu coach");
    expect(html).toContain("Leíste cuatro días esta semana.");
  });

  it("buildDigestHtml destaca hitos cualitativos (palabras recién asentadas y libros avanzados)", () => {
    const html = buildDigestHtml(
      {
        minutes: 40,
        words: 3,
        reviews: 5,
        books: 2,
        settledWords: ["sosiego", "perenne"],
        booksAdvanced: [
          { title: "A Christmas Carol", progress: 98 },
          { title: "<b>Marianela</b>", progress: 45 },
        ],
      },
      "https://lectal.app/api/digest/unsubscribe?token=t",
    );
    expect(html).toContain("Avance en tus lecturas");
    expect(html).toContain("«A Christmas Carol» (terminado)");
    expect(html).toContain("«&lt;b&gt;Marianela&lt;/b&gt;» (45%)");
    expect(html).toContain("Palabras recién asentadas");
    expect(html).toContain("«sosiego»");
    expect(html).toContain("«perenne»");
  });
});
