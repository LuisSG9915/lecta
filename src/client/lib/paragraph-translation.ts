// Andamiaje bilingüe por párrafo en 2 pasos (interruptor del menú Aa y doble
// toque en libros L2, `language !== nativeLanguage`).
// - Paso 1 (0 IA, 100 % offline): glosas breves de las 2–4 palabras/locuciones
//   más útiles del párrafo desde el diccionario local y locuciones offline.
// - Paso 2 (bajo demanda): traducción completa con IA si el lector la pide (o
//   directo si no hay glosas locales disponibles).
//
// El control va al final del párrafo sin nodos de texto (rótulo CSS) y la
// cápsula/traducción se pinta DEBAJO como hermano (<div>), nunca dentro: el
// texto del párrafo (anclas de posición, voz, marcas y pasajes) queda intacto.
// Sin <p>/<li>/<blockquote> dentro, así `BLOCK_SELECTOR` y recorridos de texto
// la saltan por su clase igual que `.section-preview-slot`.
import { getCachedLexicon, type DbScope } from "./idb";
import { lookupWordInMemory } from "./lexicon";
import {
  detectForeignIdioms,
  getBilingualAutonomySummary,
  recordParagraphScaffoldingOutcome,
  summarizeBilingualAutonomy,
  type BilingualAutonomySummary,
} from "./phrases";
import { translateParagraphResult } from "./translate";
import { isLearnablePos, measuredZipf, type LexiconEntry } from "../../shared/lexicon";
import { isStopword } from "../../shared/stopwords";
import { generateLookupCandidates } from "../../shared/word-form";

export {
  getBilingualAutonomySummary,
  recordParagraphScaffoldingOutcome,
  summarizeBilingualAutonomy,
  type BilingualAutonomySummary,
};

export const TRANSLATION_CLASS = "paragraph-translation";
export const TRANSLATE_BUTTON_CLASS = "paragraph-translate-btn";
const TRANSLATION_SELECTOR = `.${TRANSLATION_CLASS}`;
const BUTTON_SELECTOR = `.${TRANSLATE_BUTTON_CLASS}`;
// Zonas que no son texto del libro.
const FOREIGN_ANCESTOR = `${TRANSLATION_SELECTOR}, .section-preview-slot`;
// Un párrafo de una sola palabra o un número de capítulo no merece control.
const MIN_LETTERS = 12;
const MAX_LOCAL_GLOSSES = 4;
const MAX_CANDIDATE_TOKENS = 24;
// Palabras con Zipf ≥ 5.3 son vocabulario básico de altísima frecuencia.
const COMMON_ZIPF_THRESHOLD = 5.3;
const MAX_GLOSS_CHARS = 72;

// Stopwords mínimas para L2 adicionales (fr/de/it/pt) fuera de es/en.
const EXTRA_FUNCTION_WORDS: Record<string, ReadonlySet<string>> = {
  fr: new Set([
    "les", "des", "une", "est", "sont", "était", "que", "qui", "dans", "pour",
    "avec", "sur", "pas", "plus", "mais", "comme", "tout", "tous", "elle", "ils",
    "elles", "nous", "vous", "leur", "leurs", "cette", "ces", "son", "ses", "aux",
    "par", "aussi", "très", "bien", "sans", "être", "avoir", "fait", "faire",
  ]),
  de: new Set([
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem",
    "einer", "und", "oder", "aber", "nicht", "ist", "sind", "war", "waren", "mit",
    "von", "für", "auf", "aus", "bei", "nach", "über", "unter", "auch", "noch",
    "nur", "wie", "wenn", "dass", "sich", "sie", "wir", "ihr", "sein", "haben",
  ]),
  it: new Set([
    "che", "non", "per", "con", "una", "uno", "gli", "del", "della", "delle",
    "dei", "degli", "nel", "nella", "nelle", "sul", "sulla", "come", "anche",
    "più", "molto", "tutto", "tutti", "sono", "era", "erano", "essere", "avere",
    "suo", "sua", "suoi", "loro", "questo", "questa", "quello", "quella",
  ]),
  pt: new Set([
    "com", "para", "uma", "umas", "uns", "não", "dos", "das", "nos", "nas",
    "que", "por", "mais", "como", "mas", "também", "muito", "tudo", "todos",
    "essa", "esse", "esta", "este", "isso", "isto", "seu", "sua", "seus", "suas",
    "eles", "elas", "nós", "você", "era", "eram", "foi", "foram", "ser", "estar",
  ]),
};

const LANGUAGE_NAMES: Record<string, string> = {
  es: "español",
  en: "inglés",
  fr: "francés",
  pt: "portugués",
  de: "alemán",
  it: "italiano",
};

export function normalizeLangCode(lang?: string | null, fallback = "es"): string {
  const cleaned = (lang ?? "").trim().toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(cleaned) ? cleaned : fallback;
}

export function isL2LanguagePair(
  bookLanguage?: string | null,
  nativeLanguage?: string | null,
): boolean {
  if (!bookLanguage) return false;
  const book = normalizeLangCode(bookLanguage, "");
  if (!book) return false;
  const native = normalizeLangCode(nativeLanguage, "es");
  return book !== native;
}

