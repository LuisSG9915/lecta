// Mapa de oraciones de la sección visible para «Leer en voz alta».
// Recorre los nodos de texto del contenedor, concatena su contenido
// con offsets absolutos y segmenta por oración con Intl.Segmenter —
// la misma unidad que usa la ficha de palabra (words.ts).
//
// Cada ítem guarda la ruta de su primer nodo de texto, sus offsets
// absolutos y una huella corta. El resaltado resuelve el rango justo
// antes de marcar (ttsMarks.ts): envolver texto en <mark> parte los
// nodos, así que ningún Range se materializa antes de tiempo.

import type { NodePath, SentenceLayoutItem } from "./ttsTypes";

// Fuera del texto hablable: scripts, estilos, lo oculto, los huecos
// de la tarjeta «Antes de leer» (portal dentro del contenedor) y las
// marcas TTS previas — un mapa reconstruido tras render_change debe
// encontrar el texto original, no los envoltorios.
const SKIP_SELECTOR =
  "script, style, [hidden], [aria-hidden='true'], .section-preview-slot, .paragraph-translation";

// Ruta de índices de childNodes desde `root` hasta `node` — la forma
// de volver a encontrarlo tras un re-render del contenedor.
export function nodePathOf(root: Node, node: Node): NodePath {
  const path: NodePath = [];
  let current: Node | null = node;
  while (current && current !== root) {
    const parent: Node | null = current.parentNode;
    if (!parent) break;
    path.unshift(Array.prototype.indexOf.call(parent.childNodes, current));
    current = parent;
  }
  return path;
}

export function nodeAtPath(root: Node, path: NodePath): Node | null {
  let current: Node | null = root;
  for (const index of path) {
    if (!current || index >= current.childNodes.length) return null;
    current = current.childNodes[index];
  }
  return current;
}

// Huella de identidad para re-anclar tras re-render: primeras letras
// normalizadas + cubeta de longitud. Solo compara — no describe el
// contenido ni viaja a eventos.
export const sentenceFingerprint = (text: string): string => {
  const head = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "")
    .slice(0, 12);
  return `${head}:${Math.floor(text.length / 16)}`;
};

type TextPiece = { node: Text; path: NodePath; start: number; end: number };

// Bloques que cierran oración: dos nodos de texto en bloques
// distintos llevan un «\n» en el flujo concatenado — sin él,
// «mundo.Segunda» quedaría pegada y el segmentador no cortaría.
// El separador no pertenece a ningún nodo: los tramos de `pieces`
// nunca lo cubren y las marcas no lo envuelven.
const BLOCK_SELECTOR =
  "p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, figcaption, pre, div, section, article";

// Un salto de línea dentro del párrafo es del archivo, no del texto: los EPUB
// de Gutenberg cortan a ~70 columnas y el segmentador cierra oración en «\n»,
// así que la voz paraba en cada renglón. Se cambia por un espacio, carácter a
// carácter para no mover offsets. El que sigue a un <br> (versos) sí separa.
const joinLines = (node: Text, value: string): string => {
  if (!/[\r\n]/.test(value) || node.parentElement?.closest("pre")) return value;
  const keep = node.previousSibling?.nodeName === "BR" ? (/^[\r\n]+/.exec(value)?.[0].length ?? 0) : 0;
  return value.slice(0, keep) + value.slice(keep).replace(/[\r\n]/g, " ");
};

// Nodos de texto en orden de documento con su tramo absoluto dentro
// del texto concatenado de la sección (incluye los «\n» insertados
// entre bloques — los tramos de `pieces` solo cubren texto real).
export function collectTextPieces(root: HTMLElement): {
  pieces: TextPiece[];
  text: string;
} {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(SKIP_SELECTOR)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  const pieces: TextPiece[] = [];
  const parts: string[] = [];
  let at = 0;
  let lastBlock: Element | null = null;
  let cursor = walker.nextNode();
  while (cursor) {
    const node = cursor as Text;
    const value = node.nodeValue ?? "";
    if (value.length) {
      const block = node.parentElement?.closest(BLOCK_SELECTOR) ?? null;
      if (pieces.length && block !== lastBlock) {
        parts.push("\n");
        at += 1;
      }
      pieces.push({
        node,
        path: nodePathOf(root, node),
        start: at,
        end: at + value.length,
      });
      parts.push(joinLines(node, value));
      at += value.length;
      lastBlock = block;
    }
    cursor = walker.nextNode();
  }
  return { pieces, text: parts.join("") };
}

// La voz descargada tiene un límite de tiempo por oración (kittenTtsEngine):
// una de 500 letras lo agotaba y se caía a la voz del dispositivo.
const MAX_SPOKEN_LENGTH = 240;

/** Parte una oración larga tras su última pausa que quepa o, sin pausas, entre palabras. */
function spokenParts(segment: string, index: number): { segment: string; index: number }[] {
  const out: { segment: string; index: number }[] = [];
  let rest = segment;
  let at = index;
  while (rest.trim().length > MAX_SPOKEN_LENGTH) {
    const head = rest.slice(0, MAX_SPOKEN_LENGTH);
    const cut =
      /^[\s\S]{60,}[;:]\s+/.exec(head)?.[0].length ??
      /^[\s\S]{60,}[,)—]\s+/.exec(head)?.[0].length ??
      /^[\s\S]+\s/.exec(head)?.[0].length ??
      MAX_SPOKEN_LENGTH;
    out.push({ segment: rest.slice(0, cut), index: at });
    rest = rest.slice(cut);
    at += cut;
  }
  out.push({ segment: rest, index: at });
  return out;
}

