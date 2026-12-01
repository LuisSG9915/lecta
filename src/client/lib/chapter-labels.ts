// Etiquetas visibles del capítulo actual en libros donde una sección EPUB
// trae varios capítulos (Alma vasca: I–XVIII son anclas del índice dentro
// de un solo archivo). La sección sigue mandando en análisis, preparación
// y reproducción; lo que se muestra es el destino del índice donde está el
// lector (o la frase que suena).

import {
  chapterOrdinal,
  normalizeLabel,
  targetAt,
  type ChapterCatalog,
  type ChapterTarget,
} from "./chapters";
import { tocFragElements } from "./scroll-fragments";
import { countWords } from "./progress";
import { CHAPTER_PLACE_PREFIX, type StoredChapterPlace } from "./chapter-place";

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

// Tramos que «Personajes» nunca lee: índice, créditos y colofón. En Alma
// vasca la página de créditos daba «Conde Peñalver» (la calle de la
// editorial) y el índice final repetía todos los títulos.
const CAST_SKIP_LABELS = new Set([
  "indice",
  "indice de contenido",
  "index",
  "contents",
  "table of contents",
  "tabla de contenidos",
  "contenido",
  "sumario",
  "colofon",
  "colophon",
  "creditos",
  "credits",
  "copyright",
  "legal",
]);

/**
 * ¿«Personajes» salta este tramo? Los preliminares (secciones y tramos
 * antes del primer capítulo real del índice: portada, créditos) y las
 * entradas de índice o colofón. `title` es la etiqueta del tramo dentro de
 * la sección (la de `splitTextByChapters`); sin ella decide solo la sección.
 * Sin capítulo real en el índice no salta nada por posición.
 */
export function castSkipsPiece(
  catalog: ChapterCatalog | null,
  sectionIndex: number,
  title?: string,
): boolean {
  if (!catalog?.targets.length) return false;
  if (title && CAST_SKIP_LABELS.has(normalizeLabel(title))) return true;
  const bodyAt = catalog.targets.findIndex((t) => t.kind === "chapter");
  if (bodyAt < 0) return false;
  const body = catalog.targets[bodyAt];
  if (sectionIndex !== body.sectionIndex) return sectionIndex < body.sectionIndex;
  if (title === undefined) return false;
  const at = catalog.targets.findIndex((t) => t.sectionIndex === sectionIndex && t.label === title);
  return at >= 0 && at < bodyAt;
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

export { chapterPlaceText, loadChapterPlace, type StoredChapterPlace } from "./chapter-place";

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
      localStorage.removeItem(`${CHAPTER_PLACE_PREFIX}${bookHash}`);
      return;
    }
    const place: StoredChapterPlace = { sectionIndex, anchor, n: ord.n, total: ord.total };
    localStorage.setItem(`${CHAPTER_PLACE_PREFIX}${bookHash}`, JSON.stringify(place));
  } catch {
    // Almacenamiento bloqueado: la estantería cuenta secciones.
  }
}
