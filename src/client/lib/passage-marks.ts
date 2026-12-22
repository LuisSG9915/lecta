import type { SavedAnnotation } from "./idb";
import { foldWithMap } from "./book-search";
import { caretAtPoint, textBlockOf } from "./words";

// Marca los pasajes guardados dentro del texto del libro. Preferida:
// CSS Custom Highlight API (no toca el DOM, así no rompe las marcas
// de vocabulario). Alternativa controlada: envolver nodos de texto
// con <mark class="saved-passage">, sin tocar el interior de las
// marcas de palabras (guardadas o predichas) ni la tarjeta
// «Antes de leer».

const PASSAGE_CLASS = "saved-passage";
const HIGHLIGHT_NAME = "lecta-passage";

// Mapa compacto: para cada carácter plegado, el nodo (índice en `nodes`) y el offset.
type NodeMap = { nodes: Text[]; nodeIdx: number[]; offsets: number[] };
type FoldedContainer = { folded: string; map: NodeMap };

/** Solo para pruebas: cuántas veces se pliega un contenedor. */
export const passageFoldStats = { folds: 0 };

// Texto plegado de todo el contenedor con mapa a (nodo, offset).
// Los nodos se concatenan sin separador — como hace textContent — así
// un pasaje que cruza <em>/<strong> o hasta dos párrafos se encuentra.
function foldContainer(root: HTMLElement): FoldedContainer {
  passageFoldStats.folds += 1;
  // La traducción por párrafo no es texto del libro: un pasaje que cruza dos
  // párrafos se sigue encontrando con ella abierta en medio.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(".paragraph-translation")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);

  const folded: string[] = [];
  const map: NodeMap = { nodes, nodeIdx: [], offsets: [] };
  let lastWasSpace = false;
  for (const [index, node] of nodes.entries()) {
    const data = node.nodeValue ?? "";
    for (let i = 0; i < data.length; i += 1) {
      const code = data.charCodeAt(i);
      if (code < 128) {
        // Atajo ASCII: sin normalize ni regex (NFD y \p{M} no cambian nada).
        const isSpace = code === 32 || (code >= 9 && code <= 13);
        if (isSpace && lastWasSpace) continue;
        folded.push(
          isSpace ? " " : code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : data[i],
        );
        map.nodeIdx.push(index);
        map.offsets.push(i);
        lastWasSpace = isSpace;
        continue;
      }
      const decomposed = data[i].normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      for (const char of decomposed) {
        const isSpace = /\s/.test(char);
        if (isSpace && lastWasSpace) continue;
        folded.push(isSpace ? " " : char);
        map.nodeIdx.push(index);
        map.offsets.push(i);
        lastWasSpace = isSpace;
      }
    }
    // Entre bloques no hay espacio implícito en textContent, pero un
    // salto de párrafo sí separa palabras al seleccionar: lo agregamos.
    // Solo al cambiar de bloque: el final de un <em>, una marca o un
    // span biónico no separa nada («quimera,» / «qui|mera»).
    const next = nodes[index + 1];
    const block = textBlockOf(node);
    const nextBlock = next ? textBlockOf(next) : null;
    const boundary = !next || (block || nextBlock ? block !== nextBlock : node.nextSibling === null);
    if (boundary && !lastWasSpace) {
      folded.push(" ");
      map.nodeIdx.push(index);
      map.offsets.push(data.length);
      lastWasSpace = true;
    }
  }
  return { folded: folded.join(""), map };
}

const foldNeedle = (text: string) => {
  const { folded } = foldWithMap(text.replace(/\s+/g, " ").trim());
  return folded;
};

