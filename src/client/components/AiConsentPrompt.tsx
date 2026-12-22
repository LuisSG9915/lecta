import { useEffect, useRef, useState } from "react";
import { registerAiConsentAsker, type AiAnswer } from "../lib/ai-consent";
import Dialog from "./Dialog";

/** Pregunta, la primera vez que hace falta, si Lecta puede usar IA. */
export default function AiConsentPrompt() {
  const [open, setOpen] = useState(false);
  const resolveRef = useRef<((answer: AiAnswer) => void) | null>(null);

  const answer = (value: AiAnswer) => {
    resolveRef.current?.(value);
    resolveRef.current = null;
    setOpen(false);
  };

  useEffect(() => {
    const unregister = registerAiConsentAsker(
      () =>
        new Promise<AiAnswer>((resolve) => {
          resolveRef.current = resolve;
          setOpen(true);
        }),
    );
    return () => {
      unregister();
      resolveRef.current?.("later");
      resolveRef.current = null;
    };
  }, []);

  if (!open) return null;
  return (
    <Dialog label="Usar inteligencia artificial" onClose={() => answer("later")}>
      <div className="sheet-head">
        <strong className="sheet-title">¿Usar IA para esto?</strong>
      </div>
      <p>
        Se envía solo el texto necesario: la palabra y su frase, el fragmento que quieras
        entender o traducir, o la oración que escribas. Nunca el libro completo, tu nombre ni tu
        correo.
      </p>
      <p>
        Lo procesa Cloudflare con un modelo de DeepSeek. Si falla, se envía a DeepSeek, empresa con
        sede en China, que aplica su propia política de datos.
      </p>
      <p className="meta">Al aceptar, Lecta también buscará sola las definiciones que falten y preparará tu nota semanal. Puedes cambiarlo en Tú.</p>
      <div className="actions">
        <button
          type="button"
          className="btn btn--primary"
          data-autofocus
          onClick={() => answer("yes")}
        >
          Usar IA
        </button>
        <button type="button" className="btn" onClick={() => answer("no")}>
          No usar IA
        </button>
        <button type="button" className="btn--quiet" onClick={() => answer("later")}>
          Ahora no
        </button>
      </div>
    </Dialog>
  );
}
