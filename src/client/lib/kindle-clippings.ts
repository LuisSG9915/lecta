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

const locationRange = (meta: string): [number, number] | null => {
  const match = /(?:location|loc\.|posici[oó]n|ubicaci[oó]n)\s+(\d+)(?:\s*-\s*(\d+))?/i.exec(meta);
  if (!match) return null;
  const start = Number(match[1]);
  return [start, match[2] ? Number(match[2]) : start];
};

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
  const clippings: (KindleClipping & { range: [number, number] | null })[] = [];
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
    if (kind === "note") {
      const at = range?.[0];
      for (let i = clippings.length - 1; i >= 0; i -= 1) {
        const target = clippings[i];
        if (target.title !== title) continue;
        if (at === undefined || !target.range || (at >= target.range[0] && at <= target.range[1])) {
          target.note = target.note ? `${target.note} ${text}` : text;
          break;
        }
      }
      continue;
    }
    const key = `${title}\u0000${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clippings.push({ title, author, text, location: range?.[0], range });
  }
  return clippings.map(({ range: _range, ...clip }) => clip);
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
