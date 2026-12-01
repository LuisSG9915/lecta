// Etiquetas visibles del capítulo actual en libros donde una sección EPUB
// trae varios capítulos (Alma vasca: I–XVIII son anclas del índice dentro
// de un solo archivo). La sección sigue mandando en análisis, preparación
// y reproducción; lo que se muestra es el destino del índice donde está el
// lector (o la frase que suena).

import { chapterOrdinal, targetAt, type ChapterCatalog, type ChapterTarget } from "./chapters";
import { tocFragElements } from "./scroll-fragments";
import { countWords } from "./progress";

const sameSectionTargets = (catalog: ChapterCatalog, sectionIndex: number) =>
  catalog.targets.filter((t) => t.sectionIndex === sectionIndex);

/**
 * Destino del índice que contiene a `el` dentro de la sección pintada en
 * `root`: el último ancla (`data-frag-id`) que lo precede en orden
 * documental. Sin varios destinos en la sección, null (vale el del rango).
 * Va por orden documental, no por rects: en páginas las columnas rompen el
 * orden vertical.
 */
export function chapterTargetForElement(
  catalog: ChapterCatalog | null,
  sectionIndex: number,
  root: HTMLElement,
  el: Node,
): ChapterTarget | null {
  if (!catalog) return null;
  const targets = sameSectionTargets(catalog, sectionIndex);
  if (targets.length < 2) return null;
  const anchors = tocFragElements(
    root,
    targets.map((t) => t.fragment),
  );
  let found: ChapterTarget | null = null;
  for (const anchor of anchors) {
    const precedes =
      anchor === el ||
      anchor.contains(el) ||
      Boolean(anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!precedes) break;
    const id = anchor.getAttribute("data-frag-id");
    found = targets.find((t) => t.fragment === id) ?? found;
  }
  return found ?? targets[0];
}

/**
 * Palabras del tramo del capítulo `target` en la sección pintada: desde su
 * ancla (o el inicio) hasta el ancla siguiente de otro destino (o el
 * final). Sin varios destinos en la sección, la sección entera. null si el
 * ancla no está en el DOM.
 */
export function chapterWordsInSection(
  catalog: ChapterCatalog,
  target: ChapterTarget,
  root: HTMLElement,
): number | null {
  const targets = sameSectionTargets(catalog, target.sectionIndex);
  if (targets.length < 2) return countWords(root.textContent ?? "");
  const anchors = tocFragElements(
    root,
    targets.map((t) => t.fragment),
  );
  const start = target.fragment
    ? (anchors.find((a) => a.getAttribute("data-frag-id") === target.fragment) ?? null)
    : null;
  if (target.fragment && !start) return null;
  const end = anchors.find(
    (a) =>
      a !== start &&
      a.getAttribute("data-frag-id") !== target.fragment &&
      (!start || Boolean(start.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING)) &&
      !(start && a.contains(start)),
  );
  const doc = root.ownerDocument;
  const range = doc.createRange();
  if (start) range.setStartBefore(start);
  else range.setStart(root, 0);
  if (end) range.setEndBefore(end);
  else range.setEnd(root, root.childNodes.length);
  return countWords(range.toString());
}

/**
 * Texto de cada sección partido por los destinos del índice que caen en
 * ella, para que «Personajes» diga «desde XVII» y no la primera entrada.
 * `offsets` son posiciones en `text` (ordenadas o no); el tramo anterior al
 * primer ancla lleva `leadTitle`.
 */
export function splitTextByChapters(
  text: string,
  leadTitle: string,
  offsets: Array<{ title: string; offset: number }>,
): Array<{ title: string; text: string }> {
  const sorted = offsets
    .filter((o) => o.offset >= 0)
    .sort((a, b) => a.offset - b.offset);
  const pieces: Array<{ title: string; text: string }> = [];
  let start = 0;
  let title = leadTitle;
  for (const mark of sorted) {
    const at = Math.min(mark.offset, text.length);
    if (at > start) pieces.push({ title, text: text.slice(start, at) });
    start = Math.max(start, at);
    title = mark.title;
  }
  if (text.length > start) pieces.push({ title, text: text.slice(start) });
  return pieces.filter((p) => p.text.trim());
}

