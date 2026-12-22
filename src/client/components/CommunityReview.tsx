import { useCallback, useEffect, useState } from "react";
import type { CommunityReviewItem } from "../../shared/community-review";

/** Guías que los lectores comparten: el dueño aprueba solo dominio público. */
export default function CommunityReview() {
  const [items, setItems] = useState<CommunityReviewItem[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [basis, setBasis] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/community");
      if (!res.ok) throw new Error();
      setItems(((await res.json()) as { items: CommunityReviewItem[] }).items);
    } catch {
      setError("No se pudieron cargar las guías por revisar.");
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const act = async (item: CommunityReviewItem, init: RequestInit) => {
    setBusy(item.hash);
    setError("");
    try {
      const res = await fetch(`/api/admin/community/${item.hash}`, init);
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? "No se pudo guardar la decisión.");
      }
      await load();
    } catch {
      setError("No se pudo guardar la decisión.");
    } finally {
      setBusy("");
    }
  };

  return (
    <section className="adm-section" aria-label="Guías de Comunidad">
      <h3 className="eyebrow">Guías de Comunidad</h3>
      <p className="meta">
        Aprueba solo obras de dominio público. Anota el motivo: autor, año de muerte y edición.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {items?.length === 0 ? <p className="meta">No hay guías compartidas.</p> : null}
      {items?.map((item) => (
        <div key={item.hash} className="adm-review">
          <p>
            <strong>{item.title || "Sin título"}</strong>
            {item.author ? ` · ${item.author}` : ""}
            <span className="meta">
              {" "}
              · {item.pendingEtag ? (item.approved ? "Nueva versión por revisar" : "Por revisar") : "Publicada"}
            </span>
          </p>
          {item.chapters.length ? <p className="meta">{item.chapters.join(" · ")}</p> : null}
          {item.basis ? <p className="meta">Motivo: {item.basis}</p> : null}
          {item.pendingEtag ? (
            <label className="adm-field">
              Por qué es de dominio público
              <input
                type="text"
                className="adm-search"
                maxLength={300}
                value={basis[item.hash] ?? ""}
                onChange={(e) => setBasis((prev) => ({ ...prev, [item.hash]: e.target.value }))}
              />
            </label>
          ) : null}
          <div className="actions">
            {item.pendingEtag ? (
              <button
                type="button"
                className="btn"
                disabled={busy !== "" || !basis[item.hash]?.trim()}
                onClick={() =>
                  void act(item, {
                    method: "PUT",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ etag: item.pendingEtag, basis: basis[item.hash] }),
                  })
                }
              >
                Aprobar
              </button>
            ) : null}
            <button
              type="button"
              className="btn--quiet"
              disabled={busy !== ""}
              onClick={() => void act(item, { method: "DELETE" })}
            >
              {item.approved ? "Retirar" : "Rechazar"}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
