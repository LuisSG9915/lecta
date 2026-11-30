import { sanitizeSectionDocument } from "./sanitize";
import { normalizeBlockText } from "./reading-location";

// Búsqueda dentro del libro. Compara con acentos y mayúsculas
// plegados («Era» encuentra «era», «corazon» encuentra «corazón»)
// pero conserva un mapa al texto original para mostrar el contexto
// tal como aparece impreso.

export type SearchSection = { createDocument: () => Promise<Document> };
// `target.fragment`: ancla del índice dentro de la sección (TocRow la trae).
export type SearchTocRow = { index: number; label: string; target?: { fragment?: string } };

export type SearchHit = {
  sectionIndex: number;
  label: string;
  before: string;
  match: string;
  after: string;
  // Fragmento del texto original en el punto del hallazgo: sirve para
  // reubicarlo en la sección renderizada (scrollToSnippet).
  anchor: string;
};

const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, figure, pre, td";
const CONTEXT_LEN = 60;
const ANCHOR_LEN = 80;

// Plegado: cada carácter se descompone (NFD), se le quitan marcas
// diacríticas y pasa a minúscula. map[i] es el índice del carácter
// original que produjo folded[i], para rebanar el texto impreso.
export function foldWithMap(text: string): { folded: string; map: number[] } {
  const folded: string[] = [];
  const map: number[] = [];
  let i = 0;
  for (const char of text) {
    const decomposed = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (const out of decomposed) {
      folded.push(out);
      map.push(i);
    }
    i += char.length;
  }
  return { folded: folded.join(""), map };
}

const foldQuery = (query: string) => foldWithMap(normalizeBlockText(query)).folded;

const excerpt = (text: string, start: number, end: number) => {
  const cutBefore = start - CONTEXT_LEN > 0;
  const cutAfter = end + CONTEXT_LEN < text.length;
  const before = text.slice(Math.max(0, start - CONTEXT_LEN), start);
  const match = text.slice(start, end);
  const after = text.slice(end, Math.min(text.length, end + CONTEXT_LEN));
  return {
    before: (cutBefore ? "…" : "") + before.trimStart(),
    match,
    after: after.trimEnd() + (cutAfter ? "…" : ""),
  };
};