/**
 * Posición (en el texto aplanado con `\s+` → « ») donde empieza cada destino
 * con fragmento de la sección, buscando el ancla por id en el documento
 * crudo del EPUB. Los que no aparecen se omiten.
 */
export function chapterOffsetsInDocument(
  doc: Document,
  targets: ChapterTarget[],
): Array<{ title: string; offset: number }> {
  const body = doc.body ?? doc.documentElement;
  if (!body) return [];
  const out: Array<{ title: string; offset: number }> = [];
  for (const target of targets) {
    if (!target.fragment) continue;
    const el =
      doc.getElementById(target.fragment) ??
      Array.from(body.querySelectorAll("[name]")).find(
        (n) => n.getAttribute("name") === target.fragment,
      ) ??
      null;
    if (!el || !body.contains(el)) continue;
    const range = doc.createRange();
    range.setStart(body, 0);
    range.setEndBefore(el);
    out.push({ title: target.label, offset: range.toString().replace(/\s+/g, " ").length });
  }
  return out;
}

/** Destino que se muestra para el punto guardado de la sección `index`. */
export function displayedTargetAt(
  catalog: ChapterCatalog | null,
  current: ChapterTarget | null,
  sectionIndex: number,
): ChapterTarget | null {
  if (!catalog) return null;
  if (current) {
    const range = catalog.ranges.find((r) => r.target.id === current.id);
    if (range && range.startSection <= sectionIndex && sectionIndex < range.endSection) return current;
  }
  return targetAt(catalog.ranges, sectionIndex);
}

// «Capítulo N de M» de la estantería: se guarda aparte de la posición
// (que viaja al servidor) en el almacén local del dispositivo. Solo vale
// mientras coincidan sección y ancla con la posición guardada; una
// posición de otro dispositivo cae al conteo por secciones.
export type StoredChapterPlace = {
  sectionIndex: number;
  anchor?: string;
  n: number;
  total: number;
};

const PLACE_PREFIX = "lecta:chapter_place:";

export function saveChapterPlace(
  bookHash: string,
  catalog: ChapterCatalog | null,
  current: ChapterTarget | null,
  sectionIndex: number,
  anchor: string | undefined,
): void {
  if (!bookHash) return;
  const ord = chapterOrdinal(catalog, displayedTargetAt(catalog, current, sectionIndex));
  try {
    if (typeof localStorage === "undefined") return;
    if (!ord) {
      localStorage.removeItem(`${PLACE_PREFIX}${bookHash}`);
      return;
    }
    const place: StoredChapterPlace = { sectionIndex, anchor, n: ord.n, total: ord.total };
    localStorage.setItem(`${PLACE_PREFIX}${bookHash}`, JSON.stringify(place));
  } catch {
    // Almacenamiento bloqueado: la estantería cuenta secciones.
  }
}

export function loadChapterPlace(bookHash: string): StoredChapterPlace | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(`${PLACE_PREFIX}${bookHash}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredChapterPlace;
    return typeof parsed?.n === "number" && typeof parsed.total === "number" ? parsed : null;
  } catch {
    return null;
  }
}

/** «Capítulo N de M» para la estantería; null sin datos. */
export function chapterPlaceText(
  bookHash: string,
  position: { sectionIndex: number; anchor?: string } | undefined,
  sectionCount: number | undefined,
): string | null {
  if (!position) return null;
  const place = loadChapterPlace(bookHash);
  if (
    place &&
    place.sectionIndex === position.sectionIndex &&
    (place.anchor ?? "") === (position.anchor ?? "")
  )
    return `Capítulo ${place.n} de ${place.total}`;
  return sectionCount ? `Capítulo ${position.sectionIndex + 1} de ${sectionCount}` : null;
}
