// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  buildChapterCatalog,
  chapterClosedBy,
  chapterIdFor,
  chapterOrdinal,
  closedChapterTarget,
  findAuxiliarySections,
  nextLinearSection,
  prevLinearSection,
  isHangingTarget,
  reachedRangeEnd,
  suggestedChapterTarget,
  targetAt,
  trackCalibrationOffer,
  type CalibrationTrack,
  type ChapterCatalog,
  type ChapterKind,
  type ChapterRange,
  type ChapterTarget,
} from "./chapters";
import type { EpubBook, EpubTocItem } from "./epub";

// Libros sintéticos: solo las piezas que buildChapterCatalog lee
// (sections, toc, landmarks). Nada de documentos ni red.
const section = (id: string, linear?: string) => ({ id, linear }) as never;

type Landmark = { label?: string; href?: string; type?: string[] };

const book = (
  sectionIds: (string | { id: string; linear?: string })[],
  toc: EpubTocItem[] | null,
  landmarks: Landmark[] = [],
): EpubBook =>
  ({
    sections: sectionIds.map((s) =>
      typeof s === "string" ? section(s) : section(s.id, s.linear),
    ),
    toc: toc ?? undefined,
    landmarks: landmarks as never,
  }) as unknown as EpubBook;

const entry = (label: string, href: string, subitems?: EpubTocItem[]) =>
  ({ label, href, subitems }) as EpubTocItem;

describe("chapterIdFor", () => {
  it("usa la entrada del índice cuando existe", () => {
    const target = {
      id: "OEBPS/cap1.xhtml#s2",
      label: "Capítulo 1",
      href: "cap1.xhtml#s2",
      sectionIndex: 3,
      fragment: "s2",
      depth: 0,
      kind: "chapter" as const,
    };
    expect(chapterIdFor(target, 3)).toBe("OEBPS/cap1.xhtml#s2");
  });

  it("sin entrada del índice cae a la sección física, no a nada", () => {
    expect(chapterIdFor(null, 7)).toBe("sec-7");
  });
});