// Construye el rango del pasaje dentro del contenedor. Primero busca
// el texto completo; si no aparece, intenta con el inicio y el final
// del fragmento por separado (el usuario pudo seleccionar a mitad de
// palabra o el EPUB variantes de espaciado).
export function findPassageRange(
  container: HTMLElement,
  /** `head`: el rango cubre solo ese comienzo del texto. */
  passage: Pick<SavedAnnotation, "text"> & { head?: string },
  /** Plegado ya hecho del mismo contenedor (el DOM de texto no debe haber cambiado). */
  precomputed?: FoldedContainer,
): Range | null {
  const text = passage.text?.trim();
  if (!text) return null;
  const { folded, map } = precomputed ?? foldContainer(container);
  const needle = foldNeedle(text);

  let at = needle ? folded.indexOf(needle) : -1;
  let end = at === -1 ? -1 : at + needle.length;

  if (at === -1 && text.length > 80) {
    // Plan B: ubicar cabeza y cola del fragmento por separado.
    const head = foldNeedle(text.slice(0, 40));
    const tail = foldNeedle(text.slice(-40));
    const start = head ? folded.indexOf(head) : -1;
    const tailAt = tail ? folded.indexOf(tail, Math.max(0, start)) : -1;
    if (start !== -1 && tailAt !== -1) {
      at = start;
      end = tailAt + tail.length;
    }
  }
  if (at !== -1 && passage.head) end = at + foldNeedle(passage.head).length;
  if (at === -1 || end <= at) return null;

  if (at >= map.offsets.length || end - 1 >= map.offsets.length) return null;
  const range = document.createRange();
  range.setStart(map.nodes[map.nodeIdx[at]], map.offsets[at]);
  range.setEnd(map.nodes[map.nodeIdx[end - 1]], map.offsets[end - 1] + 1);
  return range;
}

const SEARCH_HIGHLIGHT_NAME = "lecta-search-hit";
const SEARCH_HIT_MS = 6_000;
type SearchTarget = { container: HTMLElement; snippet: string; match: string };
let searchTarget: SearchTarget | null = null;
let searchTimer: ReturnType<typeof setTimeout> | undefined;

const paintSearchHit = (): Range | null => {
  if (!searchTarget) return null;
  const { container, snippet, match } = searchTarget;
  const range = findPassageRange(container, { text: snippet, head: match });
  if (range && typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined")
    CSS.highlights.set(SEARCH_HIGHLIGHT_NAME, new Highlight(range));
  return range;
};

export function clearSearchHit(): void {
  clearTimeout(searchTimer);
  searchTarget = null;
  if (typeof CSS !== "undefined") CSS.highlights?.delete(SEARCH_HIGHLIGHT_NAME);
}

/**
 * Marca unos segundos la coincidencia de una búsqueda. `snippet` es el texto
 * que empieza en ella (distingue la segunda aparición de la primera). Devuelve
 * su rango para llevarla a la vista, o null si no está.
 */
export function markSearchHit(container: HTMLElement, snippet: string, match: string): Range | null {
  clearSearchHit();
  searchTarget = { container, snippet, match };
  const range = paintSearchHit();
  if (!range) searchTarget = null;
  else searchTimer = setTimeout(clearSearchHit, SEARCH_HIT_MS);
  return range;
}

function unwrapPassageMarks(root: HTMLElement) {
  root.querySelectorAll(`mark.${PASSAGE_CLASS}`).forEach((mark) => {
    mark.replaceWith(...mark.childNodes);
  });
  root.normalize();
}

// Aplica las marcas de los pasajes visibles de esta sección. Llamar
// después de markWords: el fallback envuelve nodos vivos y las
// marcas de palabras deben existir ya para no pisarlas.
export function applyPassageMarks(
  container: HTMLElement,
  passages: SavedAnnotation[],
) {
  if (typeof CSS !== "undefined" && CSS.highlights) {
    CSS.highlights.delete(HIGHLIGHT_NAME);
    CSS.highlights.delete("lecta-passage-amber");
    CSS.highlights.delete("lecta-passage-salvia");
    CSS.highlights.delete("lecta-passage-dario");
  }
  unwrapPassageMarks(container);
  container
    .querySelectorAll("[data-passage-note]")
    .forEach((node) => node.removeAttribute("data-passage-note"));
  // Las marcas de palabras que se pintan después del salto parten los nodos.
  if (searchTarget?.container === container) paintSearchHit();
  if (!passages.length) return;
  // Poner atributos no cambia los nodos de texto: un solo plegado sirve
  // para las notas y para el resaltado.
  const fold = foldContainer(container);
  markNotedPassages(container, passages, fold);

  if (
    typeof CSS !== "undefined" &&
    CSS.highlights &&
    typeof Highlight !== "undefined"
  ) {
    const matched = passages
      .map((passage) => {
        const range = findPassageRange(container, passage, fold);
        return range ? { passage, range } : null;
      })
      .filter((item): item is { passage: SavedAnnotation; range: Range } => item !== null);
    if (!matched.length) return;

    const allRanges = matched.map((m) => m.range);
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...allRanges));

    const amber = matched.filter((m) => (m.passage.color ?? "amber") === "amber").map((m) => m.range);
    const salvia = matched.filter((m) => m.passage.color === "salvia").map((m) => m.range);
    const dario = matched.filter((m) => m.passage.color === "dario").map((m) => m.range);

    if (amber.length) CSS.highlights.set("lecta-passage-amber", new Highlight(...amber));
    if (salvia.length) CSS.highlights.set("lecta-passage-salvia", new Highlight(...salvia));
    if (dario.length) CSS.highlights.set("lecta-passage-dario", new Highlight(...dario));
    return;
  }

  // Alternativa: envolver nodos de texto completos o parciales que no
  // estén dentro de una marca de vocabulario ni de la tarjeta «Antes
  // de leer». Un pasaje largo queda como varios <mark> contiguos —
  // visualmente continuo.
  // Envolver parte nodos: tras cada pasaje marcado el plegado se rehace.
  let wrapFold: FoldedContainer | undefined = fold;
  for (const passage of passages) {
    const range = findPassageRange(container, passage, wrapFold);
    if (!range) continue;
    wrapFold = undefined;
    const toneClass = passage.color ? `saved-passage--${passage.color}` : "saved-passage--amber";

    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);

    for (const node of nodes) {
      if (
        !node.isConnected ||
        node.parentElement?.closest(
          `.saved-word, .predicted-word, .section-preview-slot, .paragraph-translation`,
        )
      )
        continue;
      if (!range.intersectsNode(node)) continue;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : (node.nodeValue ?? "").length;
      if (end <= start) continue;
      if (end < (node.nodeValue ?? "").length) node.splitText(end);
      const mid = start > 0 ? node.splitText(start) : node;
      const mark = document.createElement("mark");
      mark.className = `${PASSAGE_CLASS} ${toneClass}`;
      mid.parentNode?.replaceChild(mark, mid);
      mark.appendChild(mid);
    }
  }
}

