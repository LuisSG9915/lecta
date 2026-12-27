// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { summarizeColophon } from "./BookColophonSheet";
import type { SavedAnnotation } from "../../lib/idb";

const ann = (over: Partial<SavedAnnotation>): SavedAnnotation => ({
  key: `b:${over.id ?? "p"}`,
  id: "p",
  bookHash: "b",
  kind: "passage",
  sectionIndex: 0,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

describe("summarizeColophon", () => {
  it("reúne fechas, tiempo, palabras en orden de guardado, pasajes e impresión", () => {
    const data = summarizeColophon({
      intervals: [
        { startedAt: 1_000, endedAt: 61_000 },
        { startedAt: 500_000, endedAt: 620_000 },
      ],
      words: [
        { form: "sesgo", savedAt: 20 },
        { form: "atisbo", savedAt: 10 },
        { form: "borrada", savedAt: 5, deleted: true },
      ],
      annotations: [
        ann({ id: "p2", sectionIndex: 4, text: "Segundo pasaje." }),
        ann({ id: "p1", sectionIndex: 1, text: "Primer pasaje." }),
        ann({ id: "p3", sectionIndex: 9, text: "Tercero." }),
        ann({ id: "colophon", kind: "colophon", note: "Lo que me quedó." }),
      ],
    });
    expect(data).toMatchObject({
      startedAt: 1_000,
      endedAt: 620_000,
      minutes: 3,
      words: ["atisbo", "sesgo"],
      passages: ["Primer pasaje.", "Segundo pasaje."],
      passageCount: 3,
      impression: "Lo que me quedó.",
    });
  });

  it("sin datos no inventa fechas ni impresión", () => {
    expect(summarizeColophon({ intervals: [], words: [], annotations: [] })).toMatchObject({
      startedAt: null,
      endedAt: null,
      minutes: 0,
      impression: "",
    });
  });
});
