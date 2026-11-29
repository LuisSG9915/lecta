import { useState, type FormEvent } from "react";
import Dialog from "./Dialog";
import { captureDbScope } from "../lib/idb";
import { trackPlanEvent } from "../lib/plan-events";
import {
  ArticleImportError,
  buildArticleEpubFile,
  estimateArticleReadingMinutes,
  fetchExtractedArticle,
  PASTED_TEXT_MAX_CHARS,
  pastedTextToArticle,
} from "../lib/article-import";

export interface ArticleImportMeta {
  title?: string;
  author?: string;
  language?: string;
  estimatedMinutes?: number;
  localOnly: true;
}

export interface ArticleImportSheetProps {
  initialUrl?: string | null;
  isPlus: boolean;
  planLoading?: boolean;
  onImported: (file: File, meta: ArticleImportMeta) => void;
  onClose: () => void;
}

export default function ArticleImportSheet({
  initialUrl,
  isPlus,
  planLoading = false,
  onImported,
  onClose,
}: ArticleImportSheetProps) {
  // «Pegar texto» no toca el servidor: está abierto también en Gratis, igual
  // que subir un EPUB propio. «Por enlace» extrae en el servidor (Lecta+).
  const [mode, setMode] = useState<"url" | "paste">(
    initialUrl || isPlus ? "url" : "paste",
  );
  const [url, setUrl] = useState(initialUrl ?? "");
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!url.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      const scope = captureDbScope();
      const article = await fetchExtractedArticle(url.trim(), scope);
      const epubFile = await buildArticleEpubFile(article);
      onImported(epubFile, {
        title: article.title,
        author: article.author ?? article.sourceHost,
        language: article.language,
        estimatedMinutes: estimateArticleReadingMinutes(article.paragraphs),
        localOnly: true,
      });
      if (initialUrl) trackPlanEvent("app:article-share-target");
      onClose();
    } catch (err) {
      if (err instanceof ArticleImportError && err.code === "LECTA_PLUS_REQUIRED") {
        setError("Leer artículos por enlace es exclusivo de Lecta+.");
      } else {
        setError(err instanceof Error ? err.message : "No se pudo importar ese enlace.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePaste = async (event: FormEvent) => {
    event.preventDefault();
    if (!pasteText.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      const article = pastedTextToArticle(pasteText, pasteTitle);
      const epubFile = await buildArticleEpubFile(article);
      onImported(epubFile, {
        title: article.title,
        language: article.language,
        estimatedMinutes: estimateArticleReadingMinutes(article.paragraphs),
        localOnly: true,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo preparar ese texto.");
    } finally {
      setLoading(false);
    }
  };

  const errorLine = error ? (
    <p className="meta" role="alert" style={{ color: "var(--vermilion)", marginTop: "var(--s-2)" }}>
      {error}
    </p>
  ) : null;

  return (
    <Dialog label="Leer artículo por enlace" onClose={onClose}>
      <div className="sheet-head">
        <strong className="sheet-title">
          {mode === "url" ? "Leer artículo por enlace" : "Leer texto pegado"}
        </strong>
        <button
          type="button"
          className="btn--quiet"
          onClick={onClose}
          aria-label="Cerrar importación de artículo"
          data-autofocus
        >
          Cerrar
        </button>
      </div>

      <div className="segmented segmented--fill" role="group" aria-label="Cómo traer el texto">
        {(
          [
            ["url", "Por enlace"],
            ["paste", "Pegar texto"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-active={mode === id || undefined}
            aria-pressed={mode === id}
            disabled={loading}
            onClick={() => {
              setMode(id);
              setError(null);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "paste" ? (
        <form onSubmit={(e) => void handlePaste(e)}>
          <div className="shelf-options-section">
            <label htmlFor="article-paste-title" className="shelf-options-label">
              Título (opcional)
            </label>
            <input
              id="article-paste-title"
              type="text"
              className="shelf-community-search"
              style={{ width: "100%", maxWidth: "none", marginTop: "var(--s-1)" }}
              placeholder="Si lo dejas vacío, se usa la primera línea"
              value={pasteTitle}
              onChange={(e) => setPasteTitle(e.target.value)}
              disabled={loading}
              maxLength={160}
            />
            <label
              htmlFor="article-paste-text"
              className="shelf-options-label"
              style={{ display: "block", marginTop: "var(--s-3)" }}
            >
              Texto
            </label>
            <textarea
              id="article-paste-text"
              className="shelf-community-search"
              style={{ width: "100%", maxWidth: "none", minHeight: "10rem", marginTop: "var(--s-1)", resize: "vertical" }}
              placeholder="Pega aquí un ensayo, una newsletter o tus propias notas…"
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              disabled={loading}
              maxLength={PASTED_TEXT_MAX_CHARS}
              required
            />
            <p className="meta shelf-options-hint">
              Se lee como un artículo y solo se guarda en este dispositivo; nunca se sube a la nube ni a la comunidad.
            </p>
            {errorLine}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--s-2)", marginTop: "var(--s-3)" }}>
            <button type="button" className="btn--quiet" onClick={onClose} disabled={loading}>
              Cancelar
            </button>
            <button type="submit" className="btn btn--primary" disabled={loading || !pasteText.trim()}>
              {loading ? "Preparando…" : "Leer ahora"}
            </button>
          </div>
        </form>
      ) : planLoading && !isPlus ? (
        <div className="shelf-options-section">
          <p className="meta">Comprobando tu plan…</p>
        </div>
      ) : !isPlus ? (
        <div className="shelf-options-section">
          <p className="meta">
            Trae ensayos, newsletters o artículos largos con Lecta+ (incluido durante tus 14 días de prueba) y léelos tocando cualquier palabra, con Herbario y voz neural.
          </p>
          <div style={{ display: "flex", gap: "var(--s-2)", marginTop: "var(--s-3)" }}>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                window.dispatchEvent(new CustomEvent("lecta:open-carne"));
                onClose();
              }}
            >
              Ver Lecta+
            </button>
            <button type="button" className="btn--quiet" onClick={onClose}>
              Ahora no
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="shelf-options-section">
            <label htmlFor="article-url-input" className="shelf-options-label">
              Enlace del artículo (HTTPS)
            </label>
            <input
              id="article-url-input"
              type="url"
              inputMode="url"
              className="shelf-community-search"
              style={{ width: "100%", maxWidth: "none", marginTop: "var(--s-1)" }}
              placeholder="https://…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={loading}
              required
            />
            <p className="meta shelf-options-hint">
              Solo se guarda en este dispositivo; nunca se sube a la nube ni a la comunidad.
            </p>
            {errorLine}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--s-2)", marginTop: "var(--s-3)" }}>
            <button type="button" className="btn--quiet" onClick={onClose} disabled={loading}>
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={loading || !url.trim()}
            >
              {loading ? "Extrayendo…" : "Importar y leer"}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
