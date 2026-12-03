// Inbox de festejos del compañero (fase 5): lo que el juego ya ganó
// — logros nuevos, subidas de nivel o un cambio de etapa — y la interfaz
// aún no anuncia. Módulo puro: entra la proyección vigente más lo ya
// importado (baselines) y lo ya visto (receipts), y sale la cola de
// pendientes. No toca XP, estadísticas ni logros: solo decide qué
// tarjeta falta por mostrarse.
//
// Reglas duras:
// - Un premio importado en un baseline v1 NUNCA celebra (ya existía
//   cuando se migró).
// - Lo que ya tiene recibo «achievement-seen:<id>», «level-seen:<n>» o
//   «stage-seen:<etapa>» no se repite — ni tras remontar ni tras
//   sincronizar desde otro dispositivo.
// - Varios logros pendientes se agrupan en UNA tarjeta.
// - Saltos de varios niveles se agrupan en UNA tarjeta con el nivel
//   más alto; si coincide con una evolución de etapa, se celebra junta.
// - La evolución es una sola: la etapa actual proyectada; si ya se
//   celebró con recibo, nada pendiente.
// - El pull/sync no genera festejos ficticios: solo llegan logros o
//   XP reales de eventos, y el filtro de baseline/recibos decide.

import {
  ACHIEVEMENTS,
  catStageForLevel,
  levelFor,
  type GameState,
} from "./gamification";
import {
  receiptIdFor,
  type CompanionReceipt,
  type LegacyGameBaseline,
} from "../../shared/companion-data";

export type CelebrationItem =
  // Logros pendientes agrupados: ids (para el recibo) + títulos.
  | { kind: "achievements"; ids: string[]; titles: string[] }
  // Subida de nivel proyectada y aún no vista (con salto de varios niveles agrupado).
  | { kind: "level"; level: number; crossed: number[]; stage?: number }
  // Cambio de etapa proyectado y aún no celebrado (fallback si no se agrupó con nivel).
  | { kind: "stage"; stage: number };

export function pendingCelebrations(input: {
  state: GameState;
  baselines: LegacyGameBaseline[];
  receipts: CompanionReceipt[];
}): CelebrationItem[] {
  const seen = new Set(input.receipts.map((r) => r.id));
  // Lo que venía de la migración v1 no es «nuevo»: ni sus logros ni
  // su nivel cuentan como premio fresco.
  const baselineAchievements = new Set<string>();
  let baselineXp = 0;
  for (const b of input.baselines) {
    for (const id of Object.keys(b.state.achievements))
      baselineAchievements.add(id);
    if (b.state.xp > baselineXp) baselineXp = b.state.xp;
  }

  // Solo logros del catálogo vigente, ganados en `state`, que no
  // vinieran en la baseline ni tengan recibo de visto. Orden de
  // obtención para un texto estable («el primero y N más»).
  const ids = ACHIEVEMENTS.filter(
    (a) =>
      input.state.achievements[a.id] !== undefined &&
      !baselineAchievements.has(a.id) &&
      !seen.has(receiptIdFor("achievement-seen", a.id)),
  )
    .map((a) => a.id)
    .sort(
      (a, b) => input.state.achievements[a] - input.state.achievements[b],
    );

  const items: CelebrationItem[] = [];
  if (ids.length) {
    const titleById = new Map(ACHIEVEMENTS.map((a) => [a.id, a.title]));
    items.push({
      kind: "achievements",
      ids,
      titles: ids.map((id) => titleById.get(id) ?? id),
    });
  }

  const currentLevel = levelFor(input.state.xp);
  const baseLevel = levelFor(baselineXp);

  const unseenCrossed: number[] = [];
  for (let lvl = baseLevel + 1; lvl <= currentLevel; lvl++) {
    if (!seen.has(receiptIdFor("level-seen", String(lvl)))) {
      unseenCrossed.push(lvl);
    }
  }

  const stage = catStageForLevel(currentLevel);
  const baseStage = catStageForLevel(baseLevel);
  const hasPendingStage =
    stage > baseStage &&
    !seen.has(receiptIdFor("stage-seen", String(stage)));

  if (unseenCrossed.length > 0) {
    const highestLevel = Math.max(...unseenCrossed);
    items.push({
      kind: "level",
      level: highestLevel,
      crossed: unseenCrossed,
      ...(hasPendingStage ? { stage } : {}),
    });
  } else if (hasPendingStage) {
    items.push({ kind: "stage", stage });
  }

  return items;
}

