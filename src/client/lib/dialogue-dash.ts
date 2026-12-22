// Raya de diálogo («—») pegada a su palabra. Los navegadores permiten cortar
// línea a ambos lados de la raya, y en español quedaba sola al final
// («muertos —» / «contestó») o al inicio («Gared» / «—. Si él»). Se envuelve en
// un span sin corte en vez de insertar U+2060: el texto no puede cambiar, lo
// cuentan las anclas, los subrayados y la voz.

export const DASH_BIND_CLASS = "dash-bind";

const WORD = "[\\p{L}\\p{N}'’\\-]+";
const OPENING = `(?<=\\s|^)—[¿¡«“"(]*${WORD}`;
const CLOSING = `[.,…!?»”")]*—(?=[\\s.,;:!?…»”)]|$)[.,;:!?…»”)]*`;
// La raya entre dos palabras (inglés: «house—quiet») se deja cortar.
const BOUND = new RegExp(`${OPENING}(?:${CLOSING})?|${WORD}${CLOSING}`, "gu");

// Más largo que esto podría no caber en la medida con letra grande.
const MAX_BOUND_LENGTH = 24;

// Raya al inicio del nodo: abre si la precede un espacio en el nodo anterior o
// si empieza un tramo de línea sintáctica (al quitar el tramo quedaría suelta).
// Al empezar el párrafo no hay nada que cortar.
const opensAtStart = (text: Text) =>
  text.previousSibling
    ? /\s$/.test(text.previousSibling.textContent ?? "")
    : text.parentElement?.tagName === "SPAN";

/** Idempotente: lo ya envuelto se salta. */
export function bindDialogueDashes(root: ParentNode): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node as Text).data.includes("—")) continue;
    if (node.parentElement?.closest(`.${DASH_BIND_CLASS}, pre, code`)) continue;
    texts.push(node as Text);
  }
  for (const text of texts) {
    const parts: (string | HTMLSpanElement)[] = [];
    let last = 0;
    for (const match of text.data.matchAll(BOUND)) {
      if (match[0].length > MAX_BOUND_LENGTH) continue;
      if (match.index === 0 && match[0].startsWith("—") && !opensAtStart(text)) continue;
      const span = document.createElement("span");
      span.className = DASH_BIND_CLASS;
      span.textContent = match[0];
      if (match.index > last) parts.push(text.data.slice(last, match.index));
      parts.push(span);
      last = match.index + match[0].length;
    }
    if (!parts.length) continue;
    if (last < text.data.length) parts.push(text.data.slice(last));
    text.replaceWith(...parts);
  }
}

/** Deja el párrafo como estaba, para quien reparte sus nodos de texto. */
export function unbindDialogueDashes(root: ParentNode): void {
  const parents = new Set<Element>();
  for (const span of root.querySelectorAll(`.${DASH_BIND_CLASS}`)) {
    if (span.parentElement) parents.add(span.parentElement);
    span.replaceWith(...span.childNodes);
  }
  for (const parent of parents) parent.normalize();
}
