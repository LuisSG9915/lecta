// Bienvenida sin sesión (docs/designs/2026-11-12-planes-y-landing.md): la
// cuenta es obligatoria para entrar. Muestra el gato elegido en el landing
// (o el naranja por defecto), tres clásicos para probar sin cuenta, el acceso
// por correo y, sin red, el aviso de que la primera vez hace falta conexión.
// Se carga con React.lazy.
import { useState } from "react";
import { Companion } from "./Companion";
import AuthForms from "./AuthForms";
import BookCover from "./BookCover";
import { pendingStarterCoat } from "../lib/account-plan";
import { catalogCoverUrl } from "../lib/catalog";
import { TRIAL_BOOKS } from "../lib/trial";
import { COMPANION_COATS } from "../../shared/companion-data";
// Los colores del gato viven aquí: sin esta hoja se pinta negro.
import "../styles/game.css";

// Selección breve de la allowlist de lib/trial.ts.
const TRIAL_PICKS = ["marianela", "lazarillo", "alice-wonderland"] as const;

// La del catálogo es la genérica de Project Gutenberg, con su marca: va la nuestra.
const GENERIC_COVERS: ReadonlySet<string> = new Set(["lazarillo"]);

// La portada del catálogo o, si no llega, la tipográfica de siempre.
function TrialCover({ id }: { id: string }) {
  const [broken, setBroken] = useState(GENERIC_COVERS.has(id));
  const { title, author } = TRIAL_BOOKS[id];
  return broken ? (
    <BookCover book={{ hash: id, name: title, title, author }} />
  ) : (
    <img
      className="cover"
      src={catalogCoverUrl(id)}
      alt={`Portada de ${title}`}
      onError={() => setBroken(true)}
    />
  );
}

export interface WelcomeProps {
  /** Token de restablecer contraseña (?token=). */
  resetToken?: string;
  onResetDone?: () => void;
  offline: boolean;
  /** Aviso del enlace (vencido, cuenta eliminada…). */
  notice?: string;
  onShowLegal?: (kind: "privacy" | "terms") => void;
}

export default function Welcome({
  resetToken,
  onResetDone,
  offline,
  notice,
  onShowLegal,
}: WelcomeProps) {
  const chosenCoat = pendingStarterCoat();

  return (
    <main className="welcome" aria-labelledby="welcome-title">
      <div className="welcome-body">
        <section className="welcome-intro">
          <div className="welcome-cat" aria-hidden="true">
            <Companion
              stage={0}
              mood="awake"
              accessories={[]}
              coatId={chosenCoat ?? "ginger"}
              decorative
              still
            />
          </div>
          <h1 id="welcome-title" className="welcome-title">
            Lee. Las palabras se quedan.
          </h1>
          <p className="welcome-lede">
            Mantén pulsada una palabra, entiéndela y sigue leyendo.
            {chosenCoat ? ` ${COMPANION_COATS[chosenCoat].name} te acompaña.` : ""}
          </p>
        </section>
        {!offline && !resetToken ? (
          <nav className="welcome-trial" aria-labelledby="welcome-trial-title">
            <h2 id="welcome-trial-title" className="welcome-trial-title">
              Prueba con un clásico, sin cuenta
            </h2>
            <ul className="welcome-trial-list">
              {TRIAL_PICKS.map((id) => (
                <li key={id}>
                  <a
                    className="welcome-trial-link"
                    href={`/?probar=${id}`}
                    aria-label={`Leer ${TRIAL_BOOKS[id].title}`}
                  >
                    <TrialCover id={id} />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <section className="welcome-access" aria-label="Entrar o crear cuenta">
          {notice ? (
            <p role="status" className="status">
              {notice}
            </p>
          ) : null}
          {offline ? (
            <p role="status" className="welcome-offline" data-testid="welcome-offline">
              Para crear tu cuenta necesitas conexión, solo esta vez. Después Lecta funciona sin
              internet.
            </p>
          ) : (
            <AuthForms
              initialMode={resetToken ? "reset" : "magic"}
              resetToken={resetToken}
              onSuccess={() => undefined}
              onResetDone={onResetDone}
              onShowLegal={onShowLegal}
            />
          )}
        </section>
      </div>
    </main>
  );
}
