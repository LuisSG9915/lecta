// Escritura del diccionario local en IndexedDB (ver dictionaryPack.ts). Sin
// DOM ni red: corre en workers/dictionary-pack.worker.ts y, donde no hay
// Worker, en el hilo principal.

import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export type DictLanguage = "es" | "en";

export interface DictionaryPackInfo {
  url: string;
  sha256: string;
  bytes: number;
  version: number;
  lemmas: number;
  forms: number;
}

const DB_VERSION = 1;
const FLUSH_ROWS = 5_000;
const dbName = (lang: DictLanguage) => `lecta-dict-${lang}`;

interface DictDB extends DBSchema {
  entries: { key: string; value: { key: string; pos: string | null; defs: string[]; ipa?: string; ex?: string[] } };
  forms: { key: string; value: { key: string; lemma: string } };
  meta: {
    key: string;
    value: {
      key: string;
      version: number;
      sha256: string;
      entries: number;
      forms: number;
      installedAt: number;
    };
  };
}

const dbPromises = new Map<DictLanguage, Promise<IDBPDatabase<DictDB>>>();

export function dictDb(lang: DictLanguage): Promise<IDBPDatabase<DictDB>> {
  let promise = dbPromises.get(lang);
  if (!promise) {
    promise = openDB<DictDB>(dbName(lang), DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("entries"))
          db.createObjectStore("entries", { keyPath: "key" });
        if (!db.objectStoreNames.contains("forms"))
          db.createObjectStore("forms", { keyPath: "key" });
        if (!db.objectStoreNames.contains("meta"))
          db.createObjectStore("meta", { keyPath: "key" });
      },
    });
    dbPromises.set(lang, promise);
  }
  return promise;
}

export async function closeDictDbsForTests(): Promise<void> {
  for (const promise of dbPromises.values()) (await promise).close();
  dbPromises.clear();
}

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));

// Lee la respuesta línea a línea sin materializar el archivo entero:
// blob → gzip → utf8 → troceo por \n arrastrando el resto.
async function* packLines(body: ReadableStream<Uint8Array>) {
  const stream = body
    .pipeThrough(
      new DecompressionStream("gzip") as unknown as TransformStream<
        Uint8Array,
        Uint8Array
      >,
    )
    .pipeThrough(
      new TextDecoderStream() as unknown as TransformStream<
        Uint8Array,
        string
      >,
    );
  const reader = stream.getReader();
  let tail = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = tail + value;
      const lines = chunk.split("\n");
      tail = lines.pop() ?? "";
      for (const line of lines) if (line) yield line;
    }
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}

export type DictInstallResult = "installed" | "failed";

export interface DictInstallRequest {
  lang: DictLanguage;
  pack: DictionaryPackInfo;
  data: ArrayBuffer;
}

export async function installPackData(
  lang: DictLanguage,
  pack: DictionaryPackInfo,
  compressed: ArrayBuffer,
): Promise<DictInstallResult> {
  try {
    const digest = await sha256Hex(compressed);
    if (digest !== pack.sha256) return "failed";

    const db = await dictDb(lang);
    // Versión nueva: purga el idioma antes de reescribir (la base es
    // solo de este idioma, así que no toca al otro paquete).
    await db.clear("entries");
    await db.clear("forms");

    let headerSeen = false;
    const stats = { entries: 0, forms: 0 };
    const batch: { entries: DictDB["entries"]["value"][]; forms: DictDB["forms"]["value"][] } = {
      entries: [],
      forms: [],
    };
    const flush = async () => {
      if (!batch.entries.length && !batch.forms.length) return;
      const tx = db.transaction(["entries", "forms"], "readwrite");
      for (const value of batch.entries) void tx.objectStore("entries").put(value);
      for (const value of batch.forms) void tx.objectStore("forms").put(value);
      batch.entries = [];
      batch.forms = [];
      await tx.done;
      await yieldToMain();
    };

    // Response.body da el ReadableStream sin pedir Blob.stream()
    // (ausente en jsdom y en WebViews viejos).
    const streamBody = new Response(compressed).body;
    if (!streamBody) return "failed";
    for await (const line of packLines(streamBody)) {
      if (!headerSeen) {
        if (!line.startsWith(`#lecta-dict v${pack.version} ${lang}`)) return "failed";
        headerSeen = true;
        continue;
      }
      const cols = line.split("\t");
      if (cols[0] === "E" && cols.length >= 4) {
        // cols[5] (v7): un ejemplo por acepción, alineado con defs; las
        // líneas v5/v6 (5 cols) no lo traen.
        const rawDefs = cols[3].split("\x1F");
        const rawEx = (cols[5] ?? "").split("\x1F");
        const defs: string[] = [];
        const ex: string[] = [];
        rawDefs.forEach((d, i) => {
          if (!d) return;
          defs.push(d);
          ex.push(rawEx[i] ?? "");
        });
        if (!defs.length) continue;
        batch.entries.push({
          key: `${lang}:${cols[1]}`,
          pos: cols[2] || null,
          defs,
          ipa: cols[4] || undefined,
          ex: ex.some(Boolean) ? ex : undefined,
        });
        stats.entries += 1;
      } else if (cols[0] === "F" && cols.length === 3) {
        batch.forms.push({ key: `${lang}:${cols[1]}`, lemma: cols[2] });
        stats.forms += 1;
      }
      if (batch.entries.length + batch.forms.length >= FLUSH_ROWS) await flush();
    }
    if (!headerSeen) return "failed";
    await flush();
    // Marca de instalación al final: solo una descarga completa cuenta.
    await db.put("meta", {
      key: "pack",
      version: pack.version,
      sha256: pack.sha256,
      entries: stats.entries,
      forms: stats.forms,
      installedAt: Date.now(),
    });
    return "installed";
  } catch (err) {
    console.warn("[Lecta dict] instalación del paquete falló:", err);
    return "failed";
  }
}
