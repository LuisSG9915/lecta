import type { ReactNode } from "react";
import {
  FONT_LABELS,
  LINE_HEIGHT_LABELS,
  MARGIN_LABELS,
  SOUNDSCAPE_CHOICES,
  TEXT_SPACING_LABELS,
  THEME_LABELS,
  THEME_CHOICES,
  THEME_SWATCHES,
  READER_FONTS,
  loadNativeLanguage,
  type ReaderFont,
  type ReaderLineHeight,
  type ReaderMargins,
  type ReaderSettings,
  type ReadingPreset,
  type TextSpacingPreset,
  type ThemeChoice,
} from "../lib/settings";
import {
  isL2LanguagePair,
  languageDisplayName,
  normalizeLangCode,
} from "../lib/paragraph-translation";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { Toggle } from "./Toggle";
import Icon from "./Icon";

export interface ThemeMenuProps {
  settings?: ReaderSettings;
  onChange?: ((patch: Partial<ReaderSettings>) => void) | ((choice: ThemeChoice) => void);
  onClose?: () => void;
  /** Entre lo esencial y «Más opciones». */
  beforeMore?: ReactNode;
  /** Al final de «Más opciones». */
  children?: ReactNode;

  // Retrocompatibilidad con Account.tsx y Reader.tsx
  value?: ThemeChoice;
  variant?: "text" | "swatches";
  onUpdateSettings?: (updates: Partial<ReaderSettings>) => void;
  activePreset?: ReadingPreset;
  onSelectPreset?: (preset: Exclude<ReadingPreset, "custom">) => void;
  onToggleFocusRuler?: (val: boolean) => void;
  onToggleParagraphFocus?: (val: boolean) => void;
  onToggleBilingualScaffolding?: (val: boolean) => void;
  /** Idioma del libro abierto: se ofrece ayuda bilingüe cuando difiere del idioma nativo. */
  bookLanguage?: string;
  /** Idioma nativo del lector (opcional; si se omite se lee de loadNativeLanguage()). */
  nativeLanguage?: string;
}

// Las ids salen de READER_FONTS: antes iban escritas a mano con otros nombres
// («opendyslexic», «source-serif», «alegreya-sans») y el lector no las reconocía.
const FONTS: ReaderFont[] = READER_FONTS.map((f) => f.id);
const LINE_HEIGHTS: ReaderLineHeight[] = ["compact", "comfortable", "spacious"];
const MARGINS: ReaderMargins[] = ["narrow", "medium", "wide"];
const TEXT_SPACINGS: TextSpacingPreset[] = ["normal", "relaxed", "wide"];

function toThemeChoice(raw?: string): ThemeChoice {
  if (raw === "paper") return "blanco";
  if (raw === "sepia") return "papel";
  if (raw === "night") return "noche";
  if (raw === "auto" || raw === "blanco" || raw === "papel" || raw === "noche" || raw === "oled") {
    return raw;
  }
  return "auto";
}

