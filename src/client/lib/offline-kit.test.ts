// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { formatMegabytes, planOfflineKit, type KitBook } from "./offline-kit";

const book = (over: Partial<KitBook>): KitBook => ({
  hash: "h",
  title: "Libro",
  language: "es",
  remoteOnly: false,
  downloadable: true,
  ...over,
});

const dicts = [
  { lang: "es" as const, installed: false, bytes: 5_014_192 },
  { lang: "en" as const, installed: false, bytes: 788_684 },
];

describe("planOfflineKit", () => {
  it("baja solo lo que falta: libros en la nube y el diccionario de sus idiomas", () => {
    const plan = planOfflineKit({
      books: [
        book({ hash: "a", remoteOnly: true }),
        book({ hash: "b" }),
        book({ hash: "c", remoteOnly: true, downloadable: false }),
      ],
      dictionaries: dicts,
      voice: { wanted: false, installed: false, bytes: 27_000_000 },
    });
    expect(plan.booksToDownload.map((b) => b.hash)).toEqual(["a"]);
    expect(plan.booksUnavailable.map((b) => b.hash)).toEqual(["c"]);
    expect(plan.dictionariesToInstall.map((d) => d.lang)).toEqual(["es"]);
    expect(plan.knownBytes).toBe(5_014_192);
    expect(plan.ready).toBe(false);
  });

  it("la voz solo cuenta si se pidió y falta", () => {
    const base = { books: [], dictionaries: dicts };
    expect(planOfflineKit({ ...base, voice: { wanted: true, installed: false, bytes: 27 } }).voiceBytes).toBe(27);
    expect(planOfflineKit({ ...base, voice: { wanted: true, installed: true, bytes: 27 } }).ready).toBe(true);
  });

  it("formatea megas en español", () => {
    expect(formatMegabytes(5_014_192)).toBe("5,0 MB");
    expect(formatMegabytes(27_646_771)).toBe("28 MB");
    expect(formatMegabytes(200_000)).toBe("menos de 1 MB");
  });
});