// Recorre las secciones una a una y va entregando hallazgos. Se puede
// cancelar con la señal o simplemente dejando de iterar; entre sección
// y sección cede el hilo para no congelar la lectura.
function chapterMarks(
  root: ParentNode,
  rows: SearchTocRow[],
): { el: Element; label: string }[] {
  if (rows.length < 2) return [];
  const byFrag = new Map<string, Element>();
  for (const el of root.querySelectorAll("[data-frag-id]")) {
    const id = el.getAttribute("data-frag-id");
    if (id && !byFrag.has(id)) byFrag.set(id, el);
  }
  const marks: { el: Element; label: string }[] = [];
  for (const row of rows) {
    const el = row.target?.fragment ? byFrag.get(row.target.fragment) : undefined;
    if (el) marks.push({ el, label: row.label });
  }
  return marks.sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

// ¿El ancla ya quedó atrás al llegar a este bloque? (o está dentro de él)
function reaches(mark: Element, block: Element): boolean {
  return (
    mark === block ||
    Boolean(
      mark.compareDocumentPosition(block) &
        (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINS),
    )
  );
}

export async function* searchBookSections(
  sections: SearchSection[],
  toc: SearchTocRow[],
  query: string,
  options: { signal?: AbortSignal; limit?: number } = {},
): AsyncGenerator<SearchHit> {
  const needle = foldQuery(query);
  if (needle.length < 2) return;
  const limit = options.limit ?? 100;
  let found = 0;

  for (let index = 0; index < sections.length; index += 1) {
    if (options.signal?.aborted || found >= limit) return;
    let sanitized;
    try {
      sanitized = sanitizeSectionDocument(await sections[index].createDocument());
    } catch {
      continue; // una sección ilegible no frena la búsqueda
    }
    // Un libro de una sola sección (Gutenberg) tiene todos sus capítulos
    // dentro: cada resultado lleva la última entrada del índice que lo
    // precede, no la primera de la sección.
    const rows = toc.filter((row) => row.index === index);
    let label = rows[0]?.label ?? `Sección ${index + 1}`;
    const marks = chapterMarks(sanitized, rows);
    let nextMark = 0;

    for (const block of sanitized.querySelectorAll(BLOCK_SELECTOR)) {
      if (options.signal?.aborted || found >= limit) return;
      while (nextMark < marks.length && reaches(marks[nextMark].el, block)) {
        label = marks[nextMark].label;
        nextMark += 1;
      }
      const printed = normalizeBlockText(block.textContent ?? "");
      if (!printed) continue;
      const { folded, map } = foldWithMap(printed);

      let at = folded.indexOf(needle);
      while (at !== -1) {
        const start = map[at];
        const lastFolded = at + needle.length - 1;
        const end = map[lastFolded] + 1;
        const { before, match, after } = excerpt(printed, start, end);
        found += 1;
        yield {
          sectionIndex: index,
          label,
          before,
          match,
          after,
          anchor: printed.slice(start, start + ANCHOR_LEN),
        };
        if (found >= limit) return;
        at = folded.indexOf(needle, at + 1);
      }
    }
    // Ceder el hilo entre secciones: el análisis nunca compite con la lectura.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

export type SpoilerFreeMention = {
  sectionIndex: number;
  chapterLabel: string;
  sentence: string;
  paragraphIndex?: number;
};

export type SpoilerFreeEntitySummary = {
  query: string;
  firstMention: SpoilerFreeMention | null;
  recentMentions: SpoilerFreeMention[];
  totalMentionsSoFar: number;
  excerptsSoFar: string[];
};

/**
 * Búsqueda de personajes o entidades sin spoilers:
 * Busca estrictamente desde el inicio de la obra hasta el capítulo actual
 * (currentSectionIndex) y bloque opcional (currentBlockIndex).
 * NUNCA inspecciona secciones ni párrafos posteriores al avance del lector.
 */
export async function searchBookSpoilerFree(
  sections: SearchSection[],
  toc: SearchTocRow[],
  query: string,
  currentSectionIndex: number,
  currentBlockIndex?: number,
  options: { signal?: AbortSignal } = {},
): Promise<SpoilerFreeEntitySummary> {
  const needle = foldQuery(query);
  const result: SpoilerFreeEntitySummary = {
    query,
    firstMention: null,
    recentMentions: [],
    totalMentionsSoFar: 0,
    excerptsSoFar: [],
  };

  if (needle.length < 2 || sections.length === 0) return result;

  const maxSec = Math.min(Math.max(0, currentSectionIndex), sections.length - 1);
  const allMentions: SpoilerFreeMention[] = [];
  const excerptsSet = new Set<string>();

  for (let index = 0; index <= maxSec; index += 1) {
    if (options.signal?.aborted) break;
    let sanitized: HTMLDivElement;
    try {
      sanitized = sanitizeSectionDocument(await sections[index].createDocument());
    } catch {
      continue;
    }

    const chapterLabel =
      toc.find((row) => row.index === index)?.label ?? `Capítulo ${index + 1}`;

    const blocks = Array.from(sanitized.querySelectorAll(BLOCK_SELECTOR));
    const blockLimit =
      index === maxSec && typeof currentBlockIndex === "number" && currentBlockIndex >= 0
        ? Math.min(blocks.length, currentBlockIndex + 1)
        : blocks.length;

    for (let bIdx = 0; bIdx < blockLimit; bIdx += 1) {
      if (options.signal?.aborted) break;
      const printed = normalizeBlockText(blocks[bIdx].textContent ?? "");
      if (!printed) continue;
      const { folded, map } = foldWithMap(printed);

      let at = folded.indexOf(needle);
      while (at !== -1) {
        const start = map[at];
        const lastFolded = at + needle.length - 1;
        const end = map[lastFolded] + 1;
        const { before, match, after } = excerpt(printed, start, end);
        const sentence = `${before}${match}${after}`.trim();

        const mention: SpoilerFreeMention = {
          sectionIndex: index,
          chapterLabel,
          sentence,
          paragraphIndex: bIdx,
        };

        allMentions.push(mention);
        if (excerptsSet.size < 6 && sentence.length >= 15) {
          excerptsSet.add(sentence);
        }

        at = folded.indexOf(needle, at + 1);
      }
    }
  }

  result.totalMentionsSoFar = allMentions.length;
  result.firstMention = allMentions.length > 0 ? allMentions[0] : null;
  result.recentMentions = allMentions.slice(-3);
  result.excerptsSoFar = Array.from(excerptsSet);

  return result;
}

export interface SearchBookMentionsParams {
  bookId?: string;
  query: string;
  maxChapterIndex?: number;
  sections?: SearchSection[];
  toc?: SearchTocRow[];
  signal?: AbortSignal;
}

export interface BookMentionItem {
  sectionIndex: number;
  chapterLabel: string;
  shortContextSnippet: string;
}

const bookSectionsRegistry = new Map<string, { sections: SearchSection[]; toc: SearchTocRow[] }>();

export function registerBookSections(
  bookId: string,
  sections: SearchSection[],
  toc: SearchTocRow[] = [],
): void {
  bookSectionsRegistry.set(bookId, { sections, toc });
}

export function unregisterBookSections(bookId: string): void {
  bookSectionsRegistry.delete(bookId);
}

/**
 * Busca menciones de un término o personaje exclusivamente en capítulos anteriores o hasta maxChapterIndex.
 * Regla inquebrantable anti-spoilers: jamás accede a capítulos o secciones posteriores.
 */
export async function searchBookMentions(
  params: SearchBookMentionsParams,
): Promise<BookMentionItem[]> {
  const { bookId, query, maxChapterIndex } = params;
  const registered = bookId ? bookSectionsRegistry.get(bookId) : undefined;
  const sections = params.sections ?? registered?.sections ?? [];
  const toc = params.toc ?? registered?.toc ?? [];

  if (!sections.length || maxChapterIndex === undefined || maxChapterIndex < 0) {
    return [];
  }

  const safeMax = Math.min(maxChapterIndex, sections.length - 1);
  if (safeMax < 0) return [];

  const summary = await searchBookSpoilerFree(
    sections,
    toc,
    query,
    safeMax,
    undefined,
    { signal: params.signal },
  );

  return summary.recentMentions.map((m) => ({
    sectionIndex: m.sectionIndex,
    chapterLabel: m.chapterLabel,
    shortContextSnippet: m.sentence,
  }));
}


