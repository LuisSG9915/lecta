// Traducción por párrafo bajo demanda (interruptor «Traducción al español por
// párrafo» del menú Aa). El lector marca cada párrafo con un control discreto
// al final; tocarlo pide la traducción una vez y la pinta DEBAJO del párrafo,
// como hermano (<div>), nunca dentro: el texto del párrafo (anclas de posición,
// voz, marcas de vocabulario y pasajes) sigue siendo solo el del libro.
//
// La traducción no es un bloque de lectura: es un <div> sin <p> dentro, así que
// `BLOCK_SELECTOR` de reading-location/pagination no la ve, y los recorridos de
// texto (ttsSentences, marks, passage-marks, syntactic-lines, words) la saltan
// por su clase, igual que la tarjeta «Antes de leer» (.section-preview-slot).
import type { DbScope } from "./idb";
import { translateParagraphResult } from "./translate";

export const TRANSLATION_CLASS = "paragraph-translation";
export const TRANSLATE_BUTTON_CLASS = "paragraph-translate-btn";
const TRANSLATION_SELECTOR = `.${TRANSLATION_CLASS}`;
const BUTTON_SELECTOR = `.${TRANSLATE_BUTTON_CLASS}`;
// Zonas que no son texto del libro.
const FOREIGN_ANCESTOR = `${TRANSLATION_SELECTOR}, .section-preview-slot`;
// Un párrafo de una sola palabra o un número de capítulo no merece control.
const MIN_LETTERS = 12;

export type ParagraphTranslation =
  | { ok: true; translation: string }
  | { ok: false; reason: "auth" | "plan" | "error" };

export const normalizeParagraphText = (text: string): string => text.replace(/\s+/g, " ").trim();

// Caché de la pestaña: un párrafo se traduce una sola vez, y dos toques
// seguidos sobre el mismo párrafo comparten la misma petición.
const cache = new Map<string, string>();
const inflight = new Map<string, Promise<ParagraphTranslation>>();

export function resetParagraphTranslationCacheForTests(): void {
  cache.clear();
  inflight.clear();
}

export function translateParagraphCached(
  text: string,
  from: string,
  to: string,
  scope?: DbScope,
): Promise<ParagraphTranslation> {
  const source = normalizeParagraphText(text);
  if (!source) return Promise.resolve({ ok: false, reason: "error" });
  const key = `${from}:${to}:${source}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve({ ok: true, translation: hit });
  const pending = inflight.get(key);
  if (pending) return pending;
  const request = translateParagraphResult(source, from, to, scope)
    .then((result): ParagraphTranslation => {
      if (!result.ok) return result;
      // Sin IA el servidor devuelve el original: no es una traducción.
      if (normalizeParagraphText(result.translation) === source) return { ok: false, reason: "error" };
      cache.set(key, result.translation);
      return result;
    })
    .catch((): ParagraphTranslation => ({ ok: false, reason: "error" }))
    .finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}

// Texto del libro del párrafo (sin la traducción, que va fuera).
export function paragraphSourceText(paragraph: HTMLElement): string {
  return normalizeParagraphText(paragraph.textContent ?? "");
}

export function isInsideTranslationUi(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  return Boolean(el?.closest(`${TRANSLATION_SELECTOR}, ${BUTTON_SELECTOR}`));
}

function eligibleParagraphs(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("p")].filter((p) => {
    if (p.closest(FOREIGN_ANCESTOR)) return false;
    const letters = (p.textContent ?? "").match(/\p{L}/gu);
    return Boolean(letters && letters.length >= MIN_LETTERS);
  });
}

// Pone el control al final de cada párrafo traducible. El botón no lleva nodos
// de texto (el rótulo es CSS y aria-label): `textContent` del párrafo no cambia.
// Devuelve cuántos controles añadió (0 = el DOM no cambió).
export function addTranslateControls(container: HTMLElement): number {
  let added = 0;
  for (const p of eligibleParagraphs(container)) {
    if (p.querySelector(BUTTON_SELECTOR)) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = TRANSLATE_BUTTON_CLASS;
    button.setAttribute("aria-label", "Traducir este párrafo al español");
    button.setAttribute("aria-expanded", translationOf(p) ? "true" : "false");
    p.appendChild(button);
    added += 1;
  }
  return added;
}

// Quita controles y traducciones pintadas. Devuelve si el DOM cambió.
export function removeParagraphTranslationUi(container: HTMLElement): boolean {
  let changed = false;
  container.querySelectorAll(`${BUTTON_SELECTOR}, ${TRANSLATION_SELECTOR}`).forEach((node) => {
    node.remove();
    changed = true;
  });
  return changed;
}

export function translationOf(paragraph: HTMLElement): HTMLElement | null {
  const next = paragraph.nextElementSibling;
  return next instanceof HTMLElement && next.classList.contains(TRANSLATION_CLASS) ? next : null;
}

function setExpanded(paragraph: HTMLElement, expanded: boolean): void {
  paragraph.querySelector(BUTTON_SELECTOR)?.setAttribute("aria-expanded", expanded ? "true" : "false");
}

export function hideTranslation(paragraph: HTMLElement): boolean {
  const slot = translationOf(paragraph);
  if (!slot) return false;
  slot.remove();
  setExpanded(paragraph, false);
  return true;
}

// Hueco debajo del párrafo. `lang` para el lector de pantalla y el corrector;
// sin <p> dentro para no volverse un bloque de lectura.
export function showTranslationSlot(paragraph: HTMLElement, lang = "es"): HTMLElement {
  const existing = translationOf(paragraph);
  if (existing) return existing;
  const slot = document.createElement("div");
  slot.className = TRANSLATION_CLASS;
  slot.lang = lang;
  slot.setAttribute("aria-live", "polite");
  paragraph.after(slot);
  setExpanded(paragraph, true);
  return slot;
}

export function fillTranslationSlot(slot: HTMLElement, text: string, busy = false): void {
  const span = document.createElement("span");
  span.className = busy ? `${TRANSLATION_CLASS}__status` : `${TRANSLATION_CLASS}__text`;
  span.textContent = text;
  slot.dataset.state = busy ? "loading" : "done";
  slot.replaceChildren(span);
}

// Nota de Lecta+ en el hueco (misma copia que la ficha de palabra cuando se
// acabó la cortesía). Spans, no <p>: el hueco nunca es un bloque de lectura.
export function fillPlanNote(slot: HTMLElement): void {
  const note = document.createElement("span");
  note.className = "plan-note";
  note.setAttribute("role", "note");
  const title = document.createElement("span");
  title.className = "plan-note__title";
  title.textContent = "Ya usaste tus 3 de hoy. Mañana hay más.";
  const detail = document.createElement("span");
  detail.className = "plan-note__detail";
  detail.append("La traducción por párrafo es de Lecta+. ");
  const link = document.createElement("a");
  link.className = "plan-note__link";
  link.href = "/?carne=1";
  link.textContent = "Ver Lecta+";
  link.addEventListener("click", (event) => {
    // Abre el Carné sin recargar ni desmontar el lector (App escucha).
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new CustomEvent("lecta:open-carne"));
  });
  detail.append(link);
  note.append(title, detail);
  slot.dataset.state = "plan";
  slot.replaceChildren(note);
}
