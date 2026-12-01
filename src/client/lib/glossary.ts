import type { BookVocabManifest } from "./catalog";
import { isLearnablePos } from "../../shared/lexicon";
import { cliticBaseForms, menteBaseForms } from "../../shared/word-form";
import { RARE_ZIPF_BELOW } from "../../shared/gamification";

export interface GlossaryTerm {
  form: string;
  lemma: string;
  pos: string | null;
  zipf: number | null;
  isCultism: boolean;
  // Forma sin ficha en el catálogo (nombres y voces de la obra): grupo
  // propio, fuera de los cultismos. Ausente = con ficha.
  isUnlisted?: boolean;
  isSaved: boolean;
  isKnown: boolean;
  isConsulted?: boolean;
  // Formas de la obra que agrupa la entrada (`groupGlossaryByLemma`).
  // Ausente = término de una sola forma, la de `form`.
  forms?: string[];
  // Forma de la obra que se consulta y se guarda en el Herbario (el lema
  // solo se muestra). Ausente = `form`.
  bookForm?: string;
}

/** Forma de la obra con la que se consulta y se guarda la entrada. */
export function glossaryBookForm(term: GlossaryTerm): string {
  return term.bookForm ?? term.form;
}

export type GlossaryFilter =
  | "cultisms"
  | "unlisted"
  | "all"
  | "saved"
  | "learning"
  | "consulted";

/** Nombre visible del grupo de voces raras (filtro interno «cultisms»). */
export const GLOSSARY_RARE_LABEL = "Voces poco comunes";

/** Nombre del grupo de formas sin ficha en el catálogo. */
export const GLOSSARY_UNLISTED_LABEL = "Sin ficha: nombres y voces de la obra";
export type GlossarySort = "rarity" | "alpha" | "alpha-desc" | "frequency";

/**
 * Umbral de escala Zipf para considerar un término como cultismo o rareza
 * literaria singular: el mismo corte de «palabra rara» del compañero.
 */
export const CULTISM_ZIPF_THRESHOLD = RARE_ZIPF_BELOW;

/**
 * Extrae la letra inicial en mayúsculas, normalizando tildes pero conservando la Ñ.
 */
export function getInitialLetter(word: string): string {
  const trimmed = word.trim();
  if (!trimmed) return "";
  const first = trimmed.charAt(0).toUpperCase();
  if (first === "Ñ") return "Ñ";
  const normalized = first.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/^[A-Z]$/.test(normalized)) {
    return normalized;
  }
  return "#";
}

/**
 * Normaliza la categoría gramatical para filtros generales (sustantivo, adjetivo, verbo, etc.).
 */
export function normalizePosCategory(pos: string | null | undefined): string | null {
  if (!pos) return null;
  const p = pos.toLowerCase();
  if (p === "propio" || p.includes("personaje")) return "propio";
  if (p.includes("sust") || p.includes("nombre")) return "sustantivo";
  if (p.includes("adj")) return "adjetivo";
  if (p.includes("verb") || p.startsWith("v.") || p === "v") return "verbo";
  if (p.includes("adv")) return "adverbio";
  return "otro";
}

/**
 * Obtiene el conjunto de letras iniciales disponibles en una lista de términos.
 */
export function getAvailableLetters(terms: GlossaryTerm[]): Set<string> {
  const letters = new Set<string>();
  for (const t of terms) {
    const l = getInitialLetter(t.form);
    if (l) letters.add(l);
  }
  return letters;
}

/**
 * Extrae y organiza los términos del vocabulario de un libro a partir de su manifiesto.
 */
