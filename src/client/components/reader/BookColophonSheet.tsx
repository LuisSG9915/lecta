// «Colofón»: la página final de imprenta de cada lectura. Reúne fechas,
// tiempo leído, las palabras que dejó el libro y los pasajes subrayados, y
// guarda en dos o cuatro líneas lo que el lector quiere recordar. Sin
// métricas de rendimiento: es un cierre, no un examen.

import { useEffect, useState } from "react";

import Dialog from "../Dialog";
import { makeColophon } from "../../lib/annotations";
import { downloadBookMarkdown } from "../../lib/export";
import {
  captureDbScope,
  listAnnotations,
  listIntervals,
  listSavedWords,
  saveAnnotation,
  type SavedAnnotation,
} from "../../lib/idb";
import { pushAnnotationsToServer } from "../../lib/reading-sync";

export type ColophonData = {
  startedAt: number | null;
  endedAt: number | null;
  minutes: number;
  words: string[];
  passages: string[];
  passageCount: number;
  impression: string;
};

const WORDS_SHOWN = 8;
const PASSAGES_SHOWN = 2;

/** Resume lo leído de un libro para el colofón (puro, para probarlo). */
export function summarizeColophon(input: {
  intervals: { startedAt: number; endedAt: number }[];
  words: { form: string; savedAt: number; deleted?: boolean }[];
  annotations: SavedAnnotation[];
}): ColophonData {
  const starts = input.intervals.map((i) => i.startedAt).filter((n) => n > 0);
  const ends = input.intervals.map((i) => i.endedAt).filter((n) => n > 0);
  const ms = input.intervals.reduce((sum, i) => sum + Math.max(0, i.endedAt - i.startedAt), 0);
  const words = input.words
    .filter((w) => !w.deleted && w.form.trim())
    .sort((a, b) => a.savedAt - b.savedAt)
    .map((w) => w.form.trim());
  const passages = input.annotations
    .filter((a) => a.kind === "passage" && !a.deleted && a.text?.trim())
    .sort((a, b) => a.sectionIndex - b.sectionIndex || a.createdAt - b.createdAt);
  const colophon = input.annotations.find((a) => a.kind === "colophon" && !a.deleted);
  return {
    startedAt: starts.length ? Math.min(...starts) : null,
    endedAt: ends.length ? Math.max(...ends) : null,
    minutes: Math.round(ms / 60_000),
    words: [...new Set(words)].slice(0, WORDS_SHOWN),
    passages: passages.slice(0, PASSAGES_SHOWN).map((a) => a.text!.trim()),
    passageCount: passages.length,
    impression: colophon?.note ?? "",
  };
}

const dateLabel = (ms: number | null) =>
  ms
    ? new Date(ms).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" })
    : null;

const durationLabel = (minutes: number) => {
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};

export interface BookColophonSheetProps {
  bookHash: string;
  title: string;
  author?: string;
  /** Sección donde queda la impresión (la última leída). */
  sectionIndex: number;
  onClose: () => void;
  /** Abre el Ex-libris con las palabras y el tiempo del libro. */
  onOpenExlibris?: () => void;
}

export default function BookColophonSheet({
  bookHash,
  title,
  author,
  sectionIndex,
  onClose,
  onOpenExlibris,
}: BookColophonSheetProps) {
  const [data, setData] = useState<ColophonData | null>(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const scope = captureDbScope();
    void Promise.all([
      listIntervals(scope).catch(() => []),
      listSavedWords(undefined, scope).catch(() => []),
      listAnnotations(bookHash, scope).catch(() => []),
    ]).then(([intervals, words, annotations]) => {
      if (cancelled) return;
      const summary = summarizeColophon({
        intervals: intervals.filter((i) => i.bookHash === bookHash),
        words: words.filter((w) => w.bookHash === bookHash),
        annotations,
      });
      setData(summary);
      setDraft(summary.impression);
    });
    return () => {
      cancelled = true;
    };
  }, [bookHash]);

  const saveImpression = async () => {
    setSaving(true);
    const scope = captureDbScope();
    try {
      const saved = await saveAnnotation(makeColophon(bookHash, sectionIndex, draft), scope);
      void pushAnnotationsToServer([saved], scope);
      setData((prev) => (prev ? { ...prev, impression: saved.note ?? "" } : prev));
      setStatus("Guardada en tu cuaderno de este libro.");
    } catch {
      setStatus("No se pudo guardar. Intenta de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  const started = dateLabel(data?.startedAt ?? null);
  const ended = dateLabel(data?.endedAt ?? null);

  return (
    <Dialog label={`Colofón de ${title}`} onClose={onClose} className="colophon-sheet">
      <div className="sheet-head">
        <strong className="sheet-title">Colofón</strong>
        <button type="button" className="btn--quiet" onClick={onClose} data-autofocus>
          Cerrar
        </button>
      </div>

      <header className="colophon-head">
        <h2 className="colophon-title">{title}</h2>
        {author ? <p className="colophon-author">{author}</p> : null}
      </header>

      {data === null ? (
        <p className="meta" role="status">
          Componiendo el colofón…
        </p>
      ) : (
        <>
          <p className="colophon-imprint">
            {started && ended
              ? started === ended
                ? `Leído el ${started}`
                : `Leído del ${started} al ${ended}`
              : "Leído en Lecta"}
            {data.minutes > 0 ? ` · ${durationLabel(data.minutes)} de lectura` : ""}
          </p>

          <section className="colophon-section">
            <label htmlFor="colophon-impression" className="colophon-label">
              ¿Qué idea o sensación quieres recordar de este libro?
            </label>
            <textarea
              id="colophon-impression"
              rows={3}
              maxLength={1000}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setStatus("");
              }}
              placeholder="Dos o tres líneas para ti, dentro de unos años."
            />
            <div className="colophon-row">
              <button
                type="button"
                className="btn btn--primary"
                disabled={saving || draft.trim() === data.impression.trim()}
                onClick={() => void saveImpression()}
              >
                Guardar impresión
              </button>
              {status ? (
                <span className="meta" role="status">
                  {status}
                </span>
              ) : null}
            </div>
          </section>

          {data.words.length ? (
            <section className="colophon-section">
              <h3 className="colophon-label">Las palabras que te dejó</h3>
              <p className="colophon-words">{data.words.join(" · ")}</p>
            </section>
          ) : null}

          {data.passages.length ? (
            <section className="colophon-section">
              <h3 className="colophon-label">
                Tus subrayados{data.passageCount > data.passages.length ? ` (${data.passageCount})` : ""}
              </h3>
              {data.passages.map((text) => (
                <blockquote key={text} className="colophon-quote">
                  {text}
                </blockquote>
              ))}
            </section>
          ) : null}

          <div className="colophon-actions">
            <button
              type="button"
              className="btn--quiet"
              onClick={() => void downloadBookMarkdown(bookHash, title)}
            >
              Exportar cuaderno (.md)
            </button>
            {onOpenExlibris ? (
              <button type="button" className="btn--quiet" onClick={onOpenExlibris}>
                Crear Ex-libris
              </button>
            ) : null}
          </div>
        </>
      )}
    </Dialog>
  );
}
