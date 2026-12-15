// Invitación a crear cuenta tras guardar la primera palabra sin sesión. Vive
// en la franja flotante del lector: no toma el foco, no pide capa de historial
// y no tapa el dock.
import { useEffect } from "react";
import { trackPlanEvent } from "../../lib/plan-events";
import Icon from "../Icon";

export default function TrialSignupNote({
  form,
  onSignup,
  onDismiss,
}: {
  form: string;
  onSignup: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    trackPlanEvent("app:trial-signup-prompt");
  }, []);
  return (
    <div
      className="reader-hint-toast reader-hint-toast--interactive reader-trial-note"
      role="status"
      aria-live="polite"
    >
      <span className="reader-trial-note__text">
        «{form}» ya se guardó en este navegador. Crea tu cuenta gratis para no perder esta palabra
        ni tu página.
      </span>
      <button
        type="button"
        className="btn reader-trial-note__cta"
        onClick={() => {
          trackPlanEvent("app:trial-signup-prompt-cta");
          onDismiss();
          onSignup();
        }}
      >
        Crear cuenta
      </button>
      <button
        type="button"
        className="btn--quiet reader-trial-note__close"
        aria-label="Seguir leyendo sin cuenta"
        onClick={onDismiss}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
