import { normalizeBlockText } from "./reading-location";

// Paginación por columnas CSS: el contenido fluye en columnas de la
// altura del visor y cada página muestra `numCols` columnas. La página
// se desplaza con translateX; la posición se deriva del texto (ancla),
// nunca del número de página, que cambia con la fuente y la ventana.

export type PageLayout = {
  numCols: number; // columnas visibles por página (1 móvil, 1–2 escritorio)
  colW: number; // ancho real de cada columna en px
  gap: number;
  boxW: number; // ancho de la caja que produjo esas columnas
};

const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, figure, pre, td";

// Reparte el ancho útil en columnas: `minColW` es el ancho mínimo que
// cada columna debería tener (la medida de lectura). Con caja angosta
// sale una sola columna — degradación natural a móvil.
export function pageLayout(boxW: number, minColW: number, gap: number): PageLayout {
  const numCols = Math.max(1, Math.floor((boxW + gap) / (minColW + gap)));
  const colW = (boxW + gap) / numCols - gap;
  return { numCols, colW, gap, boxW };
}

// Cada página avanza numCols columnas completas más un gap.
export const pageAdvance = (boxW: number, gap: number) => boxW + gap;

// Total de columnas que ocupa el contenido (scrollWidth incluye las
// que quedan fuera aunque estén recortadas).
export const totalColumns = (scrollW: number, l: PageLayout) =>
  Math.max(1, Math.round((scrollW + l.gap) / (l.colW + l.gap)));

export const totalPages = (scrollW: number, l: PageLayout) =>
  Math.max(1, Math.ceil(totalColumns(scrollW, l) / l.numCols));

// Columna en la que cae una coordenada X dentro del contenido.
export const columnOfOffset = (x: number, l: PageLayout) =>
  Math.max(0, Math.round(x / (l.colW + l.gap)));

export const pageOfColumn = (col: number, l: PageLayout) =>
  Math.floor(col / l.numCols);

export const firstColumnOfPage = (page: number, l: PageLayout) =>
  page * l.numCols;

const blocks = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)].filter(
    (el) =>
      Boolean(
        normalizeBlockText(el.textContent ?? "") ||
          el.querySelector("img, svg, figure, image, [data-frag-id]") ||
          el.hasAttribute("data-frag-id"),
      ),
  );

// Página del bloque: offsetLeft da la columna (el transform del
// contenedor no afecta offsetLeft — mide el flujo sin desplazar).
// Una celda de tabla mide su offsetLeft desde la TABLE (no es posicionada):
// se suman los ancestros de tabla hasta llegar al contenedor paginado.
export function pageOfElement(el: HTMLElement, l: PageLayout): number {
  return pageOfColumn(columnOfOffset(offsetLeftInFlow(el), l), l);
}

/** Página donde empieza un rango; null sin geometría (jsdom, oculto). */
export function pageForRange(container: HTMLElement, range: Range, l: PageLayout): number | null {
  const rect = range.getClientRects?.()[0];
  if (!rect) return null;
  return pageOfColumn(columnOfOffset(rect.left - container.getBoundingClientRect().left, l), l);
}

function offsetLeftInFlow(el: HTMLElement): number {
  let x = el.offsetLeft;
  let p = el.offsetParent as HTMLElement | null;
  while (p && /^(TABLE|TD|TH)$/.test(p.tagName)) {
    x += p.offsetLeft;
    p = p.offsetParent as HTMLElement | null;
  }
  return x;
}

