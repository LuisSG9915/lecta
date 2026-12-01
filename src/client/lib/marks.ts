import type { MarkLevel } from "./word-level";

const SAVED_CLASS = "saved-word";
const PREDICTED_CLASS = "predicted-word";
const RESOLVED_CLASS = "resolved-word";
// La tarjeta «Antes de leer» vive dentro del contenedor del texto
// (un portal): su contenido no es parte del libro y nunca se marca.
const SKIP_SELECTOR = `.${SAVED_CLASS}, .lecta-saved-word, .${PREDICTED_CLASS}, .lecta-unknown-word, .${RESOLVED_CLASS}, .lecta-resolved-word, .section-preview-slot, .paragraph-translation`;

// Marca las formas en el texto del libro: las guardadas llevan
// «saved-word lecta-saved-word» (con data-level para el desvanecimiento progresivo
// cuando `saved` es un Map) y las predichas como desconocidas llevan
// «predicted-word lecta-unknown-word» (subrayado punteado tenue). Una forma presente en
// ambos conjuntos queda solo como guardada. Primero desenrolla las
// marcas anteriores de ambos tipos para reflejar cambios de nivel,
// guardados nuevos o predicciones que ya no aplican.
export function markWords(
  root: HTMLElement | DocumentFragment,
  saved: Set<string> | Map<string, MarkLevel>,
  predicted: Set<string>,
  language = "es",
  resolved?: Set<string>,
) {
  // Desenrolla marcas previas (p. ej. una palabra que pasó a dominada
  // o una predicha que el lector reconoció o guardó).
  root.querySelectorAll(`.${SAVED_CLASS}, .lecta-saved-word, .${PREDICTED_CLASS}, .lecta-unknown-word, .${RESOLVED_CLASS}, .lecta-resolved-word`).forEach((mark) => {
    mark.replaceWith(...mark.childNodes);
  });
  root.normalize();
  if (!saved.size && !predicted.size && (!resolved || !resolved.size)) return;

  const segmenter = new Intl.Segmenter(language, { granularity: "word" });
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(SKIP_SELECTOR)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });

  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

  for (const node of textNodes) {
    const text = node.nodeValue ?? "";
    if (!text.trim()) continue;
    const matches = [...segmenter.segment(text)].filter((part) => {
      if (!part.isWordLike) return false;
      const form = part.segment.toLowerCase();
      return saved.has(form) || predicted.has(form) || (resolved && resolved.has(form));
    });
    if (!matches.length) continue;

    let current: Text = node;
    let consumed = 0;
    for (const match of matches) {
      const offset = match.index - consumed;
      const marked = current.splitText(offset);
      current = marked.splitText(match.segment.length);
      const form = match.segment.toLowerCase();
      const mark = document.createElement("mark");
      if (saved.has(form)) {
        mark.className = `${SAVED_CLASS} lecta-saved-word`;
        const level = saved instanceof Map ? saved.get(form) : undefined;
        if (level && level !== "new") mark.dataset.level = level;
      } else {
        mark.className = resolved && resolved.has(form)
          ? `${RESOLVED_CLASS} lecta-resolved-word`
          : `${PREDICTED_CLASS} lecta-unknown-word`;
      }
      mark.textContent = marked.nodeValue;
      marked.parentNode?.replaceChild(mark, marked);
      consumed = match.index + match.segment.length;
    }
  }
}

export function clearChapterMarks(doc: Document): void {
  if (!doc?.body) return;
  doc.querySelectorAll(`.${SAVED_CLASS}, .lecta-saved-word, .${PREDICTED_CLASS}, .lecta-unknown-word, .${RESOLVED_CLASS}, .lecta-resolved-word`).forEach((mark) => {
    mark.replaceWith(...mark.childNodes);
  });
  doc.body.normalize();
}

export function applyChapterMarks(
  doc: Document,
  wordsToMark: Set<string>,
  savedWords: Set<string> | Map<string, MarkLevel>,
  language = "es",
  resolved?: Set<string>,
): void {
  if (!doc?.body) return;
  markWords(doc.body, savedWords, wordsToMark, language, resolved);
}
