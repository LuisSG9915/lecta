import { useState, type ReactNode } from "react";
import Icon from "./Icon";

type JourneyFoldProps = {
  title: string;
  // Contenido extra junto al título (p. ej. «2 idiomas»): visible también
  // cuando la sección está plegada.
  headExtra?: ReactNode;
  // Respeta el estado inicial en móvil y escritorio (por defecto plegado).
  defaultOpen?: boolean;
  children: ReactNode;
};

// Sección plegable de «Camino»: respeta `defaultOpen` tanto en móvil como en
// escritorio para mantener la vista serena y dejar las estadísticas
// secundarias bajo demanda.
export default function JourneyFold({
  title,
  headExtra,
  defaultOpen = false,
  children,
}: JourneyFoldProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <details
      className="journey-fold"
      open={open}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
      }}
    >
      <summary className="journey-fold-summary">
        <h2 className="journey-section-title">{title}</h2>
        {headExtra}
        <span className="journey-fold-chevron" aria-hidden="true">
          <Icon name="chevron-right" size={16} />
        </span>
      </summary>
      <div className="journey-fold-body">{children}</div>
    </details>
  );
}
