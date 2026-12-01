// «Capítulo N de M» de la estantería: se guarda aparte de la posición
// (que viaja al servidor) en el almacén local del dispositivo. Solo vale
// mientras coincidan sección y ancla con la posición guardada; una
// posición de otro dispositivo cae al conteo por secciones.
// Vive aparte de `chapter-labels.ts` para que la estantería (arranque) no
// arrastre `chapters.ts` al JS inicial: aquí no se importa nada.
export type StoredChapterPlace = {
  sectionIndex: number;
  anchor?: string;
  n: number;
  total: number;
};

export const CHAPTER_PLACE_PREFIX = "lecta:chapter_place:";

export function loadChapterPlace(bookHash: string): StoredChapterPlace | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(`${CHAPTER_PLACE_PREFIX}${bookHash}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredChapterPlace;
    return typeof parsed?.n === "number" && typeof parsed.total === "number" ? parsed : null;
  } catch {
    return null;
  }
}

/** «Capítulo N de M» para la estantería; null sin datos. */
export function chapterPlaceText(
  bookHash: string,
  position: { sectionIndex: number; anchor?: string } | undefined,
  sectionCount: number | undefined,
): string | null {
  if (!position) return null;
  const place = loadChapterPlace(bookHash);
  if (
    place &&
    place.sectionIndex === position.sectionIndex &&
    (place.anchor ?? "") === (position.anchor ?? "")
  )
    return `Capítulo ${place.n} de ${place.total}`;
  return sectionCount ? `Capítulo ${position.sectionIndex + 1} de ${sectionCount}` : null;
}

/** Aviso al reabrir: el capítulo del índice si se conoce; si no, la sección EPUB. */
export function resumeStatusText(
  bookHash: string,
  position: { sectionIndex: number; anchor?: string },
): string {
  const place = chapterPlaceText(bookHash, position, undefined);
  return place
    ? `Volviste al ${place.replace(/^C/, "c")}.`
    : `Volviste al capítulo ${position.sectionIndex + 1}.`;
}
