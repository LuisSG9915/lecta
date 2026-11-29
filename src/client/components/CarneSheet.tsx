// Hoja del Carné de Lector sobre el lector (Fase I): permite suscribirse
// desde cualquier PlanNote sin desmontar el libro ni cargar toda la vista «Tú».
import type { PlanSnapshot } from "../lib/account-plan";
import ReaderCard from "./ReaderCard";
import Sheet from "./Sheet";

export default function CarneSheet({
  plan,
  onClose,
}: {
  plan: PlanSnapshot | null;
  onClose: () => void;
}) {
  return (
    <Sheet label="Lecta+" onClose={onClose}>
      <div className="sheet-head">
        <strong className="sheet-title">Lecta+</strong>
        <button
          type="button"
          className="btn--quiet"
          onClick={onClose}
          aria-label="Cerrar"
          data-autofocus
        >
          Cerrar
        </button>
      </div>
      {plan ? (
        <ReaderCard plan={plan} />
      ) : (
        <section className="reader-card" aria-label="Carné de Lector">
          <p className="eyebrow">Carné de Lector</p>
          <strong className="reader-card__state">Lecta+</strong>
          <p className="reader-card__detail">
            Crea tu cuenta gratis o inicia sesión para guardar tus libros, sincronizar tu
            vocabulario y probar Lecta+ 14 días sin tarjeta.
          </p>
          <div className="reader-card__actions">
            <a className="btn btn--primary" href="/?carne=1">
              Crear cuenta o iniciar sesión
            </a>
          </div>
        </section>
      )}
    </Sheet>
  );
}
