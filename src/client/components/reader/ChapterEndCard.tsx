interface ChapterEndCardProps {
  label: string;
  summaryParts: string;
  /** Palabras en la cola congelada del capítulo; 0 oculta el chip. */
  wordCount: number;
  /**
   * Palabras del Herbario que reaparecieron en el capítulo. El reto de
   * «Fijar» las califica por recuerdo real: aquí solo se nombran.
   */
  reencounters?: string[];
  onFixWords: () => void;
  onOpenNotebook: () => void;
  onArchiveArticle?: () => void;
  /** Último capítulo del libro: abre el colofón. */
  onOpenColophon?: () => void;
}

/** Tarjeta de cierre natural de capítulo: resumen + chip «Fijar N palabras». */
export function ChapterEndCard({
  label,
  summaryParts,
  wordCount,
  reencounters = [],
  onFixWords,
  onOpenNotebook,
  onArchiveArticle,
  onOpenColophon,
}: ChapterEndCardProps) {
  const shown = reencounters.slice(0, 3);
  const more = reencounters.length - shown.length;
  return (
    <div className="chapter-summary" role="status">
      <p className="chapter-summary-text">
        Cerraste «{label}»{summaryParts ? ` — ${summaryParts}` : ""}
      </p>
      {shown.length > 0 ? (
        <p className="chapter-summary-reencounters">
          Te reencontraste con {reencounters.length}{" "}
          {reencounters.length === 1 ? "palabra" : "palabras"} de tu Herbario:{" "}
          {shown.map((form, index) => (
            <span key={form}>
              {index > 0 ? ", " : ""}
              <em>{form}</em>
            </span>
          ))}
          {more > 0 ? ` y ${more} más` : ""}.
        </p>
      ) : null}
      {onOpenColophon ? (
        <button type="button" className="btn--quiet chapter-summary-colophon" onClick={onOpenColophon}>
          Cerrar el libro · Ver colofón
        </button>
      ) : null}
      {wordCount > 0 ? (
        <button type="button" className="btn--quiet" onClick={onFixWords}>
          Fijar {wordCount} {wordCount === 1 ? "palabra" : "palabras"} (≈25 s)
        </button>
      ) : null}
      {onArchiveArticle ? (
        <button type="button" className="btn--quiet" onClick={onArchiveArticle}>
          Archivar artículo
        </button>
      ) : null}
      <button type="button" className="btn--quiet" onClick={onOpenNotebook}>
        Ver Herbario
      </button>
    </div>
  );
}
