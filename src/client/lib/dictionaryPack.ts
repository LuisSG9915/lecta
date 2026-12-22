// Diccionario local descargable: un paquete por idioma (es/en), cada
// uno en su propia base IndexedDB `lecta-dict-<lang>` — separadas para
// que la reinstalación de una versión nueva purgue solo su idioma.
// Compartidas entre cuentas porque es dato de referencia público
// (Wikcionario en español vía kaikki.org, CC BY-SA 4.0 + GFDL), no
// dato del usuario.
//
// Espejo del patrón del modelo de voz (kittenModel.ts): URL versionada
// con caché inmutable, SHA-256 verificado ANTES de escribir y marca de
// instalación (meta) solo al completar — una descarga a medias nunca
// cuenta como instalada y se reintenta en la próxima apertura.
//
// El disparo es automático al abrir un libro es/en (Reader.tsx); la
// consulta entra en la cadena de lookupWordRaw tras la caché/cuaderno
// del lector y antes del banco de calibración y de la red.

import { generateLookupCandidates } from "../../shared/word-form";
import type { LexiconEntry } from "../../shared/lexicon";
import {
  closeDictDbsForTests,
  dictDb,
  installPackData,
  type DictInstallRequest,
  type DictInstallResult,
  type DictLanguage,
  type DictionaryPackInfo,
} from "./dictionary-install";

export type { DictLanguage, DictionaryPackInfo };

// Los hashes salen de scripts/lexicon-pack.mjs; regenerar el paquete =
// subir la versión (la URL lleva vN) y pegar el nuevo hash aquí.
export const DICTIONARY_PACKS: Record<DictLanguage, DictionaryPackInfo> = {
  es: {
    url: "/dict/dict-es-v7.bin",
    sha256: "516f010b9c799c782522383fb5bedf0af52c02ecfae4fe027834df3635ca92ec",
    bytes: 5_014_192,
    version: 7,
    lemmas: 126_905,
    forms: 336_259,
  },
  en: {
    url: "/dict/dict-en-v7.bin",
    sha256: "bfc9c115dd39c0f35c77261014cf137b7b53447e12da4e72d8fd2553a556d8cd",
    bytes: 788_684,
    version: 7,
    lemmas: 20_344,
    forms: 57_675,
  },
};

// Idiomas ya instalados en esta sesión (la meta se lee una sola vez por
// idioma; el lookup de cada palabra nunca vuelve a pagar esa lectura).
const installedCache = new Map<DictLanguage, boolean>();

export interface DictionaryPackStatus {
  installed: boolean;
  version?: number;
  entries?: number;
  forms?: number;
  installedAt?: number;
}

export async function dictionaryPackStatus(
  lang: DictLanguage,
): Promise<DictionaryPackStatus> {
  try {
    const db = await dictDb(lang);
    const meta = await db.get("meta", "pack");
    const installed = meta?.version === DICTIONARY_PACKS[lang].version;
    installedCache.set(lang, installed);
    return installed
      ? {
          installed: true,
          version: meta.version,
          entries: meta.entries,
          forms: meta.forms,
          installedAt: meta.installedAt,
        }
      : { installed: false };
  } catch {
    return { installed: false };
  }
}

const inFlight = new Map<DictLanguage, Promise<DictPackResult>>();

export type DictPackResult = DictInstallResult | "already" | "skipped";

/**
 * Descarga e instala el paquete del idioma si falta. Silencioso por
 * diseño: con ahorro de datos, sin conexión o fetch viejo devuelve
 * "skipped"/"failed" y la lectura sigue igual — el próximo intento
 * retoma desde cero (la meta solo se escribe al final).
 */
export function ensureDictionaryPack(lang: DictLanguage): Promise<DictPackResult> {
  const pack = DICTIONARY_PACKS[lang];
  if (!pack) return Promise.resolve("skipped");
  const running = inFlight.get(lang);
  if (running) return running;
  const task = installPack(lang, pack).finally(() => inFlight.delete(lang));
  inFlight.set(lang, task);
  return task;
}

async function installPack(
  lang: DictLanguage,
  pack: DictionaryPackInfo,
): Promise<DictPackResult> {
  const status = await dictionaryPackStatus(lang);
  if (status.installed) return "already";
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    return "skipped";
  const connection = (navigator as { connection?: { saveData?: boolean } })
    .connection;
  if (connection?.saveData) return "skipped";

  let response: Response;
  try {
    response = await fetch(pack.url, { credentials: "same-origin" });
    if (!response.ok || !response.body) return "failed";
  } catch {
    return "failed";
  }

  try {
    const compressed = await response.arrayBuffer();
    if (pack.bytes && compressed.byteLength !== pack.bytes) return "failed";
    const result = await runInstall(lang, pack, compressed);
    if (result === "installed") installedCache.set(lang, true);
    return result;
  } catch (err) {
    console.warn("[Lecta dict] instalación del paquete falló:", err);
    return "failed";
  }
}

// Descomprimir y escribir ~460 000 filas bloqueaba el hilo principal cerca
// de un minuto (tareas de ~200 ms en un Z Flip5). La descarga se queda aquí:
// la app Android sustituye `window.fetch` para /dict/ (platform/native.ts).
function runInstall(
  lang: DictLanguage,
  pack: DictionaryPackInfo,
  data: ArrayBuffer,
): Promise<DictInstallResult> {
  if (typeof Worker === "undefined") return installPackData(lang, pack, data);
  const worker = new Worker(new URL("../workers/dictionary-pack.worker.ts", import.meta.url), {
    type: "module",
  });
  return new Promise<DictInstallResult>((resolve) => {
    worker.onmessage = (event: MessageEvent<DictInstallResult>) => resolve(event.data);
    worker.onerror = () => resolve("failed");
    const request: DictInstallRequest = { lang, pack, data };
    worker.postMessage(request, [data]);
  }).finally(() => worker.terminate());
}

/**
 * Resuelve una forma contra el paquete instalado. Devuelve una
 * LexiconEntry sin entryId (el dato local no conoce el id del catálogo)
 * o null si el idioma no está instalado / la palabra no está.
 */
export async function lookupDictionaryPack(
  form: string,
  lang: DictLanguage,
): Promise<LexiconEntry | null> {
  if (installedCache.get(lang) !== true) {
    const status = await dictionaryPackStatus(lang);
    if (!status.installed) return null;
  }
  const db = await dictDb(lang).catch(() => null);
  if (!db) return null;
  for (const candidate of generateLookupCandidates(form, lang)) {
    try {
      const direct = await db.get("entries", `${lang}:${candidate}`);
      if (direct?.defs?.length)
        return toLexiconEntry(candidate, direct);
      const linked = await db.get("forms", `${lang}:${candidate}`);
      if (linked) {
        const entry = await db.get("entries", `${lang}:${linked.lemma}`);
        if (entry?.defs?.length) return toLexiconEntry(linked.lemma, entry);
      }
    } catch {
      return null;
    }
  }
  return null;
}

function toLexiconEntry(
  lemma: string,
  row: { pos: string | null; defs: string[]; ipa?: string; ex?: string[] },
): LexiconEntry {
  return {
    entryId: null,
    lemma,
    pos: row.pos,
    freqRank: null,
    zipf: null,
    ipa: row.ipa || null,
    senses: row.defs.map((definition, index) => ({
      definition,
      example: row.ex?.[index] || null,
      senseOrder: index + 1,
    })),
  };
}

// ── soporte de pruebas ──────────────────────────────────────────────
export async function __resetDictionaryPackForTests(): Promise<void> {
  installedCache.clear();
  inFlight.clear();
  await closeDictDbsForTests();
}
