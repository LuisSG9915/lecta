// Importador de `documents/My Clippings.txt` del Kindle. El archivo se lee en
// el navegador y nunca sale del dispositivo: solo viajan las citas que se
// guardan como pasajes del Cuaderno (igual que las subrayadas en Lecta).

import { normalizeSearchText } from "./search-text";

export type KindleClipping = {
  title: string;
  author?: string;
  text: string;
  note?: string;
  /** Primera posición del subrayado en el Kindle, si viene. */
  location?: number;
};

const SEPARATOR = /^=+\s*$/m;

const kindOf = (meta: string): "highlight" | "note" | "bookmark" | null => {
  const m = meta.toLowerCase();
  if (/\b(highlight|subrayado|resaltado)\b/.test(m)) return "highlight";
  if (/\b(note|nota)\b/.test(m)) return "note";
  if (/\b(bookmark|marcador)\b/.test(m)) return "bookmark";
  return null;
};

const parseIntClean = (raw: string): number => Number(raw.replace(/[,.]/g, ""));

const locationRange = (meta: string): [number, number] | null => {
  const match =
    /(?:location|loc\.|pos\.|posici[oó]n|ubicaci[oó]n)\s+(\d[\d,.]*)(?:\s*-\s*(\d[\d,.]*))?/i.exec(
      meta,
    );
  if (!match) return null;
  const startDigits = match[1].replace(/[,.]/g, "");
  const start = Number(startDigits);
  if (!match[2]) return [start, start];
  const endDigits = match[2].replace(/[,.]/g, "");
  let end = Number(endDigits);
  // Kindles viejos (3/4/5) abrevian rangos: "Loc. 1234-38" -> [1234, 1238]
  if (end < start && endDigits.length < startDigits.length) {
    end = Number(startDigits.slice(0, startDigits.length - endDigits.length) + endDigits);
  }
  return [start, Math.max(start, end)];
};

const pageNumber = (meta: string): number | null => {
  const match = /(?:page|p[aá]gina|p[aá]g\.)\s+(\d[\d,.]*)/i.exec(meta);
  return match ? parseIntClean(match[1]) : null;
};

const rangesOverlap = (a: [number, number], b: [number, number]): boolean =>
  a[0] <= b[1] && b[0] <= a[1];

const splitTitle = (line: string): { title: string; author?: string } => {
  const clean = line.replace(/^\uFEFF/, "").trim();
  const match = /^(.*)\(([^()]*)\)\s*$/.exec(clean);
  if (match && match[1].trim()) return { title: match[1].trim(), author: match[2].trim() || undefined };
  return { title: clean };
};

/**
 * Lee el contenido de My Clippings.txt. Devuelve subrayados (con su nota si el
 * Kindle la guardó en la misma posición) sin repetidos: el Kindle anexa una
 * entrada nueva cada vez que se edita un subrayado.
 */
