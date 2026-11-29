// «Preparar para leer sin conexión»: en un vistazo, qué falta para leer sin
// señal los libros en curso, cuánto pesa, y un botón que baja solo eso.
// Lazy: arrastra el motor de voz y los paquetes de diccionario.

import { useEffect, useMemo, useState } from "react";

import Dialog from "./Dialog";
import {
  DICTIONARY_PACKS,
  dictionaryPackStatus,
  ensureDictionaryPack,
  type DictLanguage,
} from "../lib/dictionaryPack";
import { KITTEN_MODEL_BYTES, KITTEN_VOICES_BYTES } from "../lib/kittenModel";
import { ensureKittenVoices, kittenTtsEngine } from "../lib/kittenTtsEngine";
import { hasKittenConsent } from "../lib/ttsSettings";
import {
  formatMegabytes,
  planOfflineKit,
  type KitBook,
  type KitDictionary,
} from "../lib/offline-kit";

const VOICE_BYTES = KITTEN_MODEL_BYTES + KITTEN_VOICES_BYTES;
const LANGS: DictLanguage[] = ["es", "en"];

export interface OfflineKitSheetProps {
  books: KitBook[];
  /** false (o un error) si el libro no se pudo bajar. */
  onDownloadBook: (hash: string) => Promise<boolean | void> | boolean | void;
  onClose: () => void;
}

export default function OfflineKitSheet({ books, onDownloadBook, onClose }: OfflineKitSheetProps) {
  const [dictionaries, setDictionaries] = useState<KitDictionary[] | null>(null);
  const [voiceInstalled, setVoiceInstalled] = useState<boolean | null>(null);
  // La voz pesa ~27 MB: solo se marca sola si el lector ya la aceptó.
  const [voiceWanted, setVoiceWanted] = useState(() => hasKittenConsent());
  const [working, setWorking] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[]>([]);

  // Sube al terminar «Dejar listo» para volver a revisar el dispositivo.
  const [checkKey, setCheckKey] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      Promise.all(LANGS.map((lang) => dictionaryPackStatus(lang))),
      kittenTtsEngine.isModelDownloaded().catch(() => false),
    ]).then(([statuses, voice]) => {
      if (cancelled) return;
      setDictionaries(
        LANGS.map((lang, i) => ({
          lang,
          installed: statuses[i].installed,
          bytes: DICTIONARY_PACKS[lang].bytes,
        })),
      );
      setVoiceInstalled(voice);
    });
    return () => {
      cancelled = true;
    };
  }, [checkKey]);

  const plan = useMemo(
    () =>
      dictionaries && voiceInstalled !== null
        ? planOfflineKit({
            books,
            dictionaries,
            voice: { wanted: voiceWanted, installed: voiceInstalled, bytes: VOICE_BYTES },
          })
        : null,
    [books, dictionaries, voiceInstalled, voiceWanted],
  );

  const prepare = async () => {
    if (!plan) return;
    const problems: string[] = [];
    for (const book of plan.booksToDownload) {
      setWorking(`Bajando «${book.title}»…`);
      const ok = await Promise.resolve(onDownloadBook(book.hash)).catch(() => false);
      if (ok === false) problems.push(`«${book.title}»`);
    }
    for (const dict of plan.dictionariesToInstall) {
      setWorking(`Instalando el diccionario (${dict.lang === "es" ? "español" : "inglés"})…`);
      const result = await ensureDictionaryPack(dict.lang).catch(() => "failed" as const);
      if (result === "failed" || result === "skipped") {
        problems.push(`el diccionario de ${dict.lang === "es" ? "español" : "inglés"}`);
      }
    }
    if (plan.voiceBytes > 0) {
      setWorking("Bajando la voz neural…");
      try {
        await kittenTtsEngine.downloadModelWithProgress();
        if (!(await ensureKittenVoices())) problems.push("la voz neural");
      } catch {
        problems.push("la voz neural");
      }
    }
    setFailed(problems);
    setWorking(null);
    setCheckKey((key) => key + 1);
  };

  const bookLabel = (n: number) => `${n} ${n === 1 ? "libro" : "libros"}`;

  return (
    <Dialog label="Preparar para leer sin conexión" onClose={onClose}>
      <div className="sheet-head">
        <strong className="sheet-title">Leer sin conexión</strong>
        <button type="button" className="btn--quiet" onClick={onClose} data-autofocus>
          Cerrar
        </button>
      </div>

      {plan === null ? (
        <p className="meta" role="status">
          Revisando este dispositivo…
        </p>
      ) : (
        <>
          <ul className="offline-kit-list">
            <li data-ok={plan.booksToDownload.length === 0 || undefined}>
              <strong>Tus libros en curso</strong>
              <span className="meta">
                {books.length === 0
                  ? "No tienes libros empezados."
                  : plan.booksToDownload.length === 0
                    ? `${bookLabel(books.length)} en este dispositivo.`
                    : `Faltan ${bookLabel(plan.booksToDownload.length)} por bajar de tu cuenta.`}
                {plan.booksUnavailable.length
                  ? ` ${bookLabel(plan.booksUnavailable.length)} solo en papel o sin archivo en la nube.`
                  : ""}
              </span>
            </li>
            <li data-ok={plan.dictionariesToInstall.length === 0 || undefined}>
              <strong>Diccionario sin red</strong>
              <span className="meta">
                {plan.dictionariesToInstall.length === 0
                  ? "Listo para los idiomas de tus libros."
                  : `Falta ${plan.dictionariesToInstall
                      .map((d) => `${d.lang === "es" ? "español" : "inglés"} (${formatMegabytes(d.bytes)})`)
                      .join(" y ")}.`}
              </span>
            </li>
            <li data-ok={voiceInstalled || undefined}>
              <strong>Voz neural sin red</strong>
              {voiceInstalled ? (
                <span className="meta">Lista en este dispositivo.</span>
              ) : (
                <label className="offline-kit-voice">
                  <input
                    type="checkbox"
                    checked={voiceWanted}
                    onChange={(event) => setVoiceWanted(event.target.checked)}
                  />
                  <span className="meta">
                    Incluirla (descarga única de {formatMegabytes(VOICE_BYTES)}). Sin ella, el audio usa la
                    voz del sistema.
                  </span>
                </label>
              )}
            </li>
          </ul>

          {working ? (
            <p className="meta" role="status">
              {working}
            </p>
          ) : plan.ready ? (
            <p className="offline-kit-ready" role="status">
              Listo para leer sin señal.
            </p>
          ) : (
            <button type="button" className="btn btn--primary" onClick={() => void prepare()}>
              Dejar listo sin conexión
              {plan.knownBytes > 0 ? ` · ${formatMegabytes(plan.knownBytes)}` : ""}
              {plan.booksToDownload.length ? ` + ${bookLabel(plan.booksToDownload.length)}` : ""}
            </button>
          )}
          {failed.length && !working ? (
            <p className="meta" role="alert">
              No se pudo bajar {failed.join(", ")}. Revisa la conexión e inténtalo de nuevo.
            </p>
          ) : null}
        </>
      )}
    </Dialog>
  );
}
