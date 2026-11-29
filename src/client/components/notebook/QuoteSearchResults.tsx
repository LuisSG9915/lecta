// Buscador único del Cuaderno: lo que se escribe en el buscador del
// Herbario también encuentra citas y notas al margen de todos los libros.
// Las palabras ya las filtra el Herbario; aquí van los otros dos bloques.

import { useMemo } from "react";

import { normalizeSearchText } from "../../lib/search-text";
import type { SavedAnnotation } from "../../lib/idb";

const SHOWN = 6;

export interface QuoteSearchResultsProps {
  query: string;
  /** null mientras carga. */
  quotes: SavedAnnotation[] | null;
  bookTitle: (hash: string | undefined) => string;
  canOpen?: (quote: SavedAnnotation) => boolean;
  onOpen?: (quote: SavedAnnotation) => void;
  onShowAll: () => void;
}

export function QuoteSearchResults({
  query,
  quotes,
  bookTitle,
  canOpen,
  onOpen,
  onShowAll,
}: QuoteSearchResultsProps) {
  const { inText, inNotes } = useMemo(() => {
    const needle = normalizeSearchText(query.trim());
    if (!quotes || !needle) return { inText: [], inNotes: [] };
    const has = (value: string | undefined) => normalizeSearchText(value ?? "").includes(needle);
    const inText = quotes.filter((quote) => has(quote.text) || has(bookTitle(quote.bookHash)));
    const textKeys = new Set(inText.map((quote) => quote.key));
    return {
      inText,
      inNotes: quotes.filter((quote) => !textKeys.has(quote.key) && has(quote.note)),
    };
  }, [quotes, query, bookTitle]);

  if (!query.trim() || quotes === null || inText.length + inNotes.length === 0) return null;

  const row = (quote: SavedAnnotation, showNote: boolean) => (
    <li key={quote.key} className="nb-search-hit">
      <p className="nb-search-hit-text">{showNote ? quote.note : `“${quote.text}”`}</p>
      <p className="meta">
        {bookTitle(quote.bookHash)}
        {onOpen && canOpen?.(quote) ? (
          <>
            {" · "}
            <button type="button" className="nb-quote-open" onClick={() => onOpen(quote)}>
              Abrir en el libro
            </button>
          </>
        ) : null}
      </p>
    </li>
  );

  return (
    <section className="nb-search-more" aria-label="Citas y notas que coinciden">
      {inText.length ? (
        <>
          <h3 className="nb-group-title">Citas ({inText.length})</h3>
          <ul className="nb-search-hits">{inText.slice(0, SHOWN).map((q) => row(q, false))}</ul>
        </>
      ) : null}
      {inNotes.length ? (
        <>
          <h3 className="nb-group-title">Notas ({inNotes.length})</h3>
          <ul className="nb-search-hits">{inNotes.slice(0, SHOWN).map((q) => row(q, true))}</ul>
        </>
      ) : null}
      {inText.length > SHOWN || inNotes.length > SHOWN ? (
        <button type="button" className="btn--quiet" onClick={onShowAll}>
          Ver todas en Citas y Hallazgos
        </button>
      ) : null}
    </section>
  );
}