export function parseKindleClippings(raw: string): KindleClipping[] {
  const clippings: (KindleClipping & { range: [number, number] | null; page: number | null })[] = [];
  const seen = new Set<string>();
  for (const chunk of raw.replace(/\r\n?/g, "\n").split(SEPARATOR)) {
    const lines = chunk.split("\n").map((line) => line.trim());
    while (lines.length && !lines[0]) lines.shift();
    if (lines.length < 2) continue;
    const { title, author } = splitTitle(lines[0]);
    const meta = lines[1];
    const kind = kindOf(meta);
    const text = lines.slice(2).join(" ").replace(/\s+/g, " ").trim();
    if (!title || !text || kind === "bookmark" || kind === null) continue;
    const range = locationRange(meta);
    const page = pageNumber(meta);
    if (kind === "note") {
      const at = range?.[0];
      for (let i = clippings.length - 1; i >= 0; i -= 1) {
        const target = clippings[i];
        if (target.title !== title) continue;
        const matchesRange =
          at !== undefined && target.range !== null && at >= target.range[0] && at <= target.range[1];
        const matchesPage =
          at === undefined && page !== null && target.page !== null && target.page === page;
        const neitherLocated =
          at === undefined && page === null && target.range === null && target.page === null;
        if (matchesRange || matchesPage || neitherLocated) {
          target.note = target.note ? `${target.note} ${text}` : text;
          break;
        }
      }
      continue;
    }
    const key = `${title}\u0000${text}`;
    if (seen.has(key)) continue;

    // Si es una edición de un subrayado previo en el mismo rango, reemplazarlo
    if (range) {
      let replaced = false;
      for (let i = clippings.length - 1; i >= 0; i -= 1) {
        const prev = clippings[i];
        if (prev.title !== title || !prev.range || !rangesOverlap(prev.range, range)) continue;
        if (text.includes(prev.text) || prev.text.includes(text)) {
          seen.delete(`${title}\u0000${prev.text}`);
          prev.text = text;
          prev.range = range;
          prev.location = range[0];
          seen.add(key);
          replaced = true;
          break;
        }
      }
      if (replaced) continue;
    }

    seen.add(key);
    clippings.push({ title, author, text, location: range?.[0], range, page });
  }
  return clippings.map(({ range: _range, page: _page, ...clip }) => clip);
}

// «El nombre del viento: Crónica del asesino de reyes (Spanish Edition)» y
// «El nombre del viento» son el mismo libro para el cotejo.
export function normalizeBookTitle(title: string): string {
  return normalizeSearchText(
    title
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .split(/[:—–]| - /)[0],
  )
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Id estable por libro y texto: reimportar el mismo archivo no duplica. */
export function clippingId(bookHash: string, text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const input = `${bookHash}\u0000${text}`;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `kc_${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export type ClippingPassage = {
  id: string;
  bookHash: string;
  kind: "passage";
  sectionIndex: number;
  anchor: string;
  text: string;
  note?: string;
  color: "amber";
};

export type ClippingImportPlan = {
  passages: ClippingPassage[];
  /** Libros de la Biblioteca que reciben citas. */
  matchedBooks: number;
  /** Citas de libros que no están en la Biblioteca (no se importan). */
  unmatched: number;
  unmatchedBooks: number;
  /** Ya estaban en el Cuaderno (o se borraron antes). */
  duplicates: number;
};

/**
 * Coteja cada cita con la Biblioteca por título y arma los pasajes nuevos.
 * Sin capítulo conocido, la cita queda en la sección 0: «Abrir en el libro»
 * busca su texto ahí. `existingIds` incluye las borradas para que reimportar
 * no resucite una cita que el lector quitó.
 */
export function planClippingImport(
  clippings: KindleClipping[],
  books: { hash: string; title?: string; name?: string }[],
  existingIds: ReadonlySet<string>,
): ClippingImportPlan {
  const byTitle = new Map<string, string>();
  for (const book of books) {
    const key = normalizeBookTitle(book.title || book.name || "");
    if (key && !byTitle.has(key)) byTitle.set(key, book.hash);
  }
  const passages: ClippingPassage[] = [];
  const matched = new Set<string>();
  const missing = new Set<string>();
  let unmatched = 0;
  let duplicates = 0;
  for (const clip of clippings) {
    const key = normalizeBookTitle(clip.title);
    const bookHash = byTitle.get(key);
    if (!bookHash) {
      unmatched += 1;
      missing.add(key);
      continue;
    }
    const text = clip.text.slice(0, 3000);
    const id = clippingId(bookHash, text);
    if (existingIds.has(id)) {
      duplicates += 1;
      continue;
    }
    matched.add(bookHash);
    passages.push({
      id,
      bookHash,
      kind: "passage",
      sectionIndex: 0,
      anchor: text.slice(0, 80),
      text,
      note: clip.note ? clip.note.slice(0, 1000) : undefined,
      color: "amber",
    });
  }
  return {
    passages,
    matchedBooks: matched.size,
    unmatched,
    unmatchedBooks: missing.size,
    duplicates,
  };
}