export function extractGlossaryTerms(
  manifest: BookVocabManifest,
  savedForms = new Set<string>(),
  knownLemmas = new Set<string>(),
  consultedForms = new Set<string>(),
): GlossaryTerm[] {
  const terms: GlossaryTerm[] = [];
  const seenForms = new Set<string>();

  for (const form of manifest.forms) {
    if (seenForms.has(form)) continue;
    seenForms.add(form);

    const formLow = form.toLowerCase();
    // Sin ficha propia, la base clítica o de «-mente» que el manifiesto ya
    // guarda como llave (book-vocab la cuenta como cubierta): «librarlos»
    // es «librar», no una voz particular de la obra.
    const ownIndices = manifest.byForm[form] ?? manifest.byForm[formLow] ?? [];
    const baseForm = ownIndices.length
      ? undefined
      : [...cliticBaseForms(formLow), ...menteBaseForms(formLow)].find(
          (base) => (manifest.byForm[base] ?? []).length > 0,
        );
    const entryIndices = baseForm ? manifest.byForm[baseForm] : ownIndices;
    if (entryIndices.length > 0) {
      const matchedEntries = entryIndices
        .map((i) => manifest.entries[i])
        .filter((e): e is NonNullable<typeof e> => e != null);

      const learnable = matchedEntries.filter((e) => isLearnablePos(e.pos));
      const pool = learnable.length > 0 ? learnable : matchedEntries;

      // Entre homógrafos manda la lectura más común (mayor zipf): «vino»
      // no es un cultismo por tener también una acepción rara. Sin zipf, al final.
      pool.sort((a, b) => (b.zipf ?? -1) - (a.zipf ?? -1));
      const best = pool[0];

      if (best) {
        const isCultism =
          best.zipf != null && best.zipf < CULTISM_ZIPF_THRESHOLD;
        const lemma = best.lemma || form;
        const lemmaLow = lemma.toLowerCase();
        terms.push({
          form,
          lemma,
          pos: best.pos,
          zipf: best.zipf,
          isCultism,
          isSaved:
            savedForms.has(form) ||
            savedForms.has(formLow) ||
            savedForms.has(lemma) ||
            savedForms.has(lemmaLow),
          isKnown:
            knownLemmas.has(lemma) ||
            knownLemmas.has(lemmaLow) ||
            knownLemmas.has(form) ||
            knownLemmas.has(formLow),
          isConsulted:
            consultedForms.has(form) ||
            consultedForms.has(formLow) ||
            consultedForms.has(lemma) ||
            consultedForms.has(lemmaLow),
        });
        continue;
      }
    }

    // Término sin ficha en el catálogo: nombre propio, neologismo o voz de
    // la obra. Va a su propio grupo: sin medición no se sabe si es raro.
    const isCap = /^[A-ZÁÉÍÓÚÜÑ]/.test(form.trim());
    terms.push({
      form,
      lemma: form,
      pos: isCap ? "propio" : null,
      zipf: null,
      isCultism: false,
      isUnlisted: true,
      isSaved: savedForms.has(form) || savedForms.has(formLow),
      isKnown: knownLemmas.has(form) || knownLemmas.has(formLow),
      isConsulted: consultedForms.has(form) || consultedForms.has(formLow),
    });
  }

  return terms;
}

/**
 * Une las formas de un mismo lema en una sola entrada: «báquica», «báquicas»
 * y «báquico» son la voz «báquico». `form` pasa a ser el lema (lo que se
 * muestra, se busca en el diccionario y se guarda) y `forms` las formas de la
 * obra. Las formas sin ficha no tienen lema medido: solo se unen las que
 * comparten forma (sin distinguir mayúsculas). Manda la lectura más común
 * (mayor zipf), igual que entre homógrafos; los estados valen si cualquier
 * forma los tiene.
 */
