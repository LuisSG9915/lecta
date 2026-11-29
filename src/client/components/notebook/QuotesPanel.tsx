// Pestaña «Citas y Hallazgos» (Fase 5, V2): pasajes guardados con tarjeta de
// cita, copiar, exportar y eliminar. Se puede buscar, filtrar por libro y
// tinta, anotar al margen y volver al pasaje en el libro.

import { useMemo, useRef, useState } from "react";

import { triggerHaptic } from "../../lib/haptics";
import { normalizeSearchText } from "../../lib/search-text";
import { INK_TONES, inkLabel, loadInkLegend, saveInkLegend, type InkLegend } from "../../lib/ink-legend";

import type { PassageTone } from "../../lib/annotations";
import type { SavedAnnotation } from "../../lib/idb";
import type { ClippingImportPlan } from "../../lib/kindle-clippings";

export type QuoteCardRequest = {
  text: string;
  bookTitle?: string;
  author?: string;
  chapterTitle?: string;
  highlightWord?: string;
  gloss?: string;
};

export type QuoteFilter = {
  query: string;
  book: string;
  tone: PassageTone | "all";
};


// Las citas sin color son anteriores a las tintas: se pintaban en ámbar.
export const quoteTone = (quote: SavedAnnotation): PassageTone => quote.color ?? "amber";

export function filterQuotes(
  quotes: SavedAnnotation[],
  filter: QuoteFilter,
  bookTitle: (hash: string | undefined) => string,
): SavedAnnotation[] {
  const needle = normalizeSearchText(filter.query.trim());
  return quotes.filter((quote) => {
    if (filter.book !== "all" && quote.bookHash !== filter.book) return false;
    if (filter.tone !== "all" && quoteTone(quote) !== filter.tone) return false;
    if (!needle) return true;
    const haystack = normalizeSearchText(
      [quote.text, quote.note, bookTitle(quote.bookHash)].filter(Boolean).join(" "),
    );
    return haystack.includes(needle);
  });
}

type QuotesPanelProps = {
  /** null mientras carga. */
  quotes: SavedAnnotation[] | null;
  bookTitle: (hash: string | undefined) => string;
  bookAuthor: (hash: string | undefined) => string | undefined;
  onExport: (visible: SavedAnnotation[], format: "csv" | "md") => void;
  onCopy: (text: string) => void;
  onRemove: (item: SavedAnnotation) => void;
  onQuoteCard: (request: QuoteCardRequest) => void;
  /** Guarda la nota; true si quedó guardada. */
  onSaveNote: (item: SavedAnnotation, note: string) => Promise<boolean>;
  /** Sin él (o si devuelve false) no se ofrece volver al libro. */
  canOpen?: (item: SavedAnnotation) => boolean;
  onOpen?: (item: SavedAnnotation) => void;
  /** Importación de My Clippings.txt: vista previa pendiente de confirmar. */
  clipPlan?: ClippingImportPlan | null;
  clipStatus?: string;
  onPickClippings?: (file: File) => void;
  onConfirmClippings?: () => void;
  onCancelClippings?: () => void;
};

export function clippingPlanSummary(plan: ClippingImportPlan): string {
  const parts = [
    `${plan.passages.length} cita(s) nueva(s) de ${plan.matchedBooks} libro(s) de tu Biblioteca`,
  ];
  if (plan.unmatched > 0) {
    parts.push(`${plan.unmatched} de ${plan.unmatchedBooks} libro(s) que no tienes aquí se quedan fuera`);
  }
  if (plan.duplicates > 0) parts.push(`${plan.duplicates} ya estaban`);
  return `${parts.join(" · ")}.`;
}

