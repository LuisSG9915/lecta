// Barra de un pasaje ya subrayado: cambiar la tinta, anotar al margen, hacer
// la postal o quitar el subrayado sin salir de la página. Se abre al tocar
// el subrayado (táctil) o con «Editar subrayado» en la ficha (ratón).

import { memo, useEffect, useRef, useState } from "react";

import Icon from "../Icon";
import { triggerHaptic } from "../../lib/haptics";
import { inkLabel, loadInkLegend } from "../../lib/ink-legend";

import type { PassageTone } from "../../lib/annotations";
import type { SavedAnnotation } from "../../lib/idb";

export type ReaderPassageBarState = {
  passage: SavedAnnotation;
  x: number;
  y: number;
  placement: "top" | "bottom";
  /** Abrir ya con el campo de la nota (al subrayar con «Nota»). */
  noteOpen?: boolean;
};

const TONES: { id: PassageTone; label: string }[] = [
  { id: "amber", label: "Ámbar" },
  { id: "salvia", label: "Salvia" },
  { id: "dario", label: "Azul Darío" },
];

// Posición junto al renglón tocado: debajo si cabe, si no encima. Deja libre
// la franja del dock y no sale de los bordes.
export function passageBarPosition(
  rect: Pick<DOMRect, "top" | "bottom" | "left" | "width">,
  viewport: { width: number; height: number },
): Pick<ReaderPassageBarState, "x" | "y" | "placement"> {
  const bottomReserve = 200;
  const halfWidth = Math.min(180, viewport.width / 2 - 12);
  const x = Math.max(
    halfWidth + 12,
    Math.min(rect.left + rect.width / 2, viewport.width - halfWidth - 12),
  );
  if (rect.bottom + bottomReserve <= viewport.height || rect.top < bottomReserve) {
    return { x, y: rect.bottom, placement: "bottom" };
  }
  return { x, y: rect.top, placement: "top" };
}

export interface ReaderPassageBarProps {
  state: ReaderPassageBarState | null;
  onClose: () => void;
  onTone: (passage: SavedAnnotation, tone: PassageTone) => void;
  onSaveNote: (passage: SavedAnnotation, note: string) => Promise<unknown>;
  onQuoteCard: (passage: SavedAnnotation) => void;
  onRemove: (passage: SavedAnnotation) => void;
}

export const ReaderPassageBar = memo(function ReaderPassageBar({
  state,
  onClose,
  onTone,
  onSaveNote,
  onQuoteCard,
  onRemove,
}: ReaderPassageBarProps) {
  // Quien la monta le da `key` por pasaje: cada uno abre con su propia nota.
  const [noteOpen, setNoteOpen] = useState(Boolean(state?.noteOpen));
  const [draft, setDraft] = useState(state?.passage.note ?? "");
  const [saving, setSaving] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [inkLegend] = useState(() => loadInkLegend());

  useEffect(() => {
    if (noteOpen) noteRef.current?.focus({ preventScroll: true });
  }, [noteOpen]);

  // Como el menú de selección: desplazarse o tocar fuera la cierra. Con el
  // campo de nota abierto, solo se cierra a propósito (no perder lo escrito).
  useEffect(() => {
    if (!state) return;
    const onDocPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".reader-passage-bar")) return;
      if (!noteOpen) onClose();
    };
    const onScroll = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(".reader-passage-bar")) return;
      if (!noteOpen) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onDocPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [state, noteOpen, onClose]);

  if (!state) return null;
  const { passage } = state;
  const tone = passage.color ?? "amber";

  const saveNote = async () => {
    setSaving(true);
    try {
      await onSaveNote(passage, draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={
        noteOpen
          ? "selection-menu reader-passage-bar reader-passage-bar--note"
          : "selection-menu reader-passage-bar"
      }
      role="toolbar"
      aria-label="Acciones del subrayado"
      data-placement={state.placement}
      style={{ left: state.x, top: state.y }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {noteOpen ? (
        <>
          <label htmlFor="reader-passage-note" className="visually-hidden">
            Nota al margen
          </label>
          <textarea
            id="reader-passage-note"
            ref={noteRef}
            rows={2}
            maxLength={1000}
            value={draft}
            placeholder="Escribe al margen…"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void saveNote();
              }
            }}
          />
          <div className="reader-passage-bar-actions">
            <button type="button" className="selection-menu-btn" onClick={onClose}>
              <span>Cancelar</span>
            </button>
            <button
              type="button"
              className="selection-menu-btn selection-save"
              disabled={saving}
              onClick={() => void saveNote()}
            >
              <span>Guardar nota</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="selection-tones-picker" role="group" aria-label="Cambiar tinta">
            {TONES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tone-dot tone-dot--${item.id}`}
                aria-label={`Tinta ${inkLabel(item.id, inkLegend)}`}
                title={inkLabel(item.id, inkLegend)}
                aria-pressed={tone === item.id}
                data-active={tone === item.id || undefined}
                onClick={() => {
                  triggerHaptic("selection");
                  if (tone !== item.id) onTone(passage, item.id);
                }}
              />
            ))}
          </div>
          <button type="button" className="selection-menu-btn" onClick={() => setNoteOpen(true)}>
            <Icon name="edit" size={14} />
            <span>{passage.note ? "Ver nota" : "Nota"}</span>
          </button>
          <button
            type="button"
            className="selection-menu-btn"
            onClick={() => {
              onQuoteCard(passage);
              onClose();
            }}
          >
            <Icon name="quote" size={14} />
            <span>Postal</span>
          </button>
          <button
            type="button"
            className="selection-menu-btn"
            onClick={() => {
              triggerHaptic("light");
              onRemove(passage);
              onClose();
            }}
          >
            <Icon name="trash" size={14} />
            <span>Quitar</span>
          </button>
        </>
      )}
    </div>
  );
});
