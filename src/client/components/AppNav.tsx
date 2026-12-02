import type { ReactNode } from "react";
import Icon from "./Icon";
import {
  getSyncStatusLabel,
  isSyncInError,
  useSyncState,
  type SyncState,
} from "../lib/sync-state";

export type NavDestination = "shelf" | "vocabulary" | "vocab" | "journey" | "account";

export interface AppNavProps {
  active: NavDestination;
  onNavigate: (dest: NavDestination) => void;
  dueCount?: number;
  hasJourneyAlert?: boolean;
  syncState?: SyncState;
  hasAccount?: boolean;
  // Ítem «Continuar» del riel lateral (solo escritorio ≥64rem).
  resume?: ReactNode;
}

export function AppNav({
  active,
  onNavigate,
  dueCount = 0,
  hasJourneyAlert = false,
  syncState: syncStateProp,
  hasAccount = false,
  resume,
}: AppNavProps) {
  const globalSync = useSyncState();
  const sync = syncStateProp ?? globalSync;
  const syncLabel = getSyncStatusLabel(sync, hasAccount);

  const isShelf = active === "shelf";
  const isVocab = active === "vocabulary" || active === "vocab";
  const isJourney = active === "journey";
  const isAccount = active === "account";

  const hasError = isSyncInError(sync) || Boolean(sync.sessionExpired);
  const dotClass = !sync.isOnline
    ? "is-offline"
    : hasError
      ? "is-error"
      : sync.pendingChangesCount > 0
        ? "is-pending"
        : "is-synced";

  const indicatorInner = (
    <>
      <span className={`app-nav-sync-dot ${dotClass}`} aria-hidden="true" />
      <span className="app-nav-sync-text">{syncLabel}</span>
    </>
  );

  return (
    <nav className="app-nav" aria-label="Principal">
      {sync.sessionExpired ? (
        // Con la sesión vencida la etiqueta también es la salida:
        // un toque lleva a Perfil, donde está el formulario de acceso.
        <button
          type="button"
          className="app-nav-sync-indicator is-actionable"
          aria-live="polite"
          title="Vuelve a entrar para sincronizar"
          onClick={() => onNavigate("account")}
        >
          {indicatorInner}
        </button>
      ) : (
        <div className="app-nav-sync-indicator" aria-live="polite">
          {indicatorInner}
        </div>
      )}

      <div className="app-nav-items">
        <button
          type="button"
          className={`app-nav-item ${isShelf ? "is-active" : ""}`}
          aria-current={isShelf ? "page" : undefined}
          data-dest="shelf"
          onClick={() => onNavigate("shelf")}
        >
          <Icon name="shelf" size={22} />
          <span className="app-nav-label">Biblioteca</span>
        </button>

        <button
          type="button"
          className={`app-nav-item ${isVocab ? "is-active" : ""}`}
          aria-current={isVocab ? "page" : undefined}
          data-dest="vocabulary"
          onClick={() => onNavigate("vocabulary")}
        >
          <div style={{ position: "relative", display: "inline-flex" }}>
            <Icon name="notebook" size={22} />
            {dueCount > 0 && (
              <span
                className="app-nav-badge"
                aria-label={
                  dueCount > 5
                    ? "Dosis de hoy: 5 palabras para repasar"
                    : `${dueCount} ${dueCount === 1 ? "palabra lista" : "palabras listas"} para repasar`
                }
              >
                {Math.min(5, dueCount)}
              </span>
            )}
          </div>
          <span className="app-nav-label">Herbario</span>
        </button>

        <button
          type="button"
          className={`app-nav-item ${isJourney ? "is-active" : ""}`}
          aria-current={isJourney ? "page" : undefined}
          data-dest="journey"
          onClick={() => onNavigate("journey")}
        >
          <div style={{ position: "relative", display: "inline-flex" }}>
            <Icon name="journey" size={22} />
            {hasJourneyAlert && (
              <span
                className="app-nav-sparkle"
                aria-label="Novedad en tu camino"
              >
                <Icon name="sparkles" size={12} />
              </span>
            )}
          </div>
          <span className="app-nav-label">Camino</span>
        </button>

        <button
          type="button"
          className={`app-nav-item ${isAccount ? "is-active" : ""}`}
          aria-current={isAccount ? "page" : undefined}
          data-dest="account"
          onClick={() => onNavigate("account")}
        >
          <Icon name="you" size={22} />
          <span className="app-nav-label">Tú</span>
        </button>
      </div>

      {resume ? <div className="app-nav-resume">{resume}</div> : null}
    </nav>
  );
}

export default AppNav;