describe("buildChapterCatalog", () => {
  it("F1: preliminares por landmarks y capítulos desde bodymatter", () => {
    const { targets } = buildChapterCatalog(
      book(
        ["cover.xhtml", "title.xhtml", "copy.xhtml", "intro.xhtml", "c1.xhtml", "c2.xhtml", "c3.xhtml"],
        [
          entry("Portada", "cover.xhtml"),
          entry("Título", "title.xhtml"),
          entry("Copyright", "copy.xhtml"),
          entry("Introducción", "intro.xhtml"),
          entry("Cap 1", "c1.xhtml"),
          entry("Cap 2", "c2.xhtml"),
          entry("Cap 3", "c3.xhtml"),
        ],
        [
          { href: "cover.xhtml", type: ["cover"] },
          { href: "c1.xhtml", type: ["bodymatter"] },
        ],
      ),
    );
    expect(targets.map((t) => t.kind)).toEqual([
      "preliminary",
      "preliminary",
      "preliminary",
      "preliminary",
      "chapter",
      "chapter",
      "chapter",
    ]);
  });

  it("F2: numeración romana sin landmarks queda uncertain — pedir confirmación", () => {
    const { targets } = buildChapterCatalog(
      book(
        ["s1.xhtml", "s2.xhtml", "s3.xhtml"],
        [entry("I", "s1.xhtml"), entry("II", "s2.xhtml"), entry("III", "s3.xhtml")],
      ),
    );
    expect(targets.every((t) => t.kind === "uncertain")).toBe(true);
  });

  it("F3: padre e hijo al mismo destino no se duplican", () => {
    const { targets } = buildChapterCatalog(
      book(["p1.xhtml", "c1.xhtml", "c2.xhtml", "c3.xhtml", "c4.xhtml", "c5.xhtml", "c6.xhtml"],
        [
          entry("Parte I", "c1.xhtml", [
            entry("Cap 1", "c1.xhtml"),
            entry("Cap 2", "c2.xhtml"),
            entry("Cap 3", "c3.xhtml"),
          ]),
          entry("Parte II", "c4.xhtml", [
            entry("Cap 4", "c4.xhtml"),
            entry("Cap 5", "c5.xhtml"),
            entry("Cap 6", "c6.xhtml"),
          ]),
        ],
        [{ href: "c1.xhtml", type: ["bodymatter"] }],
      ),
    );
    // Parte I (c1.xhtml) y Cap 1 (c1.xhtml) deduplican: 6 targets.
    expect(targets).toHaveLength(6);
    expect(targets.map((t) => t.label)).toEqual([
      "Parte I", "Cap 2", "Cap 3", "Parte II", "Cap 5", "Cap 6",
    ]);
    expect(targets.every((t) => t.kind === "chapter")).toBe(true);
  });

  it("F4: mismo archivo con fragmentos distintos son destinos distintos", () => {
    const { targets, ranges } = buildChapterCatalog(
      book(
        ["novela.xhtml"],
        [
          entry("P1", "novela.xhtml#p1"),
          entry("P2", "novela.xhtml#p2"),
          entry("P3", "novela.xhtml#p3"),
          entry("P4", "novela.xhtml#p4"),
          entry("P5", "novela.xhtml#p5"),
        ],
        [{ href: "novela.xhtml", type: ["bodymatter"] }],
      ),
    );
    expect(targets).toHaveLength(5);
    expect(new Set(targets.map((t) => t.id)).size).toBe(5);
    expect(targets.map((t) => t.fragment)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    // Todos comparten el mismo tramo físico [0, 1).
    for (const range of ranges)
      expect([range.startSection, range.endSection]).toEqual([0, 1]);
  });

  it("F5: fragmento inexistente se conserva en el destino", () => {
    const { targets } = buildChapterCatalog(
      book(["s1.xhtml"], [entry("Inicio", "s1.xhtml#inexistente")]),
    );
    expect(targets[0].fragment).toBe("inexistente");
    expect(targets[0].id).toBe("s1.xhtml#inexistente");
  });

  it("F6: capítulo repartido cubre las secciones no listadas en medio", () => {
    const { ranges } = buildChapterCatalog(
      book(
        ["c1.xhtml", "c2a.xhtml", "c2b.xhtml", "c3.xhtml"],
        [entry("Cap 1", "c1.xhtml"), entry("Cap 2", "c2a.xhtml"), entry("Cap 3", "c3.xhtml")],
        [{ href: "c1.xhtml", type: ["bodymatter"] }],
      ),
    );
    const cap2 = ranges.find((r) => r.target.label === "Cap 2")!;
    // [c2a, c3) incluye c2b aunque no tenga entrada en el índice.
    expect([cap2.startSection, cap2.endSection]).toEqual([1, 3]);
  });

  it("F7: sin índice, catálogo uncertain por sección lineal", () => {
    const { targets } = buildChapterCatalog(
      book(
        ["s1.xhtml", { id: "aux.xhtml", linear: "no" }, "s2.xhtml"],
        null,
      ),
    );
    expect(targets).toHaveLength(2);
    expect(targets.map((t) => t.label)).toEqual(["Sección 1", "Sección 3"]);
    expect(targets.every((t) => t.kind === "uncertain")).toBe(true);
  });

  it("F8: etiquetas repetidas producen destinos distintos por id", () => {
    const { targets } = buildChapterCatalog(
      book(["a.xhtml", "b.xhtml"], [entry("Capítulo", "a.xhtml"), entry("Capítulo", "b.xhtml")]),
    );
    expect(targets).toHaveLength(2);
    expect(targets[0].id).not.toBe(targets[1].id);
    expect(targets.every((t) => t.label === "Capítulo")).toBe(true);
  });

  it("F9: posición guardada a mitad de rango resuelve su capítulo", () => {
    const { ranges } = buildChapterCatalog(
      book(
        ["s0.xhtml", "s1.xhtml", "s2.xhtml", "s3.xhtml", "s4.xhtml", "s5.xhtml", "s6.xhtml", "s7.xhtml"],
        [entry("Cap 1", "s0.xhtml"), entry("Cap 2", "s4.xhtml"), entry("Cap 3", "s7.xhtml")],
        [{ href: "s0.xhtml", type: ["bodymatter"] }],
      ),
    );
    // s5 dentro de [s4, s7) → cap2.
    expect(targetAt(ranges, 5)?.label).toBe("Cap 2");
    expect(targetAt(ranges, 4)?.label).toBe("Cap 2");
    expect(targetAt(ranges, 7)?.label).toBe("Cap 3");
    expect(targetAt(ranges, 99)).toBeNull();
  });

  it("F10: entradas con href roto se descartan, sin mezclar contenido", () => {
    const { targets } = buildChapterCatalog(
      book(
        ["s1.xhtml"],
        [entry("Roto", "externo.xhtml"), entry("Bien", "s1.xhtml"), entry("Web", "https://x.test/a")],
      ),
    );
    expect(targets).toHaveLength(1);
    expect(targets[0].label).toBe("Bien");
  });

  it("F11: linear=no jamás es capítulo aunque esté listado", () => {
    const { targets } = buildChapterCatalog(
      book(
        ["c1.xhtml", { id: "notas.xhtml", linear: "no" }, "c2.xhtml"],
        [entry("Cap 1", "c1.xhtml"), entry("Notas", "notas.xhtml"), entry("Cap 2", "c2.xhtml")],
        [{ href: "c1.xhtml", type: ["bodymatter"] }],
      ),
    );
    expect(targets.map((t) => t.kind)).toEqual(["chapter", "other", "chapter"]);
  });

  it("identidad estable: mismo input produce los mismos ids", () => {
    const input = book(
      ["a.xhtml", "b.xhtml"],
      [entry("Uno", "a.xhtml"), entry("Dos", "b.xhtml#x")],
      [{ href: "a.xhtml", type: ["bodymatter"] }],
    );
    const first = buildChapterCatalog(input);
    const second = buildChapterCatalog(input);
    expect(first.targets.map((t) => t.id)).toEqual(second.targets.map((t) => t.id));
    expect(second.targets.map((t) => t.id)).toEqual(["a.xhtml", "b.xhtml#x"]);
  });

  it("fuente dañada (toc vacío + sin secciones) devuelve catálogo explícito vacío", () => {
    const { targets, ranges } = buildChapterCatalog(book([], []));
    expect(targets).toEqual([]);
    expect(ranges).toEqual([]);
  });

  it("landmarks EPUB2 (<guide>) también fijan el inicio del cuerpo", () => {
    const { targets } = buildChapterCatalog(
      book(
        ["portada.xhtml", "texto.xhtml"],
        [entry("Portada", "portada.xhtml"), entry("Texto", "texto.xhtml")],
        [
          { href: "portada.xhtml", type: ["cover"], label: "Portada" },
          { href: "texto.xhtml", type: ["text"], label: "Texto" },
        ],
      ),
    );
    expect(targets.map((t) => t.kind)).toEqual(["preliminary", "chapter"]);
  });
});

describe("suggestedChapterTarget", () => {
  it("salta rótulos preliminares aunque su sección quede «chapter»", () => {
    // El caso real de «Juego de tronos»: el landmark bodymatter cae
    // antes de los mapas y «Mapas» hereda kind chapter.
    const catalog = buildChapterCatalog(
      book(
        ["portada.xhtml", "titulo.xhtml", "mapas.xhtml", "prologo.xhtml", "c1.xhtml"],
        [
          entry("Cubierta", "portada.xhtml"),
          entry("Juego de tronos", "titulo.xhtml"),
          entry("Mapas", "mapas.xhtml"),
          entry("Prólogo", "prologo.xhtml"),
          entry("Bran (1)", "c1.xhtml"),
        ],
        [{ href: "titulo.xhtml", type: ["bodymatter"] }],
      ),
    );
    expect(
      suggestedChapterTarget(catalog, "Juego de tronos")?.label,
    ).toBe("Prólogo");
  });

  it("un capítulo tardío con el nombre del libro sí se conserva", () => {
    const catalog = buildChapterCatalog(
      book(
        ["p.xhtml", "s1.xhtml", "s2.xhtml", "s3.xhtml", "s4.xhtml", "s5.xhtml", "s6.xhtml", "s7.xhtml"],
        [entry("Portada", "p.xhtml"), entry("Cap 1", "s1.xhtml"), entry("Novela", "s7.xhtml")],
        [{ href: "s1.xhtml", type: ["bodymatter"] }],
      ),
    );
    // «Novela» es sección 7: repetir el título ahí no delata portada.
    expect(suggestedChapterTarget(catalog, "Novela")?.label).toBe("Cap 1");
  });

  it("Gutenberg con capítulos como fragmentos y numeral entre guiones (Marianela)", () => {
    // Un solo XHTML con todo el libro; el índice trae el título, una
    // entrada «Capítulos:» y luego «-I- Perdido», «-II- Guiado»…
    const catalog = buildChapterCatalog(
      book(
        ["wrap.xhtml", "h0.xhtml", "h1.xhtml"],
        [
          entry("Marianela", "h0.xhtml#p0"),
          entry("Capítulos:", "h0.xhtml#p1"),
          entry("-I- Perdido", "h0.xhtml#p2"),
          entry("-II- Guiado", "h0.xhtml#p3"),
        ],
      ),
    );
    expect(suggestedChapterTarget(catalog, "Marianela")?.label).toBe("-I- Perdido");
  });

  it("Gutenberg en inglés: salta edición y Contents (Alice)", () => {
    const catalog = buildChapterCatalog(
      book(
        ["wrap.xhtml", "h0.xhtml", "h1.xhtml", "h2.xhtml"],
        [
          entry("Alice’s Adventures in Wonderland", "h0.xhtml#p0"),
          entry("THE MILLENNIUM FULCRUM EDITION 3.0", "h0.xhtml#p1"),
          entry("Contents", "h0.xhtml#p2"),
          entry("CHAPTER I. Down the Rabbit-Hole", "h1.xhtml#p3"),
          entry("CHAPTER II. The Pool of Tears", "h2.xhtml#p4"),
        ],
      ),
    );
    expect(
      suggestedChapterTarget(catalog, "Alice's Adventures in Wonderland")?.label,
    ).toBe("CHAPTER I. Down the Rabbit-Hole");
  });

  it("Gutenberg en inglés: «Stave» de Dickens es capítulo (A Christmas Carol)", () => {
    // Un solo XHTML; el índice trae la portada interna partida en renglones
    // («IN PROSE», «CHARLES DICKENS»…) antes de «STAVE ONE.». Sin esto el
    // libro abría en la portada interna.
    const catalog = buildChapterCatalog(
      book(
        ["wrap.xhtml", "h0.xhtml"],
        [
          entry("A CHRISTMAS CAROL", "h0.xhtml#p1"),
          entry("IN PROSE", "h0.xhtml#p2"),
          entry("CHARLES DICKENS", "h0.xhtml#p4"),
          entry("PREFACE", "h0.xhtml#p6"),
          entry("CONTENTS", "h0.xhtml#p7"),
          entry("STAVE ONE.", "h0.xhtml#p9"),
          entry("MARLEY’S GHOST.", "h0.xhtml#p10"),
          entry("STAVE TWO.", "h0.xhtml#p12"),
        ],
      ),
    );
    expect(suggestedChapterTarget(catalog, "A Christmas Carol")?.label).toBe("STAVE ONE.");
  });

  it("rotulado con acentos y signos también se filtra", () => {
    const catalog = buildChapterCatalog(
      book(
        ["a.xhtml", "b.xhtml"],
        [entry("«Agradecimientos»", "a.xhtml"), entry("Uno", "b.xhtml")],
        [{ href: "a.xhtml", type: ["bodymatter"] }],
      ),
    );
    expect(suggestedChapterTarget(catalog)?.label).toBe("Uno");
  });

  it("sin capítulo limpio cae al primer chapter; sin chapters, al primer destino", () => {
    const allFront = buildChapterCatalog(
      book(
        ["a.xhtml", "b.xhtml"],
        [entry("Mapas", "a.xhtml"), entry("Agradecimientos", "b.xhtml")],
        [{ href: "a.xhtml", type: ["bodymatter"] }],
      ),
    );
    expect(suggestedChapterTarget(allFront)?.label).toBe("Mapas");
    const noChapters = buildChapterCatalog(
      book(["a.xhtml"], [entry("Portada", "a.xhtml")]),
    );
    expect(suggestedChapterTarget(noChapters)?.label).toBe("Portada");
    const empty = buildChapterCatalog(book([], []));
    expect(suggestedChapterTarget(empty)).toBeNull();
  });
});

describe("reachedRangeEnd", () => {
  const range = { startSection: 2, endSection: 5 };

  it("dentro del rango o antes de él aún no llega al final", () => {
    expect(reachedRangeEnd(range, 0, 1)).toBe(false);
    expect(reachedRangeEnd(range, 3, 1)).toBe(false);
  });

  it("última sección exige la vista casi completa", () => {
    expect(reachedRangeEnd(range, 4, 0.5)).toBe(false);
    expect(reachedRangeEnd(range, 4, 0.98)).toBe(true);
    expect(reachedRangeEnd(range, 4, 1)).toBe(true);
  });

  it("una sección posterior al rango cuenta como terminado", () => {
    expect(reachedRangeEnd(range, 5, 0)).toBe(true);
    expect(reachedRangeEnd(range, 7, 0.2)).toBe(true);
  });

  it("rango de una sola sección termina con la vista al final", () => {
    const single = { startSection: 0, endSection: 1 };
    expect(reachedRangeEnd(single, 0, 0.4)).toBe(false);
    expect(reachedRangeEnd(single, 0, 0.99)).toBe(true);
  });
});

describe("trackCalibrationOffer", () => {
  // Catálogo sintético: capítulo A [0,3), capítulo B [3,6).
  const ranges = [
    { startSection: 0, endSection: 3 },
    { startSection: 3, endSection: 6 },
  ];
  const rangeFor = (index: number) =>
    ranges.find((r) => r.startSection <= index && index < r.endSection) ?? null;

  // Simula la secuencia de posiciones observadas; devuelve la última
  // decisión y el seguimiento que quedó.
  const run = (
    positions: [section: number, ratio: number][],
    start: CalibrationTrack | null = null,
  ) => {
    let track = start;
    let offer = false;
    for (const [sectionIndex, ratio] of positions) {
      const next = trackCalibrationOffer(track, sectionIndex, ratio, rangeFor);
      track = next.track;
      offer = next.offer;
    }
    return { track, offer };
  };

  it("lectura real del tramo: se arma dentro y dispara al terminar", () => {
    const seq = run([
      [0, 0],
      [1, 0.3],
      [2, 0.5],
      [2, 0.99],
    ]);
    expect(seq.offer).toBe(true);
  });

  it("aterrizar directo en el final no dispara (retomar/marcador)", () => {
    // La posición restaurada cae ya al final de la última sección.
    const seq = run([[2, 1]]);
    expect(seq.offer).toBe(false);
    expect(seq.track).toBeNull();
    // Y al pasar de página el candidato se recalcula en el capítulo B,
    // no dispara «a ciegas» sobre el A.
    const next = run([[3, 0]], seq.track);
    expect(next.offer).toBe(false);
    expect(next.track?.range).toEqual({ startSection: 3, endSection: 6 });
  });

  it("un salto del índice más allá del tramo no dispara", () => {
    // Abrió en la portada y saltó directo a una sección posterior.
    const seq = run([
      [0, 0],
      [4, 0],
    ]);
    expect(seq.offer).toBe(false);
    // El candidato es ahora el tramo B, donde sí se observa lectura.
    expect(seq.track?.range).toEqual({ startSection: 3, endSection: 6 });
    // Terminar B sí ofrece.
    expect(run([[4, 0.5], [5, 1]], seq.track).offer).toBe(true);
  });

  it("pisar la última sección sin llegar al final y pasar dispara", () => {
    // En modo paginado una última sección de una página nunca llega a
    // 0.98: haberla visto y avanzar a la siguiente cuenta.
    const seq = run([
      [0, 0],
      [2, 0.4],
      [3, 0],
    ]);
    expect(seq.offer).toBe(true);
  });

  it("saltar sobre la última sección sin pisarla no dispara", () => {
    // Leyó el inicio del tramo y saltó dos secciones más allá: nunca
    // estuvo en la última, no hay lectura del final.
    const seq = run([
      [0, 0],
      [4, 0],
    ]);
    expect(seq.offer).toBe(false);
  });

  it("retroceder dentro del tramo conserva el armado", () => {
    const seq = run([
      [1, 0],
      [2, 0.6],
      [1, 0],
      [2, 0.5],
      [2, 1],
    ]);
    expect(seq.offer).toBe(true);
  });

  it("tramo de una sección: vista parcial arma, salir sin verla no", () => {
    const single = (index: number) =>
      index === 0 ? { startSection: 0, endSection: 1 } : null;
    // Aterriza a la mitad, baja al final.
    let step = trackCalibrationOffer(null, 0, 0.5, single);
    step = trackCalibrationOffer(step.track, 0, 0.99, single);
    expect(step.offer).toBe(true);
    // Aterriza ya al final: no hubo lectura observada.
    expect(trackCalibrationOffer(null, 0, 1, single).offer).toBe(false);
  });
});

describe("caso Calibre / King's Cage (sin landmarks bodymatter)", () => {
  const kingsCageBook = book(
    [
      "titlepage.xhtml",
      "index_split_000.html",
      "index_split_001.html",
      "index_split_002.html",
      "index_split_003.html",
      "index_split_004.html",
      "index_split_005.html",
      "index_split_006.html",
    ],
    [
      entry("Epigraph", "index_split_000.html#p3"),
      entry("Map", "index_split_000.html#p4"),
      entry("Contents", "index_split_000.html#p5"),
      entry("One", "index_split_000.html#p7"),
      entry("Two", "index_split_000.html#p17"),
      entry("Three", "index_split_000.html#p26"),
      entry("Four", "index_split_000.html#p36"),
      entry("Five", "index_split_000.html#p48"),
      entry("Six", "index_split_001.html#p58"),
      entry("Epilogue", "index_split_005.html#p383"),
    ],
    // Solo landmark cover, sin bodymatter ni text
    [{ href: "titlepage.xhtml", type: ["cover"], label: "Cover" }],
  );

  it("clasifica Epigraph, Map y Contents como frontmatter, y One a Six como chapter", () => {
    const catalog = buildChapterCatalog(kingsCageBook);

    expect(catalog.targets[0].label).toBe("Epigraph");
    expect(catalog.targets[0].kind).toBe("frontmatter");

    expect(catalog.targets[1].label).toBe("Map");
    expect(catalog.targets[1].kind).toBe("frontmatter");

    expect(catalog.targets[2].label).toBe("Contents");
    expect(catalog.targets[2].kind).toBe("frontmatter");

    expect(catalog.targets[3].label).toBe("One");
    expect(catalog.targets[3].kind).toBe("chapter");

    expect(catalog.targets[4].label).toBe("Two");
    expect(catalog.targets[4].kind).toBe("chapter");

    expect(catalog.targets[5].label).toBe("Three");
    expect(catalog.targets[5].kind).toBe("chapter");

    expect(catalog.targets[6].label).toBe("Four");
    expect(catalog.targets[6].kind).toBe("chapter");

    expect(catalog.targets[7].label).toBe("Five");
    expect(catalog.targets[7].kind).toBe("chapter");

    expect(catalog.targets[8].label).toBe("Six");
    expect(catalog.targets[8].kind).toBe("chapter");

    expect(catalog.targets[9].label).toBe("Epilogue");
    expect(catalog.targets[9].kind).toBe("other");
  });

  it("suggestedChapterTarget devuelve One (#p7) y NO Epigraph", () => {
    const catalog = buildChapterCatalog(kingsCageBook);
    const suggested = suggestedChapterTarget(catalog, "Kings Cage )");

    expect(suggested).not.toBeNull();
    expect(suggested?.label).toBe("One");
    expect(suggested?.id).toBe("index_split_000.html#p7");
    expect(suggested?.fragment).toBe("p7");
  });

  it("targetAt con fragmentPageMap y currentPage resuelve One, Two, Three, Four y Five según la página", () => {
    const catalog = buildChapterCatalog(kingsCageBook);

    // Simulamos que en index_split_000.html (sectionIndex 1):
    // p3 (Epigraph) en pág 0
    // p4 (Map) en pág 0
    // p5 (Contents) en pág 0
    // p7 (One) en pág 1
    // p17 (Two) en pág 4
    // p26 (Three) en pág 7
    // p36 (Four) en pág 11
    // p48 (Five) en pág 14
    const fragmentPageMap = new Map<string, number>([
      ["p3", 0],
      ["p4", 0],
      ["p5", 0],
      ["p7", 1],
      ["p17", 4],
      ["p26", 7],
      ["p36", 11],
      ["p48", 14],
    ]);

    // Página 0: cae antes de One
    expect(targetAt(catalog.ranges, 1, { currentPage: 0, fragmentPageMap })?.label).toBe("Contents");

    // Página 1 a 3: One
    expect(targetAt(catalog.ranges, 1, { currentPage: 1, fragmentPageMap })?.label).toBe("One");
    expect(targetAt(catalog.ranges, 1, { currentPage: 2, fragmentPageMap })?.label).toBe("One");
    expect(targetAt(catalog.ranges, 1, { currentPage: 3, fragmentPageMap })?.label).toBe("One");

    // Página 4 a 6: Two
    expect(targetAt(catalog.ranges, 1, { currentPage: 4, fragmentPageMap })?.label).toBe("Two");
    expect(targetAt(catalog.ranges, 1, { currentPage: 6, fragmentPageMap })?.label).toBe("Two");

    // Página 7 a 10: Three
    expect(targetAt(catalog.ranges, 1, { currentPage: 7, fragmentPageMap })?.label).toBe("Three");

    // Página 11 a 13: Four
    expect(targetAt(catalog.ranges, 1, { currentPage: 11, fragmentPageMap })?.label).toBe("Four");

    // Página 14+: Five
    expect(targetAt(catalog.ranges, 1, { currentPage: 14, fragmentPageMap })?.label).toBe("Five");
    expect(targetAt(catalog.ranges, 1, { currentPage: 20, fragmentPageMap })?.label).toBe("Five");
  });

  it("targetAt con activeFragment resuelve el target exacto en la misma sección", () => {
    const catalog = buildChapterCatalog(kingsCageBook);

    expect(targetAt(catalog.ranges, 1, "p7")?.label).toBe("One");
    expect(targetAt(catalog.ranges, 1, "p17")?.label).toBe("Two");
    expect(targetAt(catalog.ranges, 1, "p26")?.label).toBe("Three");
    expect(targetAt(catalog.ranges, 1, "p36")?.label).toBe("Four");
    expect(targetAt(catalog.ranges, 1, "p48")?.label).toBe("Five");
  });

  it("resuelve stubs vacíos _split_000 de Calibre hacia la sección con texto _split_001", () => {
    const redQueenMock = {
      sections: [
        { id: "text/part0000.html", linear: "yes", size: 704 },
        { id: "text/part0001.html", linear: "yes", size: 1068 },
        { id: "text/part0006_split_000.html", linear: "yes", size: 642 },
        { id: "text/part0006_split_001.html", linear: "yes", size: 17256 },
        { id: "text/part0007_split_000.html", linear: "yes", size: 642 },
        { id: "text/part0007_split_001.html", linear: "yes", size: 18840 },
      ],
      toc: [
        { label: "Four", href: "text/part0006_split_000.html" },
        { label: "Five", href: "text/part0007_split_000.html" },
      ],
      landmarks: [],
    } as unknown as EpubBook;

    const catalog = buildChapterCatalog(redQueenMock);
    const targetFour = catalog.targets.find((t) => t.label === "Four");
    const targetFive = catalog.targets.find((t) => t.label === "Five");

    expect(targetFour).toBeDefined();
    // Apunta a la sección 3 (part0006_split_001.html) donde está el texto real y no al stub 2
    expect(targetFour?.sectionIndex).toBe(3);
    expect(targetFour?.id).toBe("text/part0006_split_001.html");

    expect(targetFive).toBeDefined();
    // Apunta a la sección 5 (part0007_split_001.html) y no al stub 4
    expect(targetFive?.sectionIndex).toBe(5);
    expect(targetFive?.id).toBe("text/part0007_split_001.html");
  });
});


describe("chapterOrdinal", () => {
  const t = (id: string, sectionIndex: number, kind: ChapterKind) => ({
    id,
    label: id,
    href: id,
    sectionIndex,
    depth: 0,
    kind,
  });
  const targets = [
    t("pro", 0, "preliminary"),
    t("fm", 1, "frontmatter"),
    t("c1", 2, "chapter"),
    t("c2", 3, "uncertain"),
    t("c3", 3, "chapter"),
  ];
  const catalog: ChapterCatalog = {
    targets,
    ranges: [
      { target: targets[0], startSection: 0, endSection: 1 },
      { target: targets[1], startSection: 1, endSection: 2 },
      { target: targets[2], startSection: 2, endSection: 3 },
      { target: targets[3], startSection: 3, endSection: 5 },
      { target: targets[4], startSection: 3, endSection: 5 },
    ],
  };

  it("cuenta solo capítulos y da N de total con su rango", () => {
    const ord = chapterOrdinal(catalog, targets[3]);
    expect(ord).toMatchObject({ n: 2, total: 3 });
    expect(ord?.range?.endSection).toBe(5);
  });
  it("dos capítulos en la misma sección tienen cada uno su N", () => {
    expect(chapterOrdinal(catalog, targets[4])?.n).toBe(3);
  });
  it("preliminar o sin catálogo → null", () => {
    expect(chapterOrdinal(catalog, targets[0])).toBeNull();
    expect(chapterOrdinal(null, targets[2])).toBeNull();
    expect(chapterOrdinal(catalog, null)).toBeNull();
  });
});

describe("closedChapterTarget (encabezado del capítulo siguiente al pie de la sección)", () => {
  const t = (id: string, label: string, sectionIndex: number, fragment?: string): ChapterTarget => ({
    id,
    label,
    href: id,
    sectionIndex,
    fragment,
    depth: 0,
    kind: "chapter",
  });

  it("misma sección: «XVIII» colgado al final cierra el XVII", () => {
    const xvii = t("s5.xhtml", "XVII", 5);
    const xviii = t("s5.xhtml#x18", "XVIII", 5, "x18");
    const catalog: ChapterCatalog = {
      targets: [xvii, xviii],
      ranges: [
        { target: xvii, startSection: 5, endSection: 6 },
        { target: xviii, startSection: 5, endSection: 6 },
      ],
    };
    // Al pie de la sección el fragmento activo es el encabezado colgado.
    expect(targetAt(catalog.ranges, 5, "x18")).toBe(xviii);
    expect(closedChapterTarget(catalog, xviii, 5, 0.96)).toBe(xvii);
    // Un capítulo que empieza a mitad de la sección sí es el que se cierra.
    expect(closedChapterTarget(catalog, xviii, 5, 0.4)).toBe(xviii);
    expect(closedChapterTarget(catalog, xviii, 5, null)).toBe(xviii);
    expect(closedChapterTarget(catalog, xvii, 5, 0.96)).toBe(xvii);
  });

  it("única entrada de la sección: el XVII empezó en la anterior", () => {
    const xvii = t("s4.xhtml", "XVII", 4);
    const xviii = t("s5.xhtml#x18", "XVIII", 5, "x18");
    const xix = t("s6.xhtml", "XIX", 6);
    const catalog: ChapterCatalog = {
      targets: [xvii, xviii, xix],
      ranges: [
        { target: xvii, startSection: 4, endSection: 5 },
        { target: xviii, startSection: 5, endSection: 6 },
        { target: xix, startSection: 6, endSection: 7 },
      ],
    };
    expect(targetAt(catalog.ranges, 5)).toBe(xviii);
    expect(closedChapterTarget(catalog, xviii, 5, 0.9)).toBe(xvii);
    // Fuera de su sección o sin anterior, no se toca.
    expect(closedChapterTarget(catalog, xviii, 6, 0.9)).toBe(xviii);
    const solo: ChapterCatalog = { targets: [xviii], ranges: [] };
    expect(closedChapterTarget(solo, xviii, 5, 0.9)).toBe(xviii);
  });

  it("isHangingTarget: decide por los caracteres tras el ancla, no por la fracción", () => {
    const xxii = { id: "x", sectionIndex: 5, fragment: "f", label: "XXII" } as ChapterTarget;
    expect(isHangingTarget(xxii, 5, 0.78, undefined, 9000)).toBe(false);
    expect(isHangingTarget(xxii, 5, 0.987, undefined, 584)).toBe(true);
    expect(isHangingTarget(xxii, 5, 0.5, undefined, 100)).toBe(true);
  });

  it("isHangingTarget: solo un fragmento de esta sección anclado en el tramo final", () => {
    const xvii = t("s5.xhtml", "XVII", 5);
    const xviii = t("s5.xhtml#x18", "XVIII", 5, "x18");
    // «Siguiente» desde el XVIII colgado abre la sección 6 desde arriba: ahí
    // está su texto (antes saltaba al XIX y se perdía el capítulo entero).
    expect(isHangingTarget(xviii, 5, 0.96)).toBe(true);
    expect(isHangingTarget(xviii, 5, 0.4)).toBe(false);
    expect(isHangingTarget(xviii, 5, null)).toBe(false);
    expect(isHangingTarget(xviii, 6, 0.96)).toBe(false);
    expect(isHangingTarget(xvii, 5, 0.96)).toBe(false);
    expect(isHangingTarget(null, 5, 0.96)).toBe(false);
  });
});

describe("secciones auxiliares (láminas)", () => {
  const html = (body: string) => new DOMParser().parseFromString(`<html><body>${body}</body></html>`, "text/html");
  const sec = (body: string, size = 300) => ({ size, createDocument: async () => html(body) });

  it("detecta envoltorios de una imagen con enlace y sin texto; el texto y el spine no lineal también", async () => {
    const book = {
      sections: [
        sec("<p>" + "texto ".repeat(80) + "</p>", 5000),
        sec('<a href="x.xhtml"><img src="a.png"/></a><a href="x.xhtml">back</a>'),
        sec('<a href="x.xhtml"><img src="b.png"/></a>'),
        sec("<p>Colofón corto de la edición digital</p>"),
        { ...sec("<p>nota</p>"), linear: "no" },
        sec("<img src='c.png'/>"),
      ],
    };
    expect([...(await findAuxiliarySections(book))]).toEqual([1, 2, 4]);
  });

  it("nextLinearSection / prevLinearSection saltan las auxiliares", () => {
    const aux = new Set([3, 4, 5]);
    expect(nextLinearSection(2, 6, aux)).toBeNull();
    expect(nextLinearSection(1, 6, aux)).toBe(2);
    expect(nextLinearSection(2, 7, new Set([3, 4, 5]))).toBe(6);
    expect(prevLinearSection(6, aux)).toBe(2);
    expect(prevLinearSection(0, aux)).toBeNull();
    expect(prevLinearSection(1, undefined)).toBe(0);
  });
});

describe("Alma vasca: cola XIX…INDICE y aviso final", () => {
  const almaBook = book(
    ["portada.xhtml", "cuerpo.xhtml", "aviso.xhtml"],
    [
      entry("Portada", "portada.xhtml"),
      entry("I LA INMENSIDAD", "cuerpo.xhtml#c1"),
      entry("XIX LA PREOCUPACIÓN", "cuerpo.xhtml#c19"),
      entry("INDICE", "cuerpo.xhtml#idx"),
    ],
  );

  it("INDICE tras el cuerpo es other y no cuenta en «N de M»", () => {
    const catalog = buildChapterCatalog(almaBook);
    const idx = catalog.targets.find((t) => t.label === "INDICE")!;
    expect(idx.kind).toBe("other");
    const first = catalog.targets.find((t) => t.label.startsWith("I "))!;
    expect(chapterOrdinal(catalog, first)?.total).toBe(2);
  });

  it("la sección final se etiqueta con el último rango que la cubre, no con XIX", () => {
    const catalog = buildChapterCatalog(almaBook);
    expect(targetAt(catalog.ranges, 2)?.label).toBe("INDICE");
  });

  it("el aviso final corto sin entrada en el índice es auxiliar; un capítulo con entrada o largo no", async () => {
    const html = (b: string) => new DOMParser().parseFromString(`<html><body>${b}</body></html>`, "text/html");
    const sec = (b: string, size = 800) => ({ size, createDocument: async () => html(b) });
    const long = "<p>" + "texto ".repeat(600) + "</p>";
    const bk = { sections: [sec(long, 9000), sec(long, 9000), sec("<p>Aviso de la editorial. BDeBooks.</p>")] };
    expect([...(await findAuxiliarySections(bk, new Set([0, 1])))]).toEqual([2]);
    expect([...(await findAuxiliarySections(bk, new Set([0, 1, 2])))]).toEqual([]);
    expect([...(await findAuxiliarySections(bk))]).toEqual([]);
    expect([...(await findAuxiliarySections({ sections: [sec(long, 9000), sec(long, 9000), sec(long, 9000)] }, new Set([0, 1])))]).toEqual([]);
  });

  it("un destino «other» nunca es encabezado colgado", () => {
    const catalog = buildChapterCatalog(almaBook);
    const idx = catalog.targets.find((t) => t.label === "INDICE")!;
    expect(isHangingTarget(idx, idx.sectionIndex, 0.95, undefined, 10)).toBe(false);
  });
});

describe("chapterClosedBy", () => {
  const range = (kind: ChapterRange["target"]["kind"], startSection: number, endSection: number): ChapterRange => ({
    target: { id: `${kind}${startSection}`, label: "x", href: "x", sectionIndex: startSection, depth: 0, kind },
    startSection,
    endSection,
  });
  const ranges = [range("preliminary", 0, 1), range("chapter", 1, 3), range("uncertain", 3, 4), range("other", 4, 5)];

  it("solo cierra al salir del tramo entero, también al final del libro", () => {
    expect(chapterClosedBy(ranges, 1, 2)).toBeNull();
    expect(chapterClosedBy(ranges, 2, 3)?.endSection).toBe(3);
    expect(chapterClosedBy(ranges, 3, Infinity)?.endSection).toBe(4);
  });

  it("la portada, el índice y las piezas que no son lectura no cuentan", () => {
    expect(chapterClosedBy(ranges, 0, 1)).toBeNull();
    expect(chapterClosedBy(ranges, 4, Infinity)).toBeNull();
    expect(chapterClosedBy([], 0, 1)).toBeNull();
  });
});