// ---------- Cartas y Notas del Buzón del Gato (Lecta v2.0 - B.2) ----------

export interface CompanionLetter {
  id: string;
  date: number;
  title: string;
  note: string;
  signOff: string;
  read: boolean;
  fromCat: boolean;
  achievementId?: string;
  rankName?: string;
  bookTitle?: string;
  learnedWord?: string;
}

export const COMPANION_LETTERS_KEY = "companion:letters:v1";

export function generateDeterministicCompanionLetter(input: {
  id?: string;
  date?: number;
  catName?: string;
  achievementTitle?: string;
  rankName?: string;
  bookTitle?: string;
  finishedBookTitle?: string;
  masteredWord?: string;
  chaptersFollowed?: { atEase: number; answered: number };
}): CompanionLetter {
  const catName = input.catName || "Michi";
  const date = input.date ?? Date.now();
  let title = "¡Una nota de tu compañero!";
  let note = "¡Has tenido una lectura maravillosa hoy! Me encanta acompañarte mientras descubres nuevas historias.";
  let bookTitle = input.bookTitle;

  if (input.finishedBookTitle) {
    bookTitle = input.finishedBookTitle;
    title = `Cerraste «${input.finishedBookTitle}»`;
    note = `Terminaste «${input.finishedBookTitle}». Cada libro que cierras deja palabras e imágenes que ya forman parte de tu lectura.`;
  } else if (input.achievementTitle) {
    title = `¡Logro alcanzado: ${input.achievementTitle}!`;
    note = `¡Qué alegría verte alcanzar el sello de «${input.achievementTitle}»! Tu constancia llena nuestro rincón de tinta y orgullo.`;
  } else if (input.rankName) {
    title = `¡Nuevo rango: ${input.rankName}!`;
    note = `¡Ahora eres oficialmente un «${input.rankName}»! Cada página leída eleva tu nivel en el Santuario.`;
  } else if (input.masteredWord) {
    title = `¡Dominaste «${input.masteredWord}»!`;
    note = `La palabra «${input.masteredWord}» ya está grabada en tu memoria. ${input.bookTitle ? `Resonará con fuerza cuando sigas leyendo «${input.bookTitle}».` : "¡Sigue enriqueciendo tu vocabulario!"}`;
  } else if (input.chaptersFollowed && input.chaptersFollowed.atEase > 0) {
    const { atEase, answered } = input.chaptersFollowed;
    title =
      atEase === 1
        ? "Tu primer capítulo seguido sin perder el hilo"
        : `Seguiste el hilo en ${atEase} capítulos`;
    note =
      atEase === 1
        ? "Marcaste que seguiste el hilo al cerrar un capítulo. Leer con calma y entender lo que pasa es el verdadero avance."
        : `Llevas ${atEase} de ${answered} capítulos valorados siguiendo el hilo con soltura. Se nota que tu lectura va ganando terreno.`;
  }

  return {
    id: input.id ?? `letter-${date}-${Math.random().toString(36).slice(2, 7)}`,
    date,
    title,
    note,
    signOff: `Con cariño, ${catName}`,
    read: false,
    fromCat: true,
    achievementId: input.achievementTitle,
    rankName: input.rankName,
    bookTitle,
    learnedWord: input.masteredWord,
  };
}

export interface RealCompanionLettersInput {
  catName?: string;
  storedLetters: CompanionLetter[];
  finishedBooks: Array<{ hash: string; title: string; finishedAt?: number }>;
  masteredWords: Array<{
    key: string;
    word: string;
    bookTitle?: string | null;
    masteredAt?: number;
  }>;
  chapterFollows?: { answered: number; atEase: number };
  fallbackDate?: number;
}

