import { useRef, useState } from "react";
import { useModalBehavior } from "../lib/modal";
import Icon from "./Icon";
import type { TtsEngineMode } from "../lib/ttsTypes";
import { kittenTtsEngine } from "../lib/kittenTtsEngine";
import type { TtsEngineKind } from "../workers/kitten-tts.worker";

export interface TtsConsentDialogProps {
  onAccept: (engine?: TtsEngineMode) => void;
  onDismiss: () => void;
  downloadProgress?: number | null; // 0 a 100
  isModelDownloaded?: boolean;
  onDeleteModel?: () => void;
  /** Idioma del libro: «es» ofrece la voz Piper VITS; el resto, KittenTTS. */
  bookLanguage?: string;
}

// Diálogo de consentimiento y preparación de «Leer en voz alta»:
// Explica la voz natural (~24 MB inglés KittenTTS / ~63 MB español Piper VITS,
// descargada una sola vez y guardada offline en CacheStorage) frente a la voz
// del dispositivo (0 MB). Los nombres de los motores no salen en pantalla.
export default function TtsConsentDialog({
  onAccept,
  onDismiss,
  downloadProgress,
  isModelDownloaded,
  onDeleteModel,
  bookLanguage,
}: TtsConsentDialogProps) {
  const lang2 = (bookLanguage ?? "en").toLowerCase().slice(0, 2);
  const hasNeuralForLang = lang2 === "es" || lang2 === "en";
  const neuralKind: TtsEngineKind = lang2 === "es" ? "piper" : "kitten";
  const neuralSize = neuralKind === "piper" ? "~63 MB" : "~24 MB";
  const [downloading, setDownloading] = useState(false);
  const [percent, setPercent] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isDownloadingProp =
    typeof downloadProgress === "number" &&
    downloadProgress >= 0 &&
    downloadProgress <= 99;
  const isBusy = downloading || isDownloadingProp;

  // Foco atrapado, Escape y fondo inerte; mientras descarga no se cierra.
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalBehavior(dialogRef, () => {
    if (!isBusy) onDismiss();
  });

  const handleDownloadNeural = async () => {
    setDownloading(true);
    setErrorMsg(null);
    setPercent(0);

    try {
      await kittenTtsEngine.downloadEngineModel(neuralKind, (p) => {
        setPercent(p.percent);
      });
      await kittenTtsEngine.init(undefined, neuralKind);
      onAccept("kitten-neural");
    } catch (err) {
      console.warn("[Lecta TTS] descarga de la voz falló:", err);
      setErrorMsg("No se pudo descargar la voz. Revisa tu conexión e inténtalo de nuevo.");
      setDownloading(false);
    }
  };

  const handleUseBrowser = () => {
    onAccept("browser");
  };

  return (
    <div
      className="tts-consent-backdrop"
      onClick={() => {
        if (!isBusy) onDismiss();
      }}
    >
      <div
        ref={dialogRef}
        className="tts-consent"
        role="dialog"
        aria-modal="true"
        aria-label="Leer en voz alta"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 className="tts-consent-title">
          Lectura en voz alta
        </h3>
        <p className="tts-consent-text">
          {hasNeuralForLang ? (
            <>
              Descarga una voz más natural: se baja <strong>una sola vez</strong> ({neuralSize}),
              funciona sin conexión y el texto del libro no sale de tu dispositivo. O empieza
              ahora mismo con la voz que ya trae.
            </>
          ) : (
            <>
              En este idioma Lecta lee con <strong>la voz de tu dispositivo</strong>, sin
              descargar nada.
            </>
          )}
        </p>

        {isDownloadingProp ? (
          <div className="tts-consent-progress">
            <div
              className="tts-progress-bar"
              role="progressbar"
              aria-valuenow={downloadProgress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="tts-progress-fill"
                style={{ width: `${downloadProgress}%` }}
              />
            </div>
            <p className="tts-progress-text">
              Descargando la voz… {downloadProgress}%
            </p>
          </div>
        ) : downloading ? (
          <div className="tts-consent-progress">
            <div
              className="tts-progress-bar"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="tts-progress-fill"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="tts-progress-text">
              Descargando la voz… {percent}%
            </p>
          </div>
        ) : null}

        {errorMsg ? (
          <p className="tts-consent-error">
            {errorMsg}
          </p>
        ) : null}

        <div className="tts-consent-actions">
          {!isBusy ? (
            <>
              {hasNeuralForLang ? (
                <>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={handleDownloadNeural}
                    data-autofocus
                  >
                    Descargar voz natural ({neuralSize})
                  </button>
                  <button
                    type="button"
                    className="btn--quiet"
                    onClick={handleUseBrowser}
                  >
                    Usar la voz de mi dispositivo
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handleUseBrowser}
                  data-autofocus
                >
                  Usar la voz de mi dispositivo
                </button>
              )}
              {hasNeuralForLang && isModelDownloaded && onDeleteModel ? (
                <button
                  type="button"
                  className="btn--quiet tts-delete-model-btn"
                  onClick={onDeleteModel}
                >
                  <Icon name="trash" size={15} /> Borrar la voz descargada ({neuralSize})
                </button>
              ) : null}
              <button
                type="button"
                className="btn--quiet tts-dismiss-btn"
                onClick={onDismiss}
              >
                Ahora no
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn--quiet"
              onClick={handleUseBrowser}
            >
              Empezar con la voz de mi dispositivo mientras tanto
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
