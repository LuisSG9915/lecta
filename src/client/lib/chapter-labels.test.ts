import { beforeEach, describe, expect, it } from "vitest";
import type { ChapterCatalog, ChapterTarget } from "./chapters";
import {
  chapterOffsetsInDocument,
  chapterPlaceText,
  chapterTargetForElement,
  chapterWordsInSection,
  saveChapterPlace,
  splitTextByChapters,
} from "./chapter-labels";
import { resumeStatusText } from "./chapter-place";

// Alma vasca: una sola sección con la entrada «ALMA VASCA» y los capítulos
// como anclas dentro de ella.
const t = (id: string, label: string, fragment?: string): ChapterTarget => ({
  id,
  label,
  href: fragment ? `s.xhtml#${fragment}` : "s.xhtml",
  sectionIndex: 0,
  fragment,
  depth: 0,
  kind: "chapter",
});
const TARGETS = [t("s", "ALMA VASCA"), t("s#i", "I", "i"), t("s#xvii", "XVII", "xvii")];
const CATALOG: ChapterCatalog = {
  targets: TARGETS,
  ranges: TARGETS.map((target) => ({ target, startSection: 0, endSection: 1 })),
};

const root = () => {
  const el = document.createElement("div");
  el.innerHTML =
    '<h1>ALMA VASCA</h1><p>Prólogo breve.</p>' +
    '<h2 data-frag-id="i">I</h2>\n<p>uno dos tres cuatro</p>\n' +
    '<h2 data-frag-id="xvii">XVII</h2>\n<p id="last">cinco seis</p>';
  document.body.append(el);
  return el;
};

describe("chapterTargetForElement", () => {
  it("da el capítulo cuyo ancla precede a la oración, no la primera entrada", () => {
    const r = root();
    expect(chapterTargetForElement(CATALOG, 0, r, r.querySelector("#last")!)?.label).toBe("XVII");
    expect(chapterTargetForElement(CATALOG, 0, r, r.querySelectorAll("p")[1])?.label).toBe("I");
    expect(chapterTargetForElement(CATALOG, 0, r, r.querySelector("p")!)?.label).toBe("ALMA VASCA");
  });

  it("sin varios destinos en la sección no decide (vale el del rango)", () => {
    const r = root();
    expect(chapterTargetForElement(CATALOG, 1, r, r.querySelector("#last")!)).toBeNull();
  });
});

describe("chapterWordsInSection", () => {
  it("cuenta solo el tramo del capítulo", () => {
    const r = root();
    expect(chapterWordsInSection(CATALOG, TARGETS[1], r)).toBe(5); // «I» + 4
    expect(chapterWordsInSection(CATALOG, TARGETS[2], r)).toBe(3); // «XVII» + 2
  });
});

describe("cast por capítulos", () => {
  it("parte el texto de la sección en sus capítulos", () => {
    const doc = document.implementation.createHTMLDocument("");
    doc.body.innerHTML = '<p>Juan llega.</p><h2 id="xvii">XVII</h2><p>Pedro   sale.</p>';
    const offsets = chapterOffsetsInDocument(doc, TARGETS);
    const flat = (doc.body.textContent ?? "").replace(/\s+/g, " ");
    expect(splitTextByChapters(flat, "ALMA VASCA", offsets)).toEqual([
      { title: "ALMA VASCA", text: "Juan llega." },
      { title: "XVII", text: "XVIIPedro sale." },
    ]);
  });
});

describe("chapterPlaceText", () => {
  beforeEach(() => localStorage.clear());

  it("usa el ordinal del índice si la posición coincide", () => {
    saveChapterPlace("h", CATALOG, TARGETS[2], 0, "cinco");
    expect(chapterPlaceText("h", { sectionIndex: 0, anchor: "cinco" }, 30)).toBe("Capítulo 3 de 3");
  });

  it("cae a secciones si la posición vino de otro sitio", () => {
    saveChapterPlace("h", CATALOG, TARGETS[2], 0, "cinco");
    expect(chapterPlaceText("h", { sectionIndex: 0, anchor: "otro" }, 30)).toBe("Capítulo 1 de 30");
  });
});

describe("arranque de la estantería", () => {
  it("Shelf toma «Capítulo N de M» de chapter-place, que no arrastra chapters.ts", async () => {
    const fs = await import("node:fs");
    const shelf = fs.readFileSync(`${process.cwd()}/src/client/components/Shelf.tsx`, "utf8");
    expect(shelf).not.toMatch(/^import[^\n]*lib\/chapter-labels"/m);
    const place = fs.readFileSync(`${process.cwd()}/src/client/lib/chapter-place.ts`, "utf8");
    expect(place).not.toMatch(/^import /m);
  });
});

describe("resumeStatusText", () => {
  beforeEach(() => localStorage.clear());

  it("al reabrir nombra el capítulo del índice, no la sección EPUB", () => {
    saveChapterPlace("h", CATALOG, TARGETS[1], 0, "uno");
    expect(resumeStatusText("h", { sectionIndex: 0, anchor: "uno" })).toBe("Volviste al capítulo 2 de 3.");
  });

  it("sin capítulo guardado cuenta secciones", () => {
    expect(resumeStatusText("h", { sectionIndex: 1, anchor: "uno" })).toBe("Volviste al capítulo 2.");
  });
});
