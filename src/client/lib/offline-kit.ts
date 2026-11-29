// «Maleta sin conexión»: qué falta para leer sin señal los libros en curso
// (archivo en el dispositivo, diccionario de su idioma y, si se quiere, la
// voz neural) y cuánto pesa. Puro: la hoja consulta el estado y descarga.

export type KitBook = {
  hash: string;
  title: string;
  language?: string;
  /** Solo en la nube: hay que bajarlo a este dispositivo. */
  remoteOnly: boolean;
  /** Se puede bajar (no es «solo papel» ni libro sin archivo en el plan Gratis). */
  downloadable: boolean;
};

export type KitDictionary = { lang: "es" | "en"; installed: boolean; bytes: number };

export type OfflineKitPlan = {
  booksToDownload: KitBook[];
  /** Libros en curso que no se pueden bajar (solo papel o sin archivo). */
  booksUnavailable: KitBook[];
  dictionariesToInstall: KitDictionary[];
  voiceBytes: number;
  /** Bytes conocidos que faltan (libros aparte: su peso no se conoce antes). */
  knownBytes: number;
  ready: boolean;
};

export function planOfflineKit(input: {
  books: KitBook[];
  dictionaries: KitDictionary[];
  voice: { wanted: boolean; installed: boolean; bytes: number };
}): OfflineKitPlan {
  const pending = input.books.filter((book) => book.remoteOnly);
  const booksToDownload = pending.filter((book) => book.downloadable);
  const booksUnavailable = pending.filter((book) => !book.downloadable);
  const langs = new Set(input.books.map((book) => (book.language ?? "").slice(0, 2)));
  const dictionariesToInstall = input.dictionaries.filter(
    (dict) => !dict.installed && langs.has(dict.lang),
  );
  const voiceBytes = input.voice.wanted && !input.voice.installed ? input.voice.bytes : 0;
  const knownBytes = dictionariesToInstall.reduce((sum, d) => sum + d.bytes, 0) + voiceBytes;
  return {
    booksToDownload,
    booksUnavailable,
    dictionariesToInstall,
    voiceBytes,
    knownBytes,
    ready: booksToDownload.length === 0 && dictionariesToInstall.length === 0 && voiceBytes === 0,
  };
}

export function formatMegabytes(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb < 1 ? "menos de 1 MB" : `${mb < 10 ? mb.toFixed(1).replace(".", ",") : Math.round(mb)} MB`;
}