// ¿La oración trae algo que decir? Separadores sueltos («—», «…»)
// producen utterances vacías que terminan al instante y avanzarían
// el puntero sin sonar; se quedan fuera del mapa.
const hasSpeakable = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

// Oración donde se dejó de escuchar (landing guardado). Prueba el índice
// guardado, luego el texto dentro del bloque ancla y al final el texto en
// toda la sección. -1 si el mapa ya no la contiene.
export function sentenceIndexForLanding(
  items: SentenceLayoutItem[],
  landing: { sentenceIndex: number; paragraphText: string; anchor: string },
): number {
  const text = normalizeForMatch(landing.paragraphText);
  if (!text) return -1;
  const same = (i: number) => normalizeForMatch(items[i]?.text ?? "") === text;
  if (same(landing.sentenceIndex)) return landing.sentenceIndex;
  const target = normalizeForMatch(landing.anchor);
  if (target) {
    const inBlock = items.findIndex(
      (item, i) => same(i) && target.includes(normalizeForMatch(item.text).slice(0, 24)),
    );
    if (inBlock >= 0) return inBlock;
  }
  return items.findIndex((_, i) => same(i));
}

// Oración que contiene el punto `offset` del bloque `blockText` (p. ej.
// el inicio de una selección): la última cuyo arranque aparece en el bloque
// antes de ese punto; si ninguna arranca antes, la primera del bloque. Sin
// oraciones del bloque → -1. Compara el texto crudo (sin normalizar) para
// que los desplazamientos coincidan.
export function sentenceIndexAtBlockOffset(
  items: SentenceLayoutItem[],
  blockText: string,
  offset: number,
): number {
  let best = -1;
  let bestAt = -1;
  let first = -1;
  let firstAt = Infinity;
  items.forEach((item, index) => {
    const head = item.text.trim().slice(0, 24);
    if (head.length < 4) return;
    const at = blockText.indexOf(head);
    if (at < 0) return;
    if (at <= offset && at >= bestAt) {
      best = index;
      bestAt = at;
    }
    if (at < firstAt) {
      first = index;
      firstAt = at;
    }
  });
  return best >= 0 ? best : first;
}

// Construye el mapa de oraciones de la sección. Devuelve también el
// texto concatenado — el controlador lo usa para verificar huellas y
// para medir el arranque por posición.
const normalizeForMatch = (text: string) => text.replace(/\s+/g, " ").trim();

// Primera oración cuyo arranque aparece en `anchor` (texto del bloque
// visible más alto, estilo anchorAtViewTop). Sirve para arrancar la
// sesión donde el lector tiene la vista. Sin coincidencia → 0.
export function sentenceIndexForAnchor(
  items: SentenceLayoutItem[],
  anchor: string | null,
): number {
  if (!anchor) return 0;
  const target = normalizeForMatch(anchor);
  if (!target) return 0;
  const at = items.findIndex((item) => {
    const head = normalizeForMatch(item.text).slice(0, 24);
    return head.length >= 8 && target.includes(head);
  });
  return at >= 0 ? at : 0;
}

// Construye el mapa de oraciones de la sección. Devuelve también el
// texto concatenado — el controlador lo usa para verificar huellas y
// para medir el arranque por posición.
export function buildSentenceMap(
  root: HTMLElement,
  sectionIndex: number,
  language = "es",
): { items: SentenceLayoutItem[]; text: string } {
  const { pieces, text } = collectTextPieces(root);
  if (!pieces.length || !text.trim()) return { items: [], text };
  const segmenter = new Intl.Segmenter(language, { granularity: "sentence" });
  const items: SentenceLayoutItem[] = [];
  let sentenceIndex = 0;
  const parts = [...segmenter.segment(text)].flatMap((s) => spokenParts(s.segment, s.index));
  for (const part of parts) {
    const trimmed = part.segment.trim();
    if (!trimmed || !hasSpeakable(trimmed)) continue;
    const firstPiece = pieces.find(
      (piece) => piece.start <= part.index && part.index < piece.end,
    );
    items.push({
      sectionIndex,
      sentenceIndex: sentenceIndex++,
      nodePath: firstPiece?.path ?? [],
      start: part.index,
      end: part.index + part.segment.length,
      fingerprint: sentenceFingerprint(trimmed),
      text: trimmed,
    });
  }
  return { items, text };
}

/**
 * Índice de la oración con que empieza la vista: la que cruza su borde
 * superior o, si ninguna lo cruza, la primera que empieza dentro. -1 sin
 * geometría. `view` va en coordenadas de ventana: en páginas, la caja del
 * visor (las demás columnas quedan a los lados).
 */
export function firstVisibleSentence(
  items: readonly SentenceLayoutItem[],
  root: HTMLElement,
  view: { top: number; bottom: number; left: number; right: number },
): number {
  const { pieces } = collectTextPieces(root);
  // Las oraciones van en orden: el nodo se busca avanzando, sin recorrer todo
  // en cada una (hay libros de una sola sección).
  let p = 0;
  const rectAt = (at: number): DOMRect | undefined => {
    while (p < pieces.length && pieces[p].end <= at) p += 1;
    const piece = pieces[p];
    if (!piece || piece.start > at) return undefined;
    const range = document.createRange();
    range.setStart(piece.node, at - piece.start);
    range.setEnd(piece.node, at - piece.start + 1);
    return range.getClientRects?.()[0];
  };
  const isBefore = (r: DOMRect) =>
    r.right <= view.left || (r.left < view.right && r.bottom <= view.top + 1);

  for (const [index, item] of items.entries()) {
    // Su última letra decide: si ya quedó atrás, la oración entera también.
    const last = rectAt(item.start + item.text.length - 1);
    if (last && !isBefore(last)) return index;
  }
  return -1;
}