export function languageDisplayName(lang: string): string {
  const code = normalizeLangCode(lang, "es");
  return LANGUAGE_NAMES[code] ?? code.toUpperCase();
}

export type ParagraphTranslation =
  | { ok: true; translation: string }
  | { ok: false; reason: "auth" | "plan" | "error" };

export interface ParagraphLocalGloss {
  surface: string;
  gloss: string;
  kind: "idiom" | "word";
  position: number;
}

export const normalizeParagraphText = (text: string): string => text.replace(/\s+/g, " ").trim();

export function formatCompactGloss(definition: string, maxChars = MAX_GLOSS_CHARS): string {
  const firstLine = definition.split(/\r?\n/)[0] ?? "";
  const firstClause = firstLine.split(";")[0] ?? firstLine;
  const cleaned = firstClause.replace(/\s+/g, " ").trim().replace(/[.;:,\s]+$/, "");
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  const cut = cleaned.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const head = lastSpace > Math.floor(maxChars * 0.5) ? cut.slice(0, lastSpace) : cut;
  return `${head.replace(/[.,;:\s]+$/, "")}…`;
}

function isCommonFunctionWord(normalized: string, lang: string): boolean {
  if (isStopword(normalized, lang)) return true;
  return EXTRA_FUNCTION_WORDS[lang]?.has(normalized) ?? false;
}

function pickLocalDefinition(entries: readonly LexiconEntry[] | undefined | null): {
  lemma: string;
  definition: string;
  zipf: number | null;
} | null {
  if (!entries?.length) return null;
  const learnable = entries.filter((entry) => isLearnablePos(entry.pos));
  if (!learnable.length) return null;
  for (const entry of learnable) {
    for (const sense of entry.senses ?? []) {
      const def = sense.definition?.trim();
      if (def) {
        return {
          lemma: entry.lemma?.trim().toLowerCase() || "",
          definition: def,
          zipf: measuredZipf(learnable, entry.lemma),
        };
      }
    }
  }
  return null;
}

async function resolveLocalLexiconEntries(
  normalized: string,
  bookLang: string,
  scope?: DbScope,
): Promise<LexiconEntry[] | null> {
  const fromMemory = lookupWordInMemory(normalized, bookLang);
  if (fromMemory?.ok && fromMemory.found && fromMemory.entries.length > 0) {
    return fromMemory.entries;
  }
  if (typeof getCachedLexicon !== "function") return null;
  const candidates = generateLookupCandidates(normalized, bookLang).slice(0, 2);
  for (const cand of candidates) {
    const cached = await getCachedLexicon(bookLang, cand, scope).catch(() => null);
    if (cached && cached.length > 0) return cached;
  }
  return null;
}

/**
 * Paso 1 (0 IA, 100 % offline): extrae hasta 4 palabras o locuciones útiles/difíciles
 * del párrafo usando locuciones offline y el diccionario local en memoria / IndexedDB.
 */