// Pasaje con nota propia: un filete en el margen de su primer bloque, como
// el lápiz al margen de un libro de papel.
function markNotedPassages(
  container: HTMLElement,
  passages: SavedAnnotation[],
  fold: FoldedContainer,
) {
  for (const passage of passages) {
    if (!passage.note?.trim()) continue;
    const range = findPassageRange(container, passage, fold);
    const block = range ? textBlockOf(range.startContainer) : null;
    if (block && container.contains(block)) block.setAttribute("data-passage-note", "");
  }
}

function rangeHasPoint(range: Range, node: Node, offset: number): boolean {
  try {
    return range.isPointInRange(node, offset);
  } catch {
    return false;
  }
}

/** Pasaje guardado bajo el punto (toque) o null. */
export function passageAtPoint(
  container: HTMLElement,
  passages: SavedAnnotation[],
  clientX: number,
  clientY: number,
): { passage: SavedAnnotation; range: Range } | null {
  const caret = caretAtPoint(clientX, clientY);
  if (!caret || !container.contains(caret.startContainer)) return null;
  return passageAtNode(container, passages, caret.startContainer, caret.startOffset);
}

/** Pasaje guardado que contiene ese punto del texto (p. ej. la palabra de la ficha). */
export function passageAtNode(
  container: HTMLElement,
  passages: SavedAnnotation[],
  node: Node,
  offset: number,
): { passage: SavedAnnotation; range: Range } | null {
  let fold: FoldedContainer | undefined;
  for (const passage of passages) {
    if (passage.kind !== "passage" || passage.deleted) continue;
    fold ??= foldContainer(container);
    const range = findPassageRange(container, passage, fold);
    if (range && rangeHasPoint(range, node, offset)) return { passage, range };
  }
  return null;
}