// Trozos del bloque en columnas: un párrafo que cruza de columna da un
// rectángulo por columna. getClientRects incluye el translateX de la
// página; restar el borde del contenedor (que lleva el mismo transform)
// lo cancela. Sin rectángulos (jsdom, bloque oculto) cae a offsetLeft.
function blockFragments(
  el: HTMLElement,
  container: HTMLElement,
  l: PageLayout,
): Array<{ col: number; h: number }> {
  const rects = [...el.getClientRects()].filter((r) => r.height > 0 || r.width > 0);
  if (!rects.length) return [{ col: columnOfOffset(offsetLeftInFlow(el), l), h: 1 }];
  const left = container.getBoundingClientRect().left;
  return rects.map((r) => ({ col: columnOfOffset(r.left - left, l), h: r.height }));
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

export type PageTopAnchor = { text: string; offset: number };

// Bloque que contiene el inicio de la página y cuánto de él quedó en las
// páginas anteriores (fracción 0–1, la misma idea que `anchorOffset` en
// scroll). Sin la fracción, un párrafo que viene de la página anterior se
// saltaba y el ancla caía en el siguiente.
export function pageTopAnchor(
  container: HTMLElement,
  l: PageLayout,
  page: number,
): PageTopAnchor | null {
  const first = firstColumnOfPage(page, l);
  for (const el of blocks(container)) {
    const parts = blockFragments(el, container, l);
    if (parts[parts.length - 1].col < first) continue;
    const text = normalizeBlockText(el.textContent ?? "").slice(0, 120);
    if (!text) return null;
    if (parts[0].col >= first) return { text, offset: 0 };
    const total = parts.reduce((sum, p) => sum + p.h, 0);
    const before = parts.filter((p) => p.col < first).reduce((sum, p) => sum + p.h, 0);
    return { text, offset: total > 0 ? clamp01(before / total) : 0 };
  }
  return null;
}

// Texto del bloque con que arranca la página: el ancla que se guarda y
// con la que se restaura tras cambios de fuente o tamaño de ventana.
export function anchorAtPage(
  container: HTMLElement,
  l: PageLayout,
  page: number,
): string | null {
  return pageTopAnchor(container, l, page)?.text ?? null;
}

// Página del punto `offset` (fracción leída) dentro del bloque del ancla:
// recorre los trozos hasta que la altura acumulada pasa de la fracción.
// Sin offset es la página donde empieza el bloque. null si no está.
export function pageForAnchor(
  container: HTMLElement,
  anchor: string,
  l: PageLayout,
  offset?: number,
  flashEl = false,
): number | null {
  const start = pageForText(container, anchor, l, "anchor", flashEl);
  if (start === null || !offset || offset <= 0) return start;
  const el = anchorBlock(container, anchor);
  if (!el) return start;
  const parts = blockFragments(el, container, l);
  if (parts.length < 2) return start;
  const total = parts.reduce((sum, p) => sum + p.h, 0);
  const target = clamp01(offset) * total;
  let acc = 0;
  for (const part of parts) {
    acc += part.h;
    // 1 px de tolerancia: la fracción guardada en el borde exacto de una
    // columna pertenece a la siguiente.
    if (acc - target > 1) return pageOfColumn(part.col, l);
  }
  return pageOfColumn(parts[parts.length - 1].col, l);
}

// Página donde aparece un ancla (inicio de bloque) o un fragmento
// (cualquier punto del bloque). Devuelve null si el texto no está.
export function pageForText(
  container: HTMLElement,
  target: string,
  l: PageLayout,
  mode: "anchor" | "snippet",
  flashEl = true,
): number | null {
  const needle = normalizeBlockText(target);
  if (!needle) return null;
  const lengths =
    mode === "anchor" ? [Math.min(40, needle.length)] : [80, 64, 48, 32, 24];
  for (const len of lengths) {
    const piece = needle.slice(0, Math.min(len, needle.length));
    if (!piece) break;
    for (const el of blocks(container)) {
      const text = normalizeBlockText(el.textContent ?? "");
      if (!text) continue;
      const hit =
        mode === "anchor"
          ? text.startsWith(piece) || piece.startsWith(text)
          : text.includes(piece);
      if (hit) {
        if (flashEl) flash(el);
        return pageOfElement(el, l);
      }
    }
    if (mode === "anchor") break;
  }
  return null;
}

function anchorBlock(container: HTMLElement, anchor: string): HTMLElement | null {
  const needle = normalizeBlockText(anchor);
  const piece = needle.slice(0, Math.min(40, needle.length));
  if (!piece) return null;
  for (const el of blocks(container)) {
    const text = normalizeBlockText(el.textContent ?? "");
    if (text && (text.startsWith(piece) || piece.startsWith(text))) return el;
  }
  return null;
}

// Página donde vive un fragmento (`#s2` del índice; el sanitizado lo
// conserva como `data-frag-id`). Devuelve null si no está en la sección.
// `flash: false` mide sin destello (`buildFragmentPageMap`, remedidos).
export function pageForFragment(
  container: HTMLElement,
  fragment: string,
  l: PageLayout,
  opts: { flash?: boolean } = {},
): number | null {
  const el = container.querySelector<HTMLElement>(
    `[data-frag-id="${CSS.escape(fragment)}"]`,
  );
  if (!el) return null;
  if (opts.flash ?? true) flash(el);
  const targetEl = (el.closest(BLOCK_SELECTOR) as HTMLElement) ?? el;
  return pageOfElement(targetEl, l);
}

// Ancla (texto del bloque, fracción 0) del bloque que contiene el fragmento:
// con ella un remedido sigue al destino y no a la página que lo contenía.
export function fragmentAnchor(container: HTMLElement, fragment: string): PageTopAnchor | null {
  const el = container.querySelector<HTMLElement>(
    `[data-frag-id="${CSS.escape(fragment)}"]`,
  );
  if (!el) return null;
  const block = (el.closest(BLOCK_SELECTOR) as HTMLElement) ?? el;
  const text = normalizeBlockText(block.textContent ?? "").slice(0, 120);
  return text ? { text, offset: 0 } : null;
}

// Dónde cae el ancla de un fragmento dentro de la sección (0–1): parte del
// texto de la sección que queda antes de ella. null si el fragmento no está.
// Por texto y no por geometría: en páginas la medida por columna cambiaba
// con cada repaginación (la tarjeta de cierre achicaba el visor, la fracción
// cruzaba el umbral y la tarjeta se ocultaba: bucle). El texto no depende
// del modo, del ancho ni del alto.
export function fragmentFraction(container: HTMLElement, fragment: string): number | null {
  const el = container.querySelector<HTMLElement>(
    `[data-frag-id="${CSS.escape(fragment)}"]`,
  );
  if (!el) return null;
  const total = container.textContent?.length ?? 0;
  if (!(total > 0)) return null;
  const range = document.createRange();
  range.setStart(container, 0);
  range.setEndBefore(el);
  return clamp01(range.toString().length / total);
}

export type PageLike =
  | { html?: string; textContent?: string; [key: string]: unknown }
  | string;

/**
 * Construye un mapa de fragmentId -> pageIndex (0-based) para los fragmentos dados.
 * Acepta tanto el contenedor renderizado con su layout de columnas como un arreglo de páginas.
 */
export function buildFragmentPageMap(
  target: HTMLElement | PageLike[],
  arg2: PageLayout | string[],
  arg3?: string[],
): Map<string, number> {
  const map = new Map<string, number>();

  const isDomElement =
    Boolean(target) &&
    typeof target === "object" &&
    "nodeType" in target &&
    (target as HTMLElement).nodeType === 1;

  if (isDomElement && typeof arg2 === "object" && "numCols" in arg2) {
    const container = target as HTMLElement;
    const layout = arg2 as PageLayout;
    const fragments = Array.isArray(arg3) ? arg3 : [];
    for (const frag of fragments) {
      if (!frag) continue;
      const page = pageForFragment(container, frag, layout, { flash: false });
      if (page !== null) {
        map.set(frag, page);
      }
    }
    return map;
  }

  const pages = Array.isArray(target) ? target : [];
  const fragments = Array.isArray(arg2) ? arg2 : [];
  for (const frag of fragments) {
    if (!frag) continue;
    const needle = `data-frag-id="${frag}"`;
    const needleAlt = `data-frag-id='${frag}'`;
    for (let p = 0; p < pages.length; p++) {
      const page = pages[p];
      if (typeof page === "string") {
        if (page.includes(needle) || page.includes(needleAlt)) {
          map.set(frag, p);
          break;
        }
      } else if (page && typeof page === "object") {
        if ("html" in page && typeof page.html === "string") {
          if (page.html.includes(needle) || page.html.includes(needleAlt)) {
            map.set(frag, p);
            break;
          }
        }
        if ("querySelector" in page && typeof (page as unknown as Element).querySelector === "function") {
          if ((page as unknown as Element).querySelector(`[data-frag-id="${CSS.escape(frag)}"]`)) {
            map.set(frag, p);
            break;
          }
        }
      }
    }
  }
  return map;
}

const flash = (el: Element) => {
  el.classList.remove("search-flash");
  void (el as HTMLElement).offsetWidth;
  el.classList.add("search-flash");
};