export function groupGlossaryByLemma(terms: GlossaryTerm[]): GlossaryTerm[] {
  const groups = new Map<string, GlossaryTerm>();
  for (const t of terms) {
    const key = t.isUnlisted
      ? `u:${t.form.toLowerCase()}`
      : `l:${t.lemma.toLowerCase()}`;
    const prev = groups.get(key);
    if (!prev) {
      groups.set(key, {
        ...t,
        form: t.isUnlisted ? t.form : t.lemma,
        forms: [t.form],
      });
      continue;
    }
    const forms = prev.forms ?? [prev.form];
    if (!forms.includes(t.form)) forms.push(t.form);
    const better = (t.zipf ?? -1) > (prev.zipf ?? -1);
    groups.set(key, {
      ...prev,
      pos: better ? t.pos : prev.pos,
      zipf: better ? t.zipf : prev.zipf,
      isCultism: better ? t.isCultism : prev.isCultism,
      isSaved: prev.isSaved || t.isSaved,
      isKnown: prev.isKnown || t.isKnown,
      isConsulted: Boolean(prev.isConsulted || t.isConsulted),
      forms,
    });
  }
  for (const g of groups.values()) {
    const forms = g.forms ?? [g.form];
    // El lema si aparece tal cual en la obra; si no, la primera forma del
    // manifiesto. Nunca una forma que la obra no trae.
    g.bookForm = forms.includes(g.form) ? g.form : forms[0];
    forms.sort((a, b) => a.localeCompare(b, "es"));
  }
  return [...groups.values()];
}

/**
 * Filtra y ordena los términos del glosario según búsqueda, categoría y criterio de orden,
 * con soporte opcional para letra inicial y categoría gramatical.
 */
export function filterAndSortGlossary(
  terms: GlossaryTerm[],
  query: string,
  filter: GlossaryFilter,
  sort: GlossarySort,
  letter?: string | null,
  posCategory?: string | null,
): GlossaryTerm[] {
  const q = query.trim().toLowerCase();

  let list = terms;

  // Filtrado por búsqueda
  if (q.length > 0) {
    list = list.filter(
      (t) =>
        t.form.toLowerCase().includes(q) ||
        t.lemma.toLowerCase().includes(q) ||
        (t.forms ?? []).some((f) => f.toLowerCase().includes(q)),
    );
  }

  // Filtrado por categoría
  if (filter === "cultisms") {
    list = list.filter((t) => t.isCultism);
  } else if (filter === "unlisted") {
    list = list.filter((t) => t.isUnlisted);
  } else if (filter === "saved") {
    list = list.filter((t) => t.isSaved);
  } else if (filter === "consulted") {
    list = list.filter((t) => t.isConsulted);
  } else if (filter === "learning") {
    list = list.filter((t) => !t.isKnown && !t.isSaved);
  }

  // Filtrado por letra inicial
  if (letter) {
    list = list.filter((t) => getInitialLetter(t.form) === letter);
  }

  // Filtrado por categoría gramatical (POS)
  if (posCategory && posCategory !== "all") {
    list = list.filter((t) => normalizePosCategory(t.pos) === posCategory);
  }

  // Ordenación
  const sorted = [...list];
  if (sort === "rarity") {
    sorted.sort((a, b) => {
      // Las raras primero (menor Zipf). Nulos al principio como singulares
      const za = a.zipf ?? 0;
      const zb = b.zipf ?? 0;
      if (za !== zb) return za - zb;
      return a.form.localeCompare(b.form, "es");
    });
  } else if (sort === "frequency") {
    sorted.sort((a, b) => {
      // Mayor Zipf primero (frecuentes primero). Nulos al final
      const za = a.zipf ?? -1;
      const zb = b.zipf ?? -1;
      if (za !== zb) return zb - za;
      return a.form.localeCompare(b.form, "es");
    });
  } else if (sort === "alpha-desc") {
    sorted.sort((a, b) => b.form.localeCompare(a.form, "es"));
  } else {
    // Alfabético A–Z
    sorted.sort((a, b) => a.form.localeCompare(b.form, "es"));
  }

  return sorted;
}

/**
 * Traduce una medición Zipf a una etiqueta humana y serena. `unlisted`:
 * la forma no tiene ficha en el catálogo (`GlossaryTerm.isUnlisted`).
 */
export function formatZipfLabel(zipf: number | null, unlisted = false): string {
  if (unlisted) return "Sin ficha";
  if (zipf == null) return "Frecuencia sin medir";
  if (zipf < 2.5) return "Muy rara";
  if (zipf < CULTISM_ZIPF_THRESHOLD) return "Rara";
  if (zipf < 4.8) return "Poco frecuente";
  return "Frecuente";
}