export async function extractParagraphLocalGlosses(
  text: string,
  bookLanguage: string,
  nativeLanguage = "es",
  scope?: DbScope,
  options?: { maxItems?: number },
): Promise<ParagraphLocalGloss[]> {
  const source = normalizeParagraphText(text);
  if (!source) return [];
  const bookLang = normalizeLangCode(bookLanguage, "");
  if (!bookLang) return [];
  const nativeLang = normalizeLangCode(nativeLanguage, "es");
  const maxItems = Math.max(1, Math.min(MAX_LOCAL_GLOSSES, options?.maxItems ?? MAX_LOCAL_GLOSSES));

  type ScoredGloss = ParagraphLocalGloss & { score: number };
  const scored: ScoredGloss[] = [];
  const coveredSpans: Array<{ start: number; end: number }> = [];
  const seenKeys = new Set<string>();

  // 1. Locuciones y phrasal verbs offline (alta prioridad en L2)
  const idioms = detectForeignIdioms(source, bookLang, nativeLang);
  for (const idiom of idioms) {
    const gloss = formatCompactGloss(idiom.gloss);
    if (!gloss) continue;
    const key = `idiom:${idiom.normalizedId}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    coveredSpans.push({ start: idiom.startIndex, end: idiom.endIndex });
    scored.push({
      surface: idiom.phrase,
      gloss,
      kind: "idiom",
      position: idiom.startIndex,
      score: 100 + idiom.difficultyBeta * 10,
    });
  }

  // 2. Palabras individuales candidatas del párrafo (excluyendo stopwords y spans de locuciones)
  const tokenRx = /\p{L}+(?:['’-]\p{L}+)*/gu;
  const candidates: Array<{ surface: string; normalized: string; position: number }> = [];
  const seenTokens = new Set<string>();

  for (const match of source.matchAll(tokenRx)) {
    const surface = match[0];
    const start = match.index ?? 0;
    const end = start + surface.length;
    if (coveredSpans.some((span) => start < span.end && end > span.start)) continue;
    const normalized = surface.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
    if (normalized.length < 3) continue;
    if (seenTokens.has(normalized)) continue;
    if (isCommonFunctionWord(normalized, bookLang)) continue;
    seenTokens.add(normalized);
    candidates.push({ surface, normalized, position: start });
    if (candidates.length >= MAX_CANDIDATE_TOKENS) break;
  }

  if (candidates.length > 0) {
    const resolved = await Promise.all(
      candidates.map(async (cand) => ({
        cand,
        entries: await resolveLocalLexiconEntries(cand.normalized, bookLang, scope),
      })),
    );

    for (const { cand, entries } of resolved) {
      const picked = pickLocalDefinition(entries);
      if (!picked) continue;
      if (picked.zipf !== null && picked.zipf >= COMMON_ZIPF_THRESHOLD) continue;
      const gloss = formatCompactGloss(picked.definition);
      if (!gloss || gloss.toLowerCase() === cand.normalized) continue;
      const lemmaKey = `word:${picked.lemma || cand.normalized}`;
      if (seenKeys.has(lemmaKey)) continue;
      seenKeys.add(lemmaKey);

      const score =
        picked.zipf !== null
          ? (6.0 - picked.zipf) * 20
          : Math.min(35, 12 + cand.normalized.length * 2.5);

      scored.push({
        surface: cand.surface,
        gloss,
        kind: "word",
        position: cand.position,
        score,
      });
    }
  }

  if (!scored.length) return [];

  // Elegir las más útiles/difíciles y presentarlas en orden de lectura del párrafo.
  return scored
    .sort((a, b) => b.score - a.score || a.position - b.position)
    .slice(0, maxItems)
    .sort((a, b) => a.position - b.position)
    .map(({ surface, gloss, kind, position }) => ({ surface, gloss, kind, position }));
}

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
// de texto (el rótulo es CSS vía data-target-lang y aria-label): `textContent`
// del párrafo no cambia. Devuelve cuántos controles añadió (0 = sin nuevos).
export function addTranslateControls(container: HTMLElement, nativeLanguage = "es"): number {
  const targetLang = normalizeLangCode(nativeLanguage, "es");
  const badge = targetLang.toUpperCase();
  const ariaLabel = `Traducir este párrafo al ${languageDisplayName(targetLang)}`;
  let added = 0;
  for (const p of eligibleParagraphs(container)) {
    const existing = p.querySelector<HTMLButtonElement>(BUTTON_SELECTOR);
    if (existing) {
      if (existing.dataset.targetLang !== badge) {
        existing.dataset.targetLang = badge;
        existing.setAttribute("aria-label", ariaLabel);
      }
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = TRANSLATE_BUTTON_CLASS;
    button.dataset.targetLang = badge;
    button.setAttribute("aria-label", ariaLabel);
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

export interface GlossSlotActions {
  onEscalate: () => void;
  onClose: () => void;
}

// Paso 1: cápsula compacta y sobria con 1–4 glosas locales (0 IA) + botón
// discreto «Traducir párrafo completo» y botón cerrar. Solo <div>/<span>/<button>
// (sin <p>/<li>/<blockquote>) para que nunca cuente como bloque de lectura.
export function fillGlossSlot(
  slot: HTMLElement,
  glosses: readonly ParagraphLocalGloss[],
  actions: GlossSlotActions,
): void {
  const header = document.createElement("div");
  header.className = `${TRANSLATION_CLASS}__header`;

  const eyebrow = document.createElement("span");
  eyebrow.className = `${TRANSLATION_CLASS}__eyebrow`;
  eyebrow.textContent = "Palabras clave";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = `${TRANSLATION_CLASS}__close`;
  closeBtn.setAttribute("aria-label", "Cerrar pistas");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    actions.onClose();
  });

  header.append(eyebrow, closeBtn);

  const list = document.createElement("div");
  list.className = `${TRANSLATION_CLASS}__glosses`;
  list.setAttribute("role", "list");

  for (const item of glosses) {
    const row = document.createElement("span");
    row.className = `${TRANSLATION_CLASS}__gloss-item`;
    row.setAttribute("role", "listitem");
    row.dataset.kind = item.kind;

    const term = document.createElement("strong");
    term.className = `${TRANSLATION_CLASS}__gloss-term`;
    term.textContent = item.surface;

    const sep = document.createElement("span");
    sep.className = `${TRANSLATION_CLASS}__gloss-sep`;
    sep.textContent = " — ";

    const def = document.createElement("span");
    def.className = `${TRANSLATION_CLASS}__gloss-def`;
    def.textContent = item.gloss;

    row.append(term, sep, def);
    list.append(row);
  }

  const footer = document.createElement("div");
  footer.className = `${TRANSLATION_CLASS}__actions`;

  const escalateBtn = document.createElement("button");
  escalateBtn.type = "button";
  escalateBtn.className = `${TRANSLATION_CLASS}__escalate-btn`;
  escalateBtn.textContent = "Traducir párrafo completo";
  escalateBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    actions.onEscalate();
  });

  footer.append(escalateBtn);

  slot.dataset.state = "glosses";
  slot.replaceChildren(header, list, footer);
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