const isLegacyFillerLetter = (letter: CompanionLetter): boolean =>
  letter.id === "letter-welcome" ||
  (letter.rankName === "Caminante de Papel" &&
    letter.title.startsWith("¡Nuevo rango"));

/**
 * Construye la correspondencia real del Buzón del Gato a partir de hechos
 * verificables del recorrido (libros concluidos, palabras asentadas o
 * dominadas, capítulos donde siguió el hilo), preservando el estado «leída»
 * de cartas ya guardadas. Solo usa una carta inicial cuando aún no existe
 * ningún hecho real.
 */
export function buildRealCompanionLetters(
  input: RealCompanionLettersInput,
): CompanionLetter[] {
  const catName = input.catName || "Michi";
  const fallbackDate = input.fallbackDate ?? Date.now();
  const storedById = new Map(input.storedLetters.map((l) => [l.id, l]));

  const generated: CompanionLetter[] = [];
  const generatedIds = new Set<string>();

  const pushReal = (letter: CompanionLetter) => {
    if (generatedIds.has(letter.id)) return;
    generatedIds.add(letter.id);
    const saved = storedById.get(letter.id);
    generated.push(
      saved
        ? { ...letter, read: saved.read, date: saved.date || letter.date }
        : letter,
    );
  };

  // 1. Libros concluidos (hasta 3 más recientes)
  const books = [...input.finishedBooks]
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
    .slice(0, 3);
  for (const b of books) {
    if (!b.hash || !b.title.trim()) continue;
    pushReal(
      generateDeterministicCompanionLetter({
        id: `fact:book:${b.hash}`,
        date: b.finishedAt && b.finishedAt > 0 ? b.finishedAt : fallbackDate,
        catName,
        finishedBookTitle: b.title.trim(),
      }),
    );
  }

  // 2. Palabras asentadas o dominadas (hasta 3 más recientes)
  const words = [...input.masteredWords]
    .sort((a, b) => (b.masteredAt ?? 0) - (a.masteredAt ?? 0))
    .slice(0, 3);
  for (const w of words) {
    if (!w.key || !w.word.trim()) continue;
    pushReal(
      generateDeterministicCompanionLetter({
        id: `fact:word:${w.key}`,
        date: w.masteredAt && w.masteredAt > 0 ? w.masteredAt : fallbackDate,
        catName,
        masteredWord: w.word.trim(),
        bookTitle: w.bookTitle ?? undefined,
      }),
    );
  }

  // 3. Capítulos en los que el lector marcó «Seguí el hilo»
  if (input.chapterFollows && input.chapterFollows.atEase > 0) {
    const milestoneKey = input.chapterFollows.atEase >= 3 ? "steady" : "first";
    pushReal(
      generateDeterministicCompanionLetter({
        id: `fact:follow:${milestoneKey}`,
        date: fallbackDate,
        catName,
        chaptersFollowed: input.chapterFollows,
      }),
    );
  }

  // Conservar otras cartas genuinas guardadas (no las de relleno obsoletas)
  for (const saved of input.storedLetters) {
    if (generatedIds.has(saved.id) || isLegacyFillerLetter(saved)) continue;
    generatedIds.add(saved.id);
    generated.push(saved);
  }

  if (generated.length > 0) {
    return generated.sort((a, b) => b.date - a.date);
  }

  const savedWelcome = storedById.get("letter-welcome");
  return [
    {
      id: "letter-welcome",
      date: savedWelcome?.date ?? fallbackDate,
      title: "Bienvenido a tu rincón de lectura",
      note: "Cuando termines un libro, asientes una palabra de tu Herbario o sigas el hilo de un capítulo, aquí guardaré una nota con ese momento.",
      signOff: `Con cariño, ${catName}`,
      read: savedWelcome?.read ?? false,
      fromCat: true,
    },
  ];
}

export function parseCompanionLetters(raw: string | null | undefined): CompanionLetter[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((item) => typeof item === "object" && item !== null && typeof item.note === "string");
  } catch {
    return [];
  }
}