export function ThemeMenu({
  settings,
  onChange,
  onClose,
  beforeMore,
  children,
  value,
  variant,
  onUpdateSettings,
  onToggleFocusRuler,
  onToggleParagraphFocus,
  onToggleBilingualScaffolding,
  bookLanguage,
  nativeLanguage,
}: ThemeMenuProps) {
  // Ancho de página (55–75ch) solo cambia algo si la pantalla es más ancha
  // que la medida: en un móvil de 360 px los tres botones daban lo mismo.
  const pageWidthMatters = useMediaQuery("(min-width: 40rem)");
  const resolvedNative = normalizeLangCode(nativeLanguage ?? loadNativeLanguage(), "es");
  const nativeBadge = resolvedNative.toUpperCase();
  const nativeLangName = languageDisplayName(resolvedNative);
  const showParagraphScaffolding = !bookLanguage || isL2LanguagePair(bookLanguage, resolvedNative);
  // Variante simple sin settings (retrocompatibilidad para Account.tsx o cabecera simple)
  if (!settings) {
    if (variant === "swatches") {
      return (
        <div className="theme-swatches" role="radiogroup" aria-label="Tema de lectura">
          {THEME_CHOICES.map((choice) => {
            const swatch = THEME_SWATCHES[choice];
            const isSelected = choice === value;
            return (
              <button
                key={choice}
                type="button"
                className="swatch"
                role="radio"
                aria-checked={isSelected}
                data-active={isSelected || undefined}
                onClick={() => (onChange as (choice: ThemeChoice) => void)?.(choice)}
              >
                <span
                  className="swatch-dot"
                  style={{
                    background: swatch.bg,
                    borderColor: swatch.border,
                  }}
                  aria-hidden="true"
                >
                  {swatch.fg ? <span style={{ color: swatch.fg }}>A</span> : null}
                </span>
                <span className="swatch-name">{THEME_LABELS[choice]}</span>
              </button>
            );
          })}
        </div>
      );
    }
    return (
      <div className="theme-menu" role="group" aria-label="Tema">
        {THEME_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            className="theme-option"
            data-active={choice === value || undefined}
            aria-pressed={choice === value}
            onClick={() => (onChange as (choice: ThemeChoice) => void)?.(choice)}
          >
            {THEME_LABELS[choice]}
          </button>
        ))}
      </div>
    );
  }

  // Despachador de cambios con retrocompatibilidad
  const handlePatch = (patch: Partial<ReaderSettings>) => {
    if (onUpdateSettings) {
      onUpdateSettings(patch);
    } else if (onChange) {
      (onChange as (p: Partial<ReaderSettings>) => void)(patch);
    }
    if (patch.theme && typeof onChange === "function" && onUpdateSettings) {
      const themeChoiceMap: Record<string, ThemeChoice> = {
        paper: "blanco",
        sepia: "papel",
        night: "noche",
      };
      const choice = themeChoiceMap[patch.theme] ?? (patch.theme as ThemeChoice);
      try {
        (onChange as (c: ThemeChoice) => void)(choice);
      } catch {
        // no-op
      }
    }
  };

  const currentThemeChoice: ThemeChoice = value
    ? toThemeChoice(value)
    : toThemeChoice(settings.theme);

  const currentFontSize = settings.fontSize ?? settings.size ?? 18;

  const currentLineHeight: ReaderLineHeight =
    typeof settings.lineHeight === "string" && ["compact", "comfortable", "spacious"].includes(settings.lineHeight)
      ? (settings.lineHeight as ReaderLineHeight)
      : settings.leading && settings.leading <= 1.5
        ? "compact"
        : settings.leading && settings.leading >= 1.8
          ? "spacious"
          : "comfortable";

  const currentMargins: ReaderMargins =
    typeof settings.margins === "string" && ["narrow", "medium", "wide"].includes(settings.margins)
      ? (settings.margins as ReaderMargins)
      : settings.measure && settings.measure >= 70
        ? "narrow"
        : settings.measure && settings.measure <= 55
          ? "wide"
          : "medium";

  return (
    <div className="theme-menu" role="group" aria-label="Apariencia y ayudas de lectura">
      {onClose && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="theme-menu-close btn--quiet"
            onClick={onClose}
            aria-label="Cerrar menú"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      <div className="theme-row">
        <div className="theme-label-row">
          <span className="theme-label">Tamaño de letra</span>
          <span className="theme-value">{currentFontSize} px</span>
        </div>
        <div className="size-controls">
          <button
            type="button"
            className="size-btn"
            onClick={() => {
              const nextSize = Math.max(15, currentFontSize - 1);
              handlePatch({ fontSize: nextSize, size: nextSize });
            }}
            disabled={currentFontSize <= 15}
            aria-label="Reducir tamaño de letra"
          >
            A−
          </button>
          <input
            type="range"
            min={15}
            max={26}
            step={1}
            value={currentFontSize}
            onChange={(e) => {
              const nextSize = Number(e.target.value);
              handlePatch({ fontSize: nextSize, size: nextSize });
            }}
            aria-label="Tamaño de letra"
          />
          <button
            type="button"
            className="size-btn"
            onClick={() => {
              const nextSize = Math.min(26, currentFontSize + 1);
              handlePatch({ fontSize: nextSize, size: nextSize });
            }}
            disabled={currentFontSize >= 26}
            aria-label="Aumentar tamaño de letra"
          >
            A+
          </button>
        </div>
      </div>

      <div className="theme-row">
        <span className="theme-label">Color de página</span>
        <div className="theme-swatches" role="radiogroup" aria-label="Color de página">
          {THEME_CHOICES.map((choice) => {
            const swatch = THEME_SWATCHES[choice];
            const isSelected = currentThemeChoice === choice;
            return (
              <button
                key={choice}
                type="button"
                className={`swatch swatch-${choice} ${isSelected ? "is-active" : ""}`}
                role="radio"
                aria-checked={isSelected}
                data-active={isSelected || undefined}
                onClick={() => handlePatch({ theme: choice })}
              >
                <span
                  className="swatch-dot"
                  style={{
                    background: swatch.bg,
                    borderColor: swatch.border,
                  }}
                  aria-hidden="true"
                >
                  {swatch.fg ? <span style={{ color: swatch.fg }}>A</span> : null}
                </span>
                <span className="swatch-name">{THEME_LABELS[choice]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="theme-row">
        <span className="theme-label">Letra</span>
        <div className="font-choices" role="radiogroup" aria-label="Tipografía">
          {FONTS.map((f) => (
            <button
              key={f}
              type="button"
              className={`font-choice font-preview-${f} ${settings.font === f ? "is-active" : ""}`}
              role="radio"
              aria-checked={settings.font === f}
              data-active={settings.font === f || undefined}
              onClick={() => handlePatch({ font: f })}
              aria-pressed={settings.font === f}
            >
              <span className="font-choice-name">{FONT_LABELS[f]?.name ?? f}</span>
              <span className="font-choice-hint">{FONT_LABELS[f]?.hint ?? ""}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="theme-row">
        <span className="theme-label">Espacio entre líneas</span>
        <div className="segmented">
          {LINE_HEIGHTS.map((lh) => (
            <button
              key={lh}
              type="button"
              className={currentLineHeight === lh ? "is-active" : ""}
              data-active={currentLineHeight === lh || undefined}
              onClick={() =>
                handlePatch({
                  lineHeight: lh,
                  leading: lh === "compact" ? 1.4 : lh === "comfortable" ? 1.65 : 1.9,
                })
              }
              aria-pressed={currentLineHeight === lh}
            >
              {LINE_HEIGHT_LABELS[lh]}
            </button>
          ))}
        </div>
      </div>

      {beforeMore}

      <details className="theme-more">
        <summary>Más opciones</summary>
        <div className="theme-more-body">
      {pageWidthMatters ? (
        <div className="theme-row">
          <span className="theme-label">Ancho de página</span>
          <div className="segmented">
            {MARGINS.map((m) => (
              <button
                key={m}
                type="button"
                className={currentMargins === m ? "is-active" : ""}
                data-active={currentMargins === m || undefined}
                onClick={() =>
                  handlePatch({
                    margins: m,
                    measure: m === "narrow" ? 75 : m === "medium" ? 65 : 55,
                  })
                }
                aria-pressed={currentMargins === m}
              >
                {MARGIN_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="theme-row">
        <span className="theme-label">Espaciado de texto</span>
        <div className="segmented" role="group" aria-label="Espaciado de texto">
          {TEXT_SPACINGS.map((sp) => {
            const activeSpacing = settings.textSpacing ?? "normal";
            return (
              <button
                key={sp}
                type="button"
                className={activeSpacing === sp ? "is-active" : ""}
                data-active={activeSpacing === sp || undefined}
                onClick={() => handlePatch({ textSpacing: sp })}
                aria-pressed={activeSpacing === sp}
              >
                {TEXT_SPACING_LABELS[sp]}
              </button>
            );
          })}
        </div>
        <span className="theme-toggle-hint">
          Separa ligeramente letras y palabras para reducir fatiga visual
        </span>
      </div>

      <div className="theme-row">
        <span className="theme-label">Sonido de fondo (opcional)</span>
        <div
          className="segmented segmented--soundscape"
          role="group"
          aria-label="Sonido de fondo"
        >
          {SOUNDSCAPE_CHOICES.map(({ id, label }) => {
            const currentSound = settings.soundscape ?? (settings.ambientPurr ? "purr" : "none");
            const active = currentSound === id;
            return (
              <button
                key={id}
                type="button"
                className={active ? "is-active" : ""}
                data-active={active || undefined}
                onClick={() => handlePatch({ soundscape: id, ambientPurr: id === "purr" })}
                aria-pressed={active}
              >
                {label}
              </button>
            );
          })}
        </div>
        <span className="theme-toggle-hint">
          Ruido continuo sin voz; útil si te cuesta mantener el foco
        </span>
      </div>

      <div className="theme-row theme-row-toggle">
        <div className="theme-toggle-text">
          <span className="theme-label">Regla guía de lectura</span>
          <span className="theme-toggle-hint">
            Ilumina la línea actual para no perder el renglón
          </span>
        </div>
        <Toggle
          checked={Boolean(settings.focusRuler)}
          onChange={(next) => {
            onToggleFocusRuler?.(next);
            handlePatch({ focusRuler: next });
          }}
          ariaLabel="Regla guía de lectura"
        />
      </div>

      <div className="theme-row theme-row-toggle">
        <div className="theme-toggle-text">
          <span className="theme-label">Un párrafo a la vez</span>
          <span className="theme-toggle-hint">
            Atenúa el resto del texto para concentrarte en el bloque actual
          </span>
        </div>
        <Toggle
          checked={Boolean(settings.paragraphFocus)}
          onChange={(next) => {
            onToggleParagraphFocus?.(next);
            handlePatch({ paragraphFocus: next });
          }}
          ariaLabel="Un párrafo a la vez"
        />
      </div>

      <div className="theme-row theme-row-toggle">
        <div className="theme-toggle-text">
          <span className="theme-label">Resaltar inicio de palabra</span>
          <span className="theme-toggle-hint">
            Destaca el inicio de cada palabra (alivio visual experimental)
          </span>
        </div>
        <Toggle
          checked={Boolean(settings.bionicAnchors)}
          onChange={(next) => handlePatch({ bionicReading: next, bionicAnchors: next })}
          ariaLabel="Resaltar inicio de palabra"
        />
      </div>

      <div className="theme-row theme-row-toggle">
        <div className="theme-toggle-text">
          <span className="theme-label">Agrupar frases por idea</span>
          <span className="theme-toggle-hint">
            Separa el texto en pausas naturales para facilitar la comprensión
          </span>
        </div>
        <Toggle
          checked={Boolean(settings.syntacticLines)}
          onChange={(next) => handlePatch({ syntacticLines: next })}
          ariaLabel="Agrupar frases por idea"
        />
      </div>

      {showParagraphScaffolding ? (
        <div className="theme-row theme-row-toggle">
          <div className="theme-toggle-text">
            <span className="theme-label">Traducción al {nativeLangName} por párrafo</span>
            <span className="theme-toggle-hint">
              En libros en otro idioma, toca «{nativeBadge}» al final de un párrafo para ver pistas breves y su traducción debajo
            </span>
          </div>
          <Toggle
            // Mismo predicado que el lector (useReaderParagraphTranslation): el
            // modo heredado «auto» no enciende el interruptor.
            checked={Boolean(settings.bilingueEnabled)}
            onChange={(next) => {
              onToggleBilingualScaffolding?.(next);
              handlePatch({
                bilingueEnabled: next,
                bilingualScaffoldingMode: next ? "auto" : "off",
              });
            }}
            ariaLabel={`Traducción al ${nativeLangName} por párrafo`}
          />
        </div>
      ) : null}

      <div className="theme-row theme-row-toggle">
        <div className="theme-toggle-text">
          <span className="theme-label">Sugerir palabras del capítulo</span>
          <span className="theme-toggle-hint">
            Muestra un resumen de vocabulario clave al comenzar un nuevo capítulo
          </span>
        </div>
        <Toggle
          checked={settings.chapterPreview !== false && settings.chapterPreview !== "off"}
          onChange={(next) => handlePatch({ chapterPreview: next })}
          ariaLabel="Sugerir palabras del capítulo"
        />
      </div>
          {children}
        </div>
      </details>
    </div>
  );
}

export default ThemeMenu;