export function QuotesPanel({
  quotes,
  bookTitle,
  bookAuthor,
  onExport,
  onCopy,
  onRemove,
  onQuoteCard,
  onSaveNote,
  canOpen,
  onOpen,
  clipPlan,
  clipStatus,
  onPickClippings,
  onConfirmClippings,
  onCancelClippings,
}: QuotesPanelProps) {
  const clipInputRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<QuoteFilter>({ query: "", book: "all", tone: "all" });
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  // Qué significa cada tinta para el lector («Salvia · Idea»).
  const [legend, setLegend] = useState<InkLegend>(() => loadInkLegend());
  const renameInk = (tone: PassageTone, name: string) => {
    setLegend((prev) => {
      const next = { ...prev, [tone]: name.slice(0, 24) };
      saveInkLegend(next);
      return next;
    });
  };

  const books = useMemo(() => {
    const seen = new Map<string, string>();
    for (const quote of quotes ?? []) {
      if (!seen.has(quote.bookHash)) seen.set(quote.bookHash, bookTitle(quote.bookHash));
    }
    return [...seen].sort((a, b) => a[1].localeCompare(b[1], "es"));
  }, [quotes, bookTitle]);

  const tones = useMemo(() => {
    const present = new Set((quotes ?? []).map(quoteTone));
    return INK_TONES.filter((tone) => present.has(tone.id));
  }, [quotes]);

  const visible = useMemo(
    () => (quotes ? filterQuotes(quotes, filter, bookTitle) : null),
    [quotes, filter, bookTitle],
  );
  const filtering = filter.query.trim() !== "" || filter.book !== "all" || filter.tone !== "all";

  const startEdit = (quote: SavedAnnotation) => {
    setEditingKey(quote.key);
    setDraft(quote.note ?? "");
  };

  const saveNote = async (quote: SavedAnnotation) => {
    setSavingNote(true);
    const ok = await onSaveNote(quote, draft);
    setSavingNote(false);
    if (ok) setEditingKey(null);
  };

  const countLabel = !quotes
    ? "Cargando…"
    : filtering && visible
      ? `${visible.length} de ${quotes.length} cita(s)`
      : `${quotes.length} cita(s) guardada(s)`;

  return (
    <section aria-label="Citas guardadas">
      <div className="nb-actions-bar">
        <span className="meta">{countLabel}</span>
        {visible && visible.length > 0 ? (
          <span className="nb-quote-exports">
            <button type="button" className="btn--quiet" onClick={() => onExport(visible, "md")}>
              Exportar .md
            </button>
            <button type="button" className="btn--quiet" onClick={() => onExport(visible, "csv")}>
              Exportar CSV
            </button>
          </span>
        ) : null}
      </div>

      {onPickClippings ? (
        <div className="nb-clippings">
          <input
            ref={clipInputRef}
            type="file"
            accept=".txt,text/plain"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onPickClippings(file);
            }}
          />
          {clipPlan ? (
            <div className="nb-clippings-preview" role="status">
              <p className="meta">{clippingPlanSummary(clipPlan)}</p>
              <div className="nb-quote-actions">
                <button type="button" className="btn btn--primary" onClick={() => onConfirmClippings?.()}>
                  Importar {clipPlan.passages.length} cita(s)
                </button>
                <button type="button" className="btn--quiet" onClick={() => onCancelClippings?.()}>
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn--quiet"
              onClick={() => clipInputRef.current?.click()}
            >
              Importar subrayados de Kindle (My Clippings.txt)
            </button>
          )}
          {clipStatus && !clipPlan ? (
            <p className="meta" role="status">
              {clipStatus}
            </p>
          ) : null}
        </div>
      ) : null}

      {quotes && quotes.length > 0 ? (
        <div className="nb-tools">
          <label className="nb-search">
            <span className="visually-hidden">Buscar en tus citas</span>
            <input
              type="search"
              value={filter.query}
              onChange={(event) => setFilter((prev) => ({ ...prev, query: event.target.value }))}
              placeholder="Buscar en citas, notas o libro…"
              autoComplete="off"
            />
          </label>
          {books.length > 1 || tones.length > 1 ? (
            <div className="nb-tools-row">
              {tones.length > 1 ? (
                <div className="nb-filters" role="group" aria-label="Filtrar por tinta">
                  <button
                    type="button"
                    className="theme-option"
                    data-active={filter.tone === "all" || undefined}
                    aria-pressed={filter.tone === "all"}
                    onClick={() => setFilter((prev) => ({ ...prev, tone: "all" }))}
                  >
                    Todas
                  </button>
                  {tones.map((tone) => (
                    <button
                      key={tone.id}
                      type="button"
                      className="theme-option nb-tone-option"
                      data-tone={tone.id}
                      data-active={filter.tone === tone.id || undefined}
                      aria-pressed={filter.tone === tone.id}
                      aria-label={`Tinta ${inkLabel(tone.id, legend)}`}
                      onClick={() => setFilter((prev) => ({ ...prev, tone: tone.id }))}
                    >
                      <span className="nb-tone-swatch" aria-hidden="true" />
                      {legend[tone.id]}
                    </button>
                  ))}
                </div>
              ) : null}
              {books.length > 1 ? (
                <div className="nb-book-filter">
                  <label htmlFor="nb-quote-book-select" className="visually-hidden">
                    Filtrar citas por libro
                  </label>
                  <select
                    id="nb-quote-book-select"
                    className="nb-select"
                    value={filter.book}
                    onChange={(event) => setFilter((prev) => ({ ...prev, book: event.target.value }))}
                  >
                    <option value="all">Todos los libros</option>
                    {books.map(([hash, title]) => (
                      <option key={hash} value={hash}>
                        {title}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          ) : null}
          <details className="nb-ink-legend">
            <summary>Qué significa cada tinta</summary>
            <div className="nb-ink-legend-fields">
              {INK_TONES.map((tone) => (
                <label key={tone.id} className="nb-tone-option" data-tone={tone.id}>
                  <span className="nb-tone-swatch" aria-hidden="true" />
                  <span>{tone.color}</span>
                  <input
                    type="text"
                    value={legend[tone.id]}
                    maxLength={24}
                    onChange={(event) => renameInk(tone.id, event.target.value)}
                    onBlur={(event) => {
                      if (!event.target.value.trim()) renameInk(tone.id, loadInkLegend()[tone.id]);
                    }}
                    aria-label={`Nombre de la tinta ${tone.color}`}
                  />
                </label>
              ))}
            </div>
          </details>
        </div>
      ) : null}

      {quotes === null || visible === null ? (
        <p className="meta">Leyendo tus citas…</p>
      ) : quotes.length === 0 ? (
        <p className="nb-empty">
          Aún no has guardado citas.
          <br />
          Al leer, selecciona cualquier fragmento que te conmueva para guardarlo aquí o crear una tarjeta de cita.
        </p>
      ) : visible.length === 0 ? (
        <p className="nb-empty">Ninguna cita coincide con la búsqueda.</p>
      ) : (
        <ul className="nb-quotes-list">
          {visible.map((quote) => {
            const bTitle = bookTitle(quote.bookHash);
            const bAuthor = bookAuthor(quote.bookHash);
            const editing = editingKey === quote.key;
            const openable = Boolean(onOpen && canOpen?.(quote));
            return (
              <li key={quote.key} className="nb-quote-card" data-tone={quoteTone(quote)}>
                <blockquote className="nb-quote-text">
                  “{quote.text}”
                </blockquote>
                <div className="nb-quote-meta">
                  {[bTitle, bAuthor].filter(Boolean).join(" · ")}
                  {openable ? (
                    <>
                      {" · "}
                      <button
                        type="button"
                        className="nb-quote-open"
                        onClick={() => {
                          triggerHaptic("selection");
                          onOpen?.(quote);
                        }}
                      >
                        Abrir en el libro
                      </button>
                    </>
                  ) : null}
                </div>
                {editing ? (
                  <div className="nb-quote-note-edit">
                    <label htmlFor={`nb-note-${quote.key}`} className="visually-hidden">
                      Tu nota sobre esta cita
                    </label>
                    <textarea
                      id={`nb-note-${quote.key}`}
                      rows={2}
                      value={draft}
                      autoFocus
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setEditingKey(null);
                        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                          void saveNote(quote);
                        }
                      }}
                      placeholder="Escribe al margen…"
                    />
                    <div className="nb-quote-actions">
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={savingNote}
                        onClick={() => void saveNote(quote)}
                      >
                        Guardar nota
                      </button>
                      <button type="button" className="btn--quiet" onClick={() => setEditingKey(null)}>
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : quote.note ? (
                  <div className="nb-quote-note">
                    <strong>Nota:</strong> {quote.note}
                  </div>
                ) : null}
                {editing ? null : (
                  <div className="nb-quote-actions">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => {
                        triggerHaptic("selection");
                        onQuoteCard({
                          text: quote.text ?? "",
                          bookTitle: bTitle,
                          author: bAuthor,
                        });
                      }}
                    >
                      Tarjeta de cita
                    </button>
                    <button type="button" className="btn" onClick={() => startEdit(quote)}>
                      {quote.note ? "Editar nota" : "Nota"}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onCopy(quote.text ?? "")}
                    >
                      Copiar texto
                    </button>
                    <button
                      type="button"
                      className="btn--quiet"
                      onClick={() => onRemove(quote)}
                    >
                      Eliminar
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
