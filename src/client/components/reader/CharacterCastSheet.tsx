// «Personajes (hasta aquí)»: el elenco acumulado hasta el punto de lectura,
// 100 % local y sin spoilers. Tocar un nombre despliega su ficha (primera y
// última mención, con quién coincide) y deja saltar a su primera escena.

import { useEffect, useMemo, useState } from "react";

import Dialog from "../Dialog";
import {
  buildCastUpTo,
  buildZeroSpoilerCharacterCard,
  type CastEntry,
  ensureEnglishLexicon,
  type SpoilerBoundary,
} from "../../lib/character-helper";

type Chapter = { index: number; title: string; plainText: string };

export interface CharacterCastSheetProps {
  loadChapters: () => Promise<Chapter[]>;
  boundary: SpoilerBoundary;
  language: string;
  /** Rótulo del capítulo actual para la insignia «Sin spoilers». */
  chapterLabel: string;
  onClose: () => void;
  onJump: (chapterIndex: number, snippet: string) => void;
}

export default function CharacterCastSheet({
  loadChapters,
  boundary,
  language,
  chapterLabel,
  onClose,
  onJump,
}: CharacterCastSheetProps) {
  const [chapters, setChapters] = useState<Chapter[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openName, setOpenName] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadChapters(), ensureEnglishLexicon().catch(() => undefined)])
      .then(([loaded]) => {
        if (!cancelled) setChapters(loaded);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [loadChapters]);

  const cast: CastEntry[] | null = useMemo(
    () => (chapters ? buildCastUpTo(chapters, boundary, language) : null),
    [chapters, boundary, language],
  );

  const card = useMemo(
    () =>
      openName && chapters
        ? buildZeroSpoilerCharacterCard(openName, chapters, boundary, language)
        : null,
    [openName, chapters, boundary, language],
  );

  return (
    <Dialog label="Personajes hasta aquí" onClose={onClose}>
      <div className="sheet-head">
        <strong className="sheet-title">Personajes</strong>
        <button type="button" className="btn--quiet" onClick={onClose} data-autofocus>
          Cerrar
        </button>
      </div>
      <p className="meta cast-boundary">Sin spoilers: solo hasta {chapterLabel}, donde vas.</p>

      {failed ? (
        <p className="meta" role="alert">
          No se pudo leer el libro para reunir a los personajes.
        </p>
      ) : cast === null ? (
        <p className="meta" role="status">
          Reuniendo a los personajes…
        </p>
      ) : cast.length === 0 ? (
        <p className="nb-empty">Todavía no aparecen personajes que se repitan.</p>
      ) : (
        <ul className="cast-list">
          {cast.map((entry) => {
            const open = openName === entry.name;
            return (
              <li key={entry.name} className="cast-row" data-open={open || undefined}>
                <button
                  type="button"
                  className="cast-name"
                  aria-expanded={open}
                  onClick={() => setOpenName(open ? null : entry.name)}
                >
                  <strong>{entry.name}</strong>
                  <span className="meta">
                    {entry.mentions} {entry.mentions === 1 ? "mención" : "menciones"} · desde{" "}
                    {entry.firstChapterTitle}
                  </span>
                </button>
                {open && card ? (
                  <div className="cast-card">
                    {entry.aliases.length || card.aliases.length ? (
                      <p className="meta">
                        También: {[...new Set([...entry.aliases, ...card.aliases])].join(", ")}
                      </p>
                    ) : null}
                    {card.firstMention ? (
                      <blockquote className="cast-quote">
                        <span className="meta">Primera vez · {card.firstMention.chapterTitle}</span>
                        <p>{card.firstMention.sentence}</p>
                      </blockquote>
                    ) : null}
                    {card.recentMention ? (
                      <blockquote className="cast-quote">
                        <span className="meta">Última vez · {card.recentMention.chapterTitle}</span>
                        <p>{card.recentMention.sentence}</p>
                      </blockquote>
                    ) : null}
                    {card.coOccurringCharacters.length ? (
                      <p className="meta">Coincide con: {card.coOccurringCharacters.join(", ")}</p>
                    ) : null}
                    {card.firstMention ? (
                      <button
                        type="button"
                        className="btn--quiet"
                        onClick={() =>
                          onJump(
                            card.firstMention!.chapterIndex,
                            card.firstMention!.sentence.replace(/…$/, ""),
                          )
                        }
                      >
                        Ir a su primera escena
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
