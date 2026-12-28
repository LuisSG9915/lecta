import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useModalBehavior } from "../lib/modal";
import Dialog from "./Dialog";
import { defaultLevelTheta, inputsForCoverage, levelThetaOf } from "../lib/coverage";
import { reportClientError } from "../lib/client-errors";
import {
  captureDbScope,
  listAllReviews,
  listIntervals,
  listKnowledge,
  listPositions,
  listReadingEvents,
  listSavedWords,
  loadSessionValue,
  saveSessionValue,
  type KnownWord,
  type ReadingEvent,
  type SavedBookPosition,
  type SavedInterval,
  type SavedReview,
  type SavedWord,
  type StoredBook,
} from "../lib/idb";
import { useCompanionSafe } from "./CompanionProvider";
import Icon from "./Icon";
import { levelProgress, listFamilyProgress } from "../lib/gamification";
import { isReviewDueWord } from "../lib/fsrs-light";
import {
  bookLabel,
  computeLanguageLexicalGrowth,
  computeRealReadingTrend,
  extractFlowingWords,
  finishedBookHashes,
  readingRecords,
  totalReadingMs,
  weeksHistory,
  wordStages,
} from "../lib/journey";
import { booksInProgress } from "../lib/journey-insights";
import {
  Seal,
  FAMILY_TO_SEAL_CATEGORY,
  SEAL_CATEGORY_LABELS,
  toRoman,
  type SealCategory,
} from "./Seal";
import { ProgressInk } from "./ProgressInk";
import BookCover from "./BookCover";
import { bookDisplayName } from "../lib/cover";
import { CompanionStage } from "./CompanionStage";
import ReadingActivity from "./ReadingActivity";
import JourneyInsights from "./JourneyInsights";
const StudyPlanCard = lazy(() => import("./StudyPlanCard"));
const FluencyForecastCard = lazy(() => import("./FluencyForecastCard"));
const CoachCard = lazy(() => import("./CoachCard"));
const ExlibrisModal = lazy(() => import("./ExlibrisModal"));
const BookColophonSheet = lazy(() => import("./reader/BookColophonSheet"));
import PlanNote from "./PlanNote";
import { Companion } from "./Companion";
import { useCloseOnBack } from "../hooks/useCloseOnBack";
import { useUserPlan } from "../lib/account-plan";
import {
  activeDayKeysFromIntervals,
  dayKeyOf,
  timeByDay,
} from "../lib/reading-activity";
import { summarizeChapterFollows } from "../lib/chapter-follow";
import {
  DAY_GOAL_MS,
  parseReadingGoal,
  READING_GOAL_KEY,
  serializeGoal,
  serializeReadingGoal,
  weeklyGoalProgress,
  type ReadingGoal,
} from "../lib/reading-goal";
import {
  buildRealCompanionLetters,
  COMPANION_LETTERS_KEY,
  parseCompanionLetters,
  type CompanionLetter,
} from "../lib/companion-inbox";

export interface JourneyProps {
  /** «page»: destino de la barra. «overlay»: hoja sobre el libro abierto. */
  presentation?: "page" | "overlay";
  onClose: () => void;
  books: Pick<
    StoredBook,
    "hash" | "name" | "title" | "author" | "language" | "cover"
  >[];
  onOpenBook?: (hash: string) => void;
  onOpenVocab?: () => void;
}

type JourneyDetail = "month" | "vocab" | "books" | "companion";
type JourneyView = "today" | JourneyDetail;

const DETAIL_TITLES: Record<JourneyDetail, string> = {
  month: "Ritmo del mes",
  vocab: "Vocabulario",
  books: "Libros terminados",
  companion: "Tu gato",
};

const WEEKDAY_LABELS = ["L", "M", "X", "J", "V", "S", "D"] as const;
const WEEKDAY_NAMES = [
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
] as const;
const DAILY_DOSE_LIMIT = 5;
const DEFAULT_DAILY_GOAL_MIN = 15;
const DEFAULT_WEEKLY_TARGET = 5;

function formatMinutes(min: number): string {
  if (min <= 0) return "0 min";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}

function formatDate(dayKey: string): string {
  const parts = dayKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((p) => isNaN(p))) return dayKey;
  const [y, m, d] = parts;
  const date = new Date(y, m - 1, d, 12);
  return date.toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

function shiftDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays, 12));
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

function computeStreakFromDays(activeDays: Set<string>, todayKey: string): number {
  let cursor = activeDays.has(todayKey) ? todayKey : shiftDayKey(todayKey, -1);
  let count = 0;
  while (activeDays.has(cursor) && count < 3650) {
    count += 1;
    cursor = shiftDayKey(cursor, -1);
  }
  return count;
}

// Una lectura de IndexedDB que no se resuelve no puede dejar la vista en
// «Cargando tu camino…» para siempre: cada trabajo caduca, el recorrido
// se pinta con lo que haya y se ofrece reintentar.
const JOURNEY_READ_TIMEOUT_MS = 6_000;

type DeadlineResult<T> = { value: T; timedOut: boolean };

function withDeadline<T>(
  work: Promise<T>,
  fallback: T,
): Promise<DeadlineResult<T>> {
  return new Promise<DeadlineResult<T>>((resolve) => {
    let done = false;
    const finish = (value: T, timedOut: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ value, timedOut });
    };
    const timer = setTimeout(
      () => finish(fallback, true),
      JOURNEY_READ_TIMEOUT_MS,
    );
    work.then(
      (value) => finish(value, false),
      () => finish(fallback, true),
    );
  });
}

export default function Journey({
  presentation = "overlay",
  onClose,
  books,
  onOpenBook,
  onOpenVocab,
}: JourneyProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Con el panel del gato (Vestidor) encima, Camino sigue montado pero
  // oculto y sin trampa de foco: al cerrar el panel (botón o «atrás») el
  // lector vuelve a Camino donde estaba, sin apilar dos capas modales.
  const companionPanelOpen = useCompanionSafe()?.open === true;
  const isPage = presentation === "page";
  const covered = !isPage && companionPanelOpen;
  useModalBehavior(ref, onClose, { enabled: !isPage && !companionPanelOpen });
  // Free con plan conocido: una sola nota de Lecta+ agrupa coach, plan y predicción.
  const isFreePlan = useUserPlan()?.plan === "free";

  const [activeTab, setActiveTab] = useState<JourneyView>("today");
  // Portada: dónde estaba el desplazamiento al abrir un detalle, para volver ahí.
  const homeScroll = useRef(0);
  const lastDetail = useRef<JourneyDetail | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  const [loading, setLoading] = useState(true);
  const [loadIssue, setLoadIssue] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [intervals, setIntervals] = useState<SavedInterval[]>([]);
  const [words, setWords] = useState<SavedWord[]>([]);
  const [knownWords, setKnownWords] = useState<KnownWord[]>([]);
  const [positions, setPositions] = useState<SavedBookPosition[]>([]);
  const [reviews, setReviews] = useState<SavedReview[]>([]);
  const [readingEvents, setReadingEvents] = useState<ReadingEvent[]>([]);
  const [readingGoal, setReadingGoal] = useState<ReadingGoal | null>(null);
  const [chapterFollows, setChapterFollows] = useState({ answered: 0, atEase: 0 });
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Estados interactivos para modales y filtros
  const [activeSealFamily, setActiveSealFamily] = useState<string | null>(null);
  const [isInboxOpen, setIsInboxOpen] = useState(false);
  const [isGoalModalOpen, setIsGoalModalOpen] = useState(false);
  const [selectedGoalMinutes, setSelectedGoalMinutes] = useState(DEFAULT_DAILY_GOAL_MIN);
  const [selectedLang, setSelectedLang] = useState<string>("all");
  const [exlibrisBookHash, setExlibrisBookHash] = useState<string | null>(null);
  const [colophonBookHash, setColophonBookHash] = useState<string | null>(null);

  const companion = useCompanionSafe();
  const companionEnabled = Boolean(companion?.enabled && companion?.state);

  const openDetail = (view: JourneyDetail) => {
    homeScroll.current = isPage ? window.scrollY : (ref.current?.scrollTop ?? 0);
    setActiveTab(view);
  };
  const backToHome = () => setActiveTab("today");
  useCloseOnBack(activeTab !== "today", backToHome);
  useLayoutEffect(() => {
    if (activeTab === "today" && !lastDetail.current) return;
    const top = activeTab === "today" ? homeScroll.current : 0;
    if (isPage) window.scrollTo(0, top);
    else if (ref.current) ref.current.scrollTop = top;
    if (activeTab === "today") {
      document.getElementById(`journey-row-${lastDetail.current}`)?.focus({ preventScroll: true });
      lastDetail.current = null;
    } else {
      lastDetail.current = activeTab;
      backRef.current?.focus({ preventScroll: true });
    }
  }, [activeTab, isPage]);

  const retryLoad = () => {
    setLoadIssue(false);
    setLoading(true);
    setReloadToken((token) => token + 1);
  };

  const [storedLetters, setStoredLetters] = useState<CompanionLetter[]>([]);
  const [welcomeDate] = useState(() => Date.now());
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  useEffect(() => {
    let cancelled = false;
    const scope = captureDbScope();
    Promise.all([
      withDeadline(listIntervals(scope), [] as SavedInterval[]),
      withDeadline(listSavedWords(undefined, scope), [] as SavedWord[]),
      withDeadline(listPositions(scope), [] as SavedBookPosition[]),
      withDeadline(listAllReviews(scope), [] as SavedReview[]),
      withDeadline(listKnowledge(undefined, scope), [] as KnownWord[]),
      withDeadline(listReadingEvents(undefined, scope), [] as ReadingEvent[]),
      withDeadline(Promise.resolve(loadSessionValue(COMPANION_LETTERS_KEY, scope)), null),
      withDeadline(Promise.resolve(loadSessionValue(READING_GOAL_KEY, scope)), null),
    ])
      .then(([ints, wrds, pos, revs, knw, events, rawLetters, rawGoal]) => {
        if (cancelled) return;
        setNowMs(Date.now());
        setIntervals(ints.value);
        setWords(wrds.value.filter((w) => !w.deleted));
        setPositions(pos.value);
        setReviews(revs.value);
        setKnownWords(knw.value || []);
        setReadingEvents(events.value || []);

        const parsedLetters = parseCompanionLetters(rawLetters.value);
        if (parsedLetters.length > 0) {
          setStoredLetters(parsedLetters);
        }

        const parsedGoal = parseReadingGoal(rawGoal.value);
        setReadingGoal(parsedGoal);
        if (parsedGoal) {
          const mins = parsedGoal.dailyGoalMs
            ? Math.max(1, Math.round(parsedGoal.dailyGoalMs / 60_000))
            : DEFAULT_DAILY_GOAL_MIN;
          setSelectedGoalMinutes(mins);
        }

        const degraded = [ints, wrds, pos, revs, knw, events, rawLetters, rawGoal].some(
          (item) => item.timedOut,
        );
        if (!cancelled) setLoadIssue(degraded);
        if (degraded) {
          reportClientError({ name: "Recorrido", code: "idb_load_incompleto" });
        }
      })
      .catch(() => {
        if (!cancelled) setLoadIssue(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  // Nivel por idioma: el umbral de la evidencia, como Cuenta y Explora.
  const [levelThetaByLang, setLevelThetaByLang] = useState<Record<string, number>>({});
  useEffect(() => {
    let cancelled = false;
    const scope = captureDbScope();
    void Promise.all(
      (["es", "en"] as const).map(async (lang) => {
        const inputs = await inputsForCoverage(lang, scope).catch(() => null);
        return [lang, inputs ? levelThetaOf(inputs.threshold) : defaultLevelTheta(lang)] as const;
      }),
    ).then((pairs) => {
      if (!cancelled) setLevelThetaByLang(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  useEffect(() => {
    let cancelled = false;
    summarizeChapterFollows(captureDbScope())
      .then((summary) => {
        if (!cancelled) setChapterFollows(summary);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const todayKey = useMemo(() => dayKeyOf(nowMs, timeZone), [nowMs, timeZone]);

  const totalMs = useMemo(() => totalReadingMs(intervals), [intervals]);
  const totalMinutes = useMemo(() => Math.round(totalMs / 60_000), [totalMs]);
  const stages = useMemo(() => wordStages(words), [words]);
  const settledTotal = stages.settledCount + stages.masteredCount;
  const dueCount = useMemo(
    () => words.filter((w) => isReviewDueWord(w, new Date(nowMs))).length,
    [words, nowMs],
  );
  const doseToday = Math.min(dueCount, DAILY_DOSE_LIMIT);

  const settledPct =
    stages.total > 0 ? Math.round((settledTotal / stages.total) * 100) : 0;
  const learningPct =
    stages.total > 0
      ? Math.round((stages.learningCount / stages.total) * 100)
      : 0;
  const newPct =
    stages.total > 0 ? Math.max(0, 100 - settledPct - learningPct) : 0;

  const records = useMemo(
    () => readingRecords(intervals, words, reviews),
    [intervals, words, reviews],
  );
  const finishedHashes = useMemo(
    () => finishedBookHashes(positions, companion?.state?.finishedBooks),
    [positions, companion?.state?.finishedBooks],
  );
  // Cuenta sin nada que contar todavía: una invitación en vez de ceros.
  const isNewReader =
    !loadIssue &&
    intervals.length === 0 &&
    words.length === 0 &&
    finishedHashes.length === 0;
  const weeks = useMemo(
    () => weeksHistory(intervals, 8, timeZone, nowMs),
    [intervals, timeZone, nowMs],
  );
  const maxWeekMinutes = useMemo(() => {
    const max = Math.max(...weeks.map((w) => w.minutes), 0);
    return Math.max(max, 30);
  }, [weeks]);

  const booksByHash = useMemo(
    () => new Map(books.map((b) => [b.hash, b])),
    [books],
  );
  const positionsByHash = useMemo(
    () => new Map(positions.map((p) => [p.bookHash, p])),
    [positions],
  );

  // Libros en curso (ordenados por más reciente)
  const inProgressBooks = useMemo(
    () => booksInProgress(intervals, positions, books, 12),
    [intervals, positions, books],
  );
  // Tiempo por día y progreso de Hoy / Esta semana
  const dayMsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of timeByDay(intervals, timeZone)) {
      map.set(d.dayKey, d.ms);
    }
    return map;
  }, [intervals, timeZone]);

  const effectiveDailyGoalMs = useMemo(() => {
    if (readingGoal?.dailyGoalMs && readingGoal.dailyGoalMs > 0) {
      return readingGoal.dailyGoalMs;
    }
    return DEFAULT_DAILY_GOAL_MIN * 60_000;
  }, [readingGoal]);

  const dailyGoalMinutes = Math.max(1, Math.round(effectiveDailyGoalMs / 60_000));
  const todayMs = dayMsMap.get(todayKey) ?? 0;
  const todayMinutes = Math.round(todayMs / 60_000);
  const todayReadPct = Math.min(1, todayMs / effectiveDailyGoalMs);

  const weeklyTarget = readingGoal?.daysPerWeek ?? DEFAULT_WEEKLY_TARGET;
  const weeklyThresholdMs = readingGoal?.dailyGoalMs ?? DAY_GOAL_MS;
  const weeklyProgress = useMemo(
    () =>
      weeklyGoalProgress(
        intervals,
        nowMs,
        timeZone,
        weeklyTarget,
        weeklyThresholdMs,
      ),
    [intervals, nowMs, timeZone, weeklyTarget, weeklyThresholdMs],
  );

  const weekDaysDetail = useMemo(
    () =>
      weeklyProgress.days.map((d, idx) => {
        const ms = dayMsMap.get(d.dayKey) ?? 0;
        const minutes = Math.round(ms / 60_000);
        const isToday = d.dayKey === todayKey;
        const isFuture = d.dayKey > todayKey;
        return {
          dayKey: d.dayKey,
          label: WEEKDAY_LABELS[idx] ?? "",
          name: WEEKDAY_NAMES[idx] ?? "",
          ms,
          minutes,
          read: d.read,
          isToday,
          isFuture,
        };
      }),
    [weeklyProgress.days, dayMsMap, todayKey],
  );

  // «Tu semana» en una frase: minutos y días con lectura, y palabras repasadas.
  const weekSummary = useMemo(() => {
    const read = weekDaysDetail.filter((d) => d.ms > 0);
    const minutes = Math.round(read.reduce((acc, d) => acc + d.ms, 0) / 60_000);
    const days = new Set(weekDaysDetail.map((d) => d.dayKey));
    const reviewed = new Set(
      reviews
        .filter(
          (r) =>
            r.kind !== "reencounter" &&
            r.kind !== "declared" &&
            days.has(dayKeyOf(r.createdAt, timeZone)),
        )
        .map((r) => `${r.language}:${r.form}`),
    ).size;
    const parts = [
      read.length > 0
        ? `leíste ${minutes > 0 ? formatMinutes(minutes) : "menos de un minuto"} en ${read.length} ${read.length === 1 ? "día" : "días"}`
        : "",
      reviewed > 0 ? `repasaste ${reviewed} ${reviewed === 1 ? "palabra" : "palabras"}` : "",
    ].filter(Boolean);
    if (parts.length === 0) return "Aún no has leído esta semana. Unos minutos bastan para empezar.";
    const text = parts.join(" y ");
    return `${text[0].toUpperCase()}${text.slice(1)}.`;
  }, [weekDaysDetail, reviews, timeZone]);

  const hasPurrShield = (readingGoal?.streakShields ?? 0) > 0;

  const streakDays = useMemo(() => {
    if (companion?.state?.stats?.streakDays != null) {
      return companion.state.stats.streakDays;
    }
    const activeDays = activeDayKeysFromIntervals(intervals, timeZone, DAY_GOAL_MS);
    return computeStreakFromDays(activeDays, todayKey);
  }, [companion?.state?.stats?.streakDays, intervals, timeZone, todayKey]);

  // Evidencia real: palabras que antes te detuvieron y hoy ya fluyen.
  const flowingWords = useMemo(
    () => extractFlowingWords({ words, reviews, books, limit: 5 }),
    [words, reviews, books],
  );

  const realTrend = useMemo(
    () =>
      computeRealReadingTrend({
        words,
        reviews,
        readingEvents,
        chapterFollows,
        timeZone,
      }),
    [words, reviews, readingEvents, chapterFollows, timeZone],
  );

  const lexicalGrowths = useMemo(
    () =>
      computeLanguageLexicalGrowth({
        knownWords,
        savedWords: words,
        reviews,
        books,
        levelThetaByLang,
      }),
    [knownWords, words, reviews, books, levelThetaByLang],
  );

  const displayedGrowths = useMemo(() => {
    if (selectedLang === "all") return lexicalGrowths;
    const filtered = lexicalGrowths.filter((g) => g.lang === selectedLang);
    return filtered.length > 0 ? filtered : lexicalGrowths;
  }, [lexicalGrowths, selectedLang]);

  const exlibrisBook = exlibrisBookHash ? booksByHash.get(exlibrisBookHash) : undefined;
  const exlibrisBookLabel = exlibrisBookHash ? bookLabel(exlibrisBook) : null;
  const exlibrisBookWords = useMemo(() => {
    if (!exlibrisBookHash) return [];
    return words
      .filter((w) => !w.deleted && w.bookHash === exlibrisBookHash)
      .slice()
      .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
      .map((w) => w.lemma?.trim() || w.form?.trim() || "")
      .filter(Boolean);
  }, [exlibrisBookHash, words]);
  const exlibrisBookMinutes = useMemo(() => {
    if (!exlibrisBookHash) return 0;
    const ms = totalReadingMs(intervals.filter((iv) => iv.bookHash === exlibrisBookHash));
    return ms > 0 ? Math.max(1, Math.round(ms / 60_000)) : 0;
  }, [exlibrisBookHash, intervals]);

  const colophonBook = colophonBookHash ? booksByHash.get(colophonBookHash) : undefined;
  const colophonBookLabel = colophonBookHash ? bookLabel(colophonBook) : null;
  const colophonSectionIndex = colophonBookHash
    ? (positionsByHash.get(colophonBookHash)?.sectionIndex ?? 0)
    : 0;

  const bookStatsByHash = useMemo(() => {
    const map = new Map<string, { minutes: number; wordCount: number }>();
    for (const hash of finishedHashes) {
      const ms = totalReadingMs(intervals.filter((iv) => iv.bookHash === hash));
      const minutes = ms > 0 ? Math.max(1, Math.round(ms / 60_000)) : 0;
      const wordCount = words.filter((w) => !w.deleted && w.bookHash === hash).length;
      map.set(hash, { minutes, wordCount });
    }
    return map;
  }, [finishedHashes, intervals, words]);

  const familyList = useMemo(
    () => (companion?.state ? listFamilyProgress(companion.state) : []),
    [companion],
  );
  const companionLevel = companion?.state
    ? levelProgress(companion.state.xp)
    : null;

  // Buzón del Gato vivo con hechos reales
  const catName = companion?.name || "Michi";
  const letters = useMemo<CompanionLetter[]>(() => {
    const finishedBookFacts = finishedHashes.map((hash) => {
      const book = booksByHash.get(hash);
      const label = bookLabel(book);
      const pos = positionsByHash.get(hash);
      return {
        hash,
        title: bookDisplayName({ name: book?.name, title: label.title }),
        finishedAt: pos?.updatedAt ?? welcomeDate,
      };
    });
    const masteredWordFacts = flowingWords.map((item) => ({
      key: item.key,
      word: item.word,
      bookTitle: item.bookTitle,
      masteredAt: item.consolidatedAt,
    }));
    return buildRealCompanionLetters({
      catName,
      storedLetters,
      finishedBooks: finishedBookFacts,
      masteredWords: masteredWordFacts,
      chapterFollows,
      fallbackDate: welcomeDate,
    });
  }, [
    catName,
    storedLetters,
    finishedHashes,
    booksByHash,
    positionsByHash,
    flowingWords,
    chapterFollows,
    welcomeDate,
  ]);

  const unreadLettersCount = useMemo(
    () => letters.filter((l) => !l.read).length,
    [letters],
  );

  const sealsByCategory = useMemo(() => {
    const map: Record<SealCategory, typeof familyList> = {
      strategies: [],
      words: [],
      companion: [],
    };
    for (const fam of familyList) {
      const cat = FAMILY_TO_SEAL_CATEGORY[fam.family] || "strategies";
      map[cat].push(fam);
    }
    return map;
  }, [familyList]);

  const sanctuaryGreeting = useMemo(() => {
    if (flowingWords.length > 0) {
      return `«${flowingWords[0].word}» ya forma parte de tu lectura.`;
    }
    if (finishedHashes.length > 0) {
      return finishedHashes.length === 1
        ? "Ya cerraste tu primer libro en Lecta."
        : `Ya cerraste ${finishedHashes.length} libros en tu estantería.`;
    }
    if (weeklyProgress.readDays > 0) {
      return weeklyProgress.readDays === 1
        ? "Esta semana ya abriste un libro."
        : `Esta semana ya leíste ${weeklyProgress.readDays} días a tu ritmo.`;
    }
    return "Aquí guardamos tu paso por cada libro, sin prisa.";
  }, [flowingWords, finishedHashes.length, weeklyProgress.readDays]);

  const persistLetters = (updated: CompanionLetter[]) => {
    setStoredLetters(updated);
    try {
      const scope = captureDbScope();
      if (typeof saveSessionValue === "function") {
        void saveSessionValue(COMPANION_LETTERS_KEY, JSON.stringify(updated), scope);
      }
    } catch {
      // Ignorar errores de guardado en test
    }
  };

  const handleMarkAllLettersRead = () => {
    persistLetters(letters.map((l) => ({ ...l, read: true })));
  };

  const handleMarkSingleLetterRead = (id: string) => {
    persistLetters(letters.map((l) => (l.id === id ? { ...l, read: true } : l)));
  };

  const handleSaveGoal = async (minutes: number) => {
    setSelectedGoalMinutes(minutes);
    setIsGoalModalOpen(false);
    try {
      const scope = captureDbScope();
      const raw =
        typeof loadSessionValue === "function"
          ? await loadSessionValue(READING_GOAL_KEY, scope)
          : null;
      const parsed = parseReadingGoal(raw);
      const base = parsed ?? parseReadingGoal(serializeReadingGoal(DEFAULT_WEEKLY_TARGET))!;
      const nextGoal: ReadingGoal = {
        ...base,
        updatedAt: Date.now(),
        dailyGoalMs: minutes * 60_000,
      };
      setReadingGoal(nextGoal);
      if (typeof saveSessionValue === "function") {
        await saveSessionValue(READING_GOAL_KEY, serializeGoal(nextGoal), scope);
      }
    } catch {
      // Ignorar
    }
  };

  const renderWeeksChart = () => (
    <div
      className="journey-weeks-chart"
      role="region"
      aria-label="Minutos leídos por semana"
    >
      {weeks.map((item) => {
        const percent = Math.round((item.minutes / maxWeekMinutes) * 100);
        return (
          <div
            key={item.weekIndex}
            className="journey-week-col"
            title={`${item.label}: ${formatMinutes(item.minutes)}`}
          >
            <span className="journey-week-time">
              {item.minutes > 0 ? `${item.minutes}m` : ""}
            </span>
            <div className="journey-week-bar-wrap">
              <div
                className="journey-week-bar"
                style={{
                  height: `${percent}%`,
                  minHeight: item.minutes > 0 ? "4px" : "1px",
                }}
              />
            </div>
            <span className="journey-week-label">{item.label}</span>
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      ref={ref}
      className={isPage ? "journey-page" : "journey-sheet"}
      role={isPage ? undefined : "dialog"}
      aria-modal={isPage || covered ? undefined : "true"}
      aria-hidden={covered ? true : undefined}
      style={covered ? { visibility: "hidden" } : undefined}
      aria-label={isPage ? undefined : "Camino"}
    >
      <header className="journey-head">
        {activeTab !== "today" ? (
          <button
            ref={backRef}
            type="button"
            className="btn--quiet journey-back"
            onClick={backToHome}
            aria-label="Volver a Camino"
          >
            <Icon name="back" size={18} /> Camino
          </button>
        ) : !isPage ? (
          <button
            type="button"
            className="btn--quiet journey-back"
            onClick={onClose}
            aria-label="Cerrar camino"
            data-autofocus
          >
            Cerrar
          </button>
        ) : null}
        <div className="journey-head-row">
          <h1 className="journey-title">
            {activeTab === "today" ? "Camino" : DETAIL_TITLES[activeTab]}
          </h1>
          {activeTab === "today" && !isNewReader && companionEnabled && companion && companionLevel ? (
            <button
              type="button"
              className="journey-cat"
              onClick={() => openDetail("companion")}
              aria-label={`${companion.name}, nivel ${companionLevel.level + 1}. Ver tu gato`}
            >
              <Companion
                stage={companion.stage}
                mood={companion.mood}
                accessories={companion.accessories ?? []}
                name={companion.name}
                pose="idle"
              />
              <span className="meta">Nivel {companionLevel.level + 1}</span>
            </button>
          ) : null}
        </div>
      </header>

      <div className="journey-content">
        {loading ? (
          <p className="meta" role="status">
            Cargando tu camino…
          </p>
        ) : (
          <>
            {loadIssue ? (
              <p className="meta" role="status">
                No pudimos leer todo lo guardado en este dispositivo.{" "}
                <button type="button" className="btn--quiet" onClick={retryLoad}>
                  Reintentar
                </button>
              </p>
            ) : null}

            {/* ======================================================== */}
            {/* PORTADA                                                  */}
            {/* ======================================================== */}
            {activeTab === "today" && isNewReader ? (
              <div className="journey-empty">
                {companionEnabled && companion ? (
                  <button
                    type="button"
                    className="journey-cat journey-empty-cat"
                    onClick={() => openDetail("companion")}
                    aria-label={`${companion.name}. Ver tu gato`}
                  >
                    <Companion
                      stage={companion.stage}
                      mood={companion.mood}
                      accessories={companion.accessories ?? []}
                      name={companion.name}
                      pose="idle"
                    />
                  </button>
                ) : null}
                <p className="journey-empty-text">Lee unos minutos y aquí verás tu camino.</p>
                <button type="button" className="btn btn--primary" onClick={onClose}>
                  {isPage ? "Elegir un libro" : "Seguir leyendo"}
                </button>
              </div>
            ) : null}
            {activeTab === "today" && !isNewReader ? (
              <div data-pane="today">
                <section className="journey-block" aria-label="Hoy">
                  <div className="journey-block-head">
                    <h2 className="journey-block-title">Hoy</h2>
                    <button
                      type="button"
                      className="journey-link-btn"
                      onClick={() => setIsGoalModalOpen(true)}
                      aria-label="Ajustar meta de lectura diaria"
                    >
                      Cambiar meta
                    </button>
                  </div>
                  <p className="journey-figure">
                    {todayMinutes} de {dailyGoalMinutes} min
                  </p>
                  <div
                    className="journey-goal-track"
                    role="progressbar"
                    aria-label="Lectura de hoy"
                    aria-valuenow={Math.round(todayReadPct * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <span style={{ inlineSize: `${todayReadPct * 100}%` }} />
                  </div>
                </section>

                <section className="journey-block" aria-label="Esta semana">
                  <div className="journey-block-head">
                    <h2 className="journey-block-title">Esta semana</h2>
                    <span className="meta">
                      {weeklyProgress.readDays > weeklyProgress.target
                        ? `${weeklyProgress.readDays} días`
                        : `${weeklyProgress.readDays} de ${weeklyProgress.target} días`}
                    </span>
                  </div>
                  <ul className="journey-days" aria-label="Días de esta semana">
                    {weekDaysDetail.map((d) => (
                      <li
                        key={d.dayKey}
                        className="journey-day"
                        data-state={d.read ? "goal" : d.ms > 0 ? "some" : undefined}
                        aria-current={d.isToday ? "date" : undefined}
                      >
                        <span aria-hidden="true">{d.label}</span>
                        <span className="visually-hidden">
                          {d.name}: {d.isFuture ? "por venir" : `${d.minutes} min`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="journey-block journey-stats" aria-label="En total">
                  <p>
                    <strong className="journey-figure">{words.length}</strong>
                    <span className="meta">
                      {words.length === 1 ? "palabra guardada" : "palabras guardadas"}
                    </span>
                  </p>
                  <p>
                    <strong className="journey-figure">{finishedHashes.length}</strong>
                    <span className="meta">
                      {finishedHashes.length === 1 ? "libro terminado" : "libros terminados"}
                    </span>
                  </p>
                </section>

                <section className="journey-block" aria-label="Tu semana">
                  <h2 className="journey-block-title">Tu semana</h2>
                  <p className="journey-week-text">{weekSummary}</p>
                  {streakDays > 1 || hasPurrShield ? (
                    <p className="meta journey-week-streak">
                      {[
                        streakDays > 1 ? `Racha de ${streakDays} días` : "",
                        hasPurrShield ? "Escudo de Ronroneo" : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : null}
                </section>

                <nav className="journey-rows" aria-label="Más de Camino">
                  {(Object.keys(DETAIL_TITLES) as JourneyDetail[])
                    .filter((view) => view !== "companion" || companionEnabled)
                    .map((view) => (
                      <button
                        key={view}
                        id={`journey-row-${view}`}
                        type="button"
                        className="journey-row"
                        onClick={() => openDetail(view)}
                      >
                        {DETAIL_TITLES[view]}
                        {view === "companion" && unreadLettersCount > 0 ? (
                          <span className="meta journey-row-note">
                            {unreadLettersCount === 1
                              ? "1 carta nueva"
                              : `${unreadLettersCount} cartas nuevas`}
                          </span>
                        ) : null}
                        <Icon name="chevron-right" size={18} />
                      </button>
                    ))}
                </nav>
              </div>
            ) : null}

            {/* ======================================================== */}
            {/* DETALLE — RITMO DEL MES                                   */}
            {/* ======================================================== */}
            {activeTab === "month" ? (
              <div className="journey-pane" data-pane="month">
                <section
                  className="journey-card journey-activity-wrap"
                  aria-label="Actividad de lectura"
                >
                  <ReadingActivity books={books} words={words} />
                </section>

                <JourneyInsights
                  embedded
                  intervals={intervals}
                  positions={positions}
                  reviews={reviews}
                  words={words}
                  books={books}
                  weeksChart={renderWeeksChart()}
                />

                <section
                  className="journey-card"
                  aria-label="Récords personales"
                >
                  <h2 className="journey-section-title">Récords personales</h2>
                  <div className="journey-records-card">
                    <div className="journey-record-item">
                      <span className="journey-record-title">Día más lector</span>
                      <span className="journey-record-value">
                        {records.bestReadingDay
                          ? formatMinutes(records.bestReadingDay.minutes)
                          : "—"}
                      </span>
                      {records.bestReadingDay ? (
                        <span className="journey-record-sub meta">
                          {formatDate(records.bestReadingDay.dayKey)}
                        </span>
                      ) : null}
                    </div>

                    <div className="journey-record-item">
                      <span className="journey-record-title">Sesión más larga</span>
                      <span className="journey-record-value">
                        {records.longestSessionMinutes > 0
                          ? formatMinutes(records.longestSessionMinutes)
                          : "—"}
                      </span>
                      <span className="journey-record-sub meta">Lectura continua</span>
                    </div>

                    <div className="journey-record-item">
                      <span className="journey-record-title">Día con más palabras</span>
                      <span className="journey-record-value">
                        {records.bestWordsDay
                          ? `${records.bestWordsDay.count} ${records.bestWordsDay.count === 1 ? "palabra" : "palabras"}`
                          : "—"}
                      </span>
                      {records.bestWordsDay ? (
                        <span className="journey-record-sub meta">
                          {formatDate(records.bestWordsDay.dayKey)}
                        </span>
                      ) : null}
                    </div>

                    <div className="journey-record-item">
                      <span className="journey-record-title">Día con más repasos</span>
                      <span className="journey-record-value">
                        {records.bestReviewsDay
                          ? `${records.bestReviewsDay.count} ${records.bestReviewsDay.count === 1 ? "repaso" : "repasos"}`
                          : "—"}
                      </span>
                      {records.bestReviewsDay ? (
                        <span className="journey-record-sub meta">
                          {formatDate(records.bestReviewsDay.dayKey)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </section>

                {isFreePlan ? (
                  <section
                    className="journey-coach journey-plus-note"
                    aria-label="Lecta+ en tu recorrido"
                    data-testid="journey-plus-note"
                  >
                    <h2 className="journey-insight-title">
                      Coach, plan de estudio y predicción
                    </h2>
                    <PlanNote
                      feature="coach"
                      title="Hazlo con Lecta+"
                      detail="Una nota semanal, qué repasar cada día y cuándo llegarías a entender casi todo un libro, según tu ritmo real."
                    />
                  </section>
                ) : (
                  <Suspense fallback={null}>
                    <CoachCard />
                    <StudyPlanCard books={books} />
                  </Suspense>
                )}
              </div>
            ) : null}

            {/* ======================================================== */}
            {/* DETALLE — VOCABULARIO                                    */}
            {/* ======================================================== */}
            {activeTab === "vocab" ? (
              <div className="journey-pane" data-pane="vocab">
                {/* Acceso directo a Herbario */}
                <section
                  className="journey-card journey-vocab-cta-card"
                  aria-label="Herbario"
                >
                  <div>
                    <p className="eyebrow journey-card-eyebrow">Herbario</p>
                    <p className="journey-vocab-cta-title">
                      {doseToday > 0
                        ? `${doseToday} ${doseToday === 1 ? "palabra lista" : "palabras listas"} para repasar (~2 min)`
                        : "Tu Herbario está al día"}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="journey-btn-sage"
                    onClick={() => onOpenVocab?.()}
                  >
                    Abrir Herbario
                  </button>
                </section>

                {/* Vocabulario por etapas */}
                <section
                  className="journey-card journey-section"
                  aria-label="Vocabulario por etapas"
                >
                  <div className="journey-section-head">
                    <h2 className="journey-section-title">Vocabulario por etapas</h2>
                    <span className="meta">
                      {stages.total} {stages.total === 1 ? "palabra" : "palabras"}
                    </span>
                  </div>

                  <div className="vocab-progress-card">
                    {stages.total > 0 ? (
                      <>
                        <div
                          className="vocab-progress-track"
                          role="progressbar"
                          aria-valuenow={settledTotal}
                          aria-valuemax={stages.total}
                          aria-label="Progreso de vocabulario"
                        >
                          {settledPct > 0 ? (
                            <div
                              className="vocab-progress-seg vocab-progress-seg--settled"
                              style={{ inlineSize: `${settledPct}%` }}
                              title={`Asentada: ${settledTotal}`}
                            />
                          ) : null}
                          {learningPct > 0 ? (
                            <div
                              className="vocab-progress-seg vocab-progress-seg--learning"
                              style={{ inlineSize: `${learningPct}%` }}
                              title={`Aprendiendo: ${stages.learningCount}`}
                            />
                          ) : null}
                          {newPct > 0 ? (
                            <div
                              className="vocab-progress-seg vocab-progress-seg--new"
                              style={{ inlineSize: `${newPct}%` }}
                              title={`Nueva: ${stages.newCount}`}
                            />
                          ) : null}
                        </div>

                        <div className="vocab-progress-legend">
                          <span className="vocab-progress-item vocab-progress-item--settled">
                            <span className="vocab-progress-dot" aria-hidden="true" />
                            <span className="vocab-progress-name">Asentada</span>
                            <strong className="vocab-progress-count">{settledTotal}</strong>
                          </span>
                          <span className="vocab-progress-item vocab-progress-item--learning">
                            <span className="vocab-progress-dot" aria-hidden="true" />
                            <span className="vocab-progress-name">Aprendiendo</span>
                            <strong className="vocab-progress-count">
                              {stages.learningCount}
                            </strong>
                          </span>
                          <span className="vocab-progress-item vocab-progress-item--new">
                            <span className="vocab-progress-dot" aria-hidden="true" />
                            <span className="vocab-progress-name">Nueva</span>
                            <strong className="vocab-progress-count">
                              {stages.newCount}
                            </strong>
                          </span>
                        </div>
                      </>
                    ) : (
                      <p className="meta">
                        Aún no has guardado palabras en tu Herbario. Toca cualquier
                        palabra mientras lees.
                      </p>
                    )}

                    <p className="meta journey-follow-summary">
                      {chapterFollows.answered > 0
                        ? `Seguiste el hilo en ${chapterFollows.atEase} de ${chapterFollows.answered} capítulos${realTrend.chaptersFollowedPct !== null ? ` (${realTrend.chaptersFollowedPct}%)` : ""} · tu propia valoración`
                        : "Al cerrar un capítulo puedes marcar si seguiste el hilo; tu valoración aparecerá aquí."}
                    </p>
                    <p
                      className="meta journey-trend-summary"
                      data-testid="real-lookup-trend"
                    >
                      {realTrend.lookupTrend.summary}
                    </p>
                  </div>
                </section>

                {/* Antes te detuvo, hoy fluye */}
                <section
                  className="journey-card journey-section journey-flowing-section"
                  aria-label="Antes te detuvo, hoy fluye"
                  data-testid="flowing-words-evidence"
                >
                  <div className="journey-section-head">
                    <h2 className="journey-section-title">
                      Antes te detuvo, hoy fluye
                    </h2>
                    {flowingWords.length > 0 ? (
                      <span className="meta">
                        {flowingWords.length}{" "}
                        {flowingWords.length === 1 ? "palabra" : "palabras"}
                      </span>
                    ) : null}
                  </div>

                  {flowingWords.length > 0 ? (
                    <ul className="journey-flowing-list">
                      {flowingWords.map((item) => (
                        <li key={item.key} className="journey-flowing-item">
                          <div className="journey-flowing-head">
                            <strong className="journey-flowing-word">
                              {item.word}
                            </strong>
                            <span className="journey-lang-badge">
                              {item.signal === "reencounter"
                                ? item.reencounterCount > 1
                                  ? `Reencontrada sin pausa (×${item.reencounterCount})`
                                  : "Reencontrada sin pausa"
                                : item.signal === "mastered"
                                  ? "Dominada"
                                  : "Asentada"}
                            </span>
                          </div>
                          {item.bookTitle ? (
                            <p className="meta journey-flowing-book">
                              En «{item.bookTitle}»
                            </p>
                          ) : null}
                          {item.context ? (
                            <p className="meta journey-flowing-context">
                              «{item.context}»
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="meta">
                      Conforme asientes palabras de tu Herbario o las vuelvas a leer
                      sin detenerte, aparecerán aquí con su libro.
                    </p>
                  )}
                </section>

                {/* Tu horizonte de palabras */}
                <section
                  className="journey-card journey-section journey-lexical-section"
                  aria-label="Tu horizonte de palabras"
                >
                  <div className="journey-section-head">
                    <h2 className="journey-section-title">
                      Tu horizonte de palabras
                    </h2>
                    <span className="meta">
                      {lexicalGrowths.length === 1
                        ? "1 idioma activo"
                        : `${lexicalGrowths.length} idiomas`}
                    </span>
                  </div>

                  {lexicalGrowths.length > 1 ? (
                    <div
                      className="journey-lang-pills"
                      role="tablist"
                      aria-label="Idiomas de lectura"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selectedLang === "all"}
                        className={`journey-lang-pill ${selectedLang === "all" ? "journey-lang-pill--active" : ""}`}
                        onClick={() => setSelectedLang("all")}
                      >
                        Todos
                      </button>
                      {lexicalGrowths.map((g) => {
                        const isSelected = selectedLang === g.lang;
                        return (
                          <button
                            key={g.lang}
                            type="button"
                            role="tab"
                            aria-selected={isSelected}
                            className={`journey-lang-pill ${isSelected ? "journey-lang-pill--active" : ""}`}
                            onClick={() =>
                              setSelectedLang(selectedLang === g.lang ? "all" : g.lang)
                            }
                          >
                            {g.langLabel}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  <div className="journey-lang-grid">
                    {displayedGrowths.map((g) => (
                      <article
                        key={g.lang}
                        className="journey-lang-card"
                        aria-label={`Evolución en ${g.langLabel}`}
                      >
                        <div className="journey-lang-card-header">
                          <div className="journey-lang-card-title-row">
                            <h3 className="journey-lang-stage-title">
                              {g.stageTitle}
                            </h3>
                            <span className="journey-lang-badge">{g.langLabel}</span>
                          </div>
                          <p className="journey-lang-stage-sub meta">
                            {g.stageSubtitle}
                          </p>
                        </div>

                        {g.hasRealHistory ? (
                          <>
                            <ul className="journey-evidence-list">
                              <li>
                                <strong>{g.settledWordsCount}</strong>{" "}
                                {g.settledWordsCount === 1
                                  ? "palabra asentada o dominada"
                                  : "palabras asentadas o dominadas"}
                              </li>
                              {g.reencounteredWordsCount > 0 ? (
                                <li>
                                  <strong>{g.reencounteredWordsCount}</strong>{" "}
                                  {g.reencounteredWordsCount === 1
                                    ? "palabra reencontrada sin detenerte"
                                    : "palabras reencontradas sin detenerte"}
                                </li>
                              ) : null}
                            </ul>

                            <div
                              className="journey-mastery-split-bar"
                              role="progressbar"
                              aria-valuenow={g.passiveRatioPercent}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label={`Proporción de dominio en ${g.langLabel}: ${g.passiveRatioPercent}% de corrido`}
                            >
                              <div
                                className="journey-mastery-passive-fill"
                                style={{
                                  width: `${g.totalMasteredCount > 0 ? g.passiveRatioPercent : 0}%`,
                                }}
                                title={`Leídas de corrido: ${g.passiveMasteredCount}`}
                              />
                              <div
                                className="journey-mastery-active-fill"
                                style={{
                                  width: `${g.totalMasteredCount > 0 ? 100 - g.passiveRatioPercent : 0}%`,
                                }}
                                title={`Exploradas al tocar: ${g.activeQueriedCount}`}
                              />
                            </div>

                            <div className="journey-mastery-legend">
                              <div className="journey-mastery-card journey-mastery-card--passive">
                                <div className="journey-mastery-card-head">
                                  <Icon name="wave" size={16} />
                                  <strong>
                                    Absorbidas de corrido ({g.passiveMasteredCount})
                                  </strong>
                                </div>
                                <p className="journey-mastery-card-desc meta">
                                  Palabras reconocidas sin detener tu lectura.
                                </p>
                              </div>

                              <div className="journey-mastery-card journey-mastery-card--active">
                                <div className="journey-mastery-card-head">
                                  <Icon name="search" size={16} />
                                  <strong>
                                    Exploradas al tocar ({g.activeQueriedCount})
                                  </strong>
                                </div>
                                <p className="journey-mastery-card-desc meta">
                                  Palabras consultadas y guardadas mientras leías.
                                </p>
                              </div>
                            </div>
                          </>
                        ) : (
                          <p className="meta">
                            Aún no hay historial suficiente en{" "}
                            {g.langLabel.toLowerCase()}. Conforme leas y guardes
                            palabras, verás aquí tu evidencia real.
                          </p>
                        )}

                        {isFreePlan ? null : (
                          <Suspense fallback={null}>
                            <FluencyForecastCard lang={g.lang} />
                          </Suspense>
                        )}
                      </article>
                    ))}
                  </div>
                </section>
              </div>
            ) : null}

            {/* ======================================================== */}
            {/* DETALLE — LIBROS                                         */}
            {/* ======================================================== */}
            {activeTab === "books" ? (
              <div className="journey-pane" data-pane="books">
                <section
                  className="journey-hero-card"
                  aria-label="Resumen de lectura"
                >
                  <div className="journey-hero-stat">
                    <span className="journey-hero-value">
                      {formatMinutes(totalMinutes)}
                    </span>
                    <span className="journey-hero-label">Tiempo leído</span>
                  </div>
                  <div className="journey-hero-stat">
                    <span className="journey-hero-value">
                      {inProgressBooks.length}
                    </span>
                    <span className="journey-hero-label">En curso</span>
                  </div>
                  <div className="journey-hero-stat">
                    <span className="journey-hero-value">
                      {finishedHashes.length}
                    </span>
                    <span className="journey-hero-label">
                      {finishedHashes.length === 1
                        ? "Libro terminado"
                        : "Libros terminados"}
                    </span>
                  </div>
                </section>

                {/* Libros concluidos */}
                <section
                  className="journey-card journey-section"
                  aria-label="Libros concluidos"
                >
                  <div className="journey-section-head">
                    <h2 className="journey-section-title">Libros concluidos</h2>
                    <span className="meta">{finishedHashes.length}</span>
                  </div>
                  {finishedHashes.length === 0 ? (
                    <p className="meta">
                      Aún no has terminado ningún libro. Cada sesión suma a tu
                      recorrido.
                    </p>
                  ) : (
                    <div className="exlibris-grid">
                      {finishedHashes.map((hash) => {
                        const book = booksByHash.get(hash);
                        const label = bookLabel(book);
                        const stats = bookStatsByHash.get(hash);
                        const title = bookDisplayName({
                          name: book?.name,
                          title: label.title,
                        });
                        const summaryParts: string[] = [];
                        if (stats?.minutes) {
                          summaryParts.push(formatMinutes(stats.minutes));
                        }
                        if (stats?.wordCount) {
                          summaryParts.push(
                            `${stats.wordCount} ${stats.wordCount === 1 ? "palabra" : "palabras"}`,
                          );
                        }
                        return (
                          <article key={hash} className="exlibris-card">
                            <div className="exlibris-frame">
                              {book ? (
                                <BookCover book={book} />
                              ) : (
                                <div
                                  className="exlibris-seal-icon"
                                  role="img"
                                  aria-label="Sello de libro concluido"
                                >
                                  <Seal
                                    family="libros"
                                    rank={1}
                                    maxRank={3}
                                    size={44}
                                  />
                                </div>
                              )}
                            </div>
                            <div className="exlibris-meta">
                              <h3 className="exlibris-title" title={title}>
                                {title}
                              </h3>
                              {label.author ? (
                                <p className="exlibris-author">{label.author}</p>
                              ) : null}
                              {summaryParts.length > 0 ? (
                                <p className="exlibris-author">
                                  {summaryParts.join(" · ")}
                                </p>
                              ) : null}
                            </div>
                            <div className="exlibris-actions">
                              <button
                                type="button"
                                className="exlibris-action-btn"
                                onClick={() => setColophonBookHash(hash)}
                              >
                                Ver colofón
                              </button>
                              <button
                                type="button"
                                className="exlibris-action-btn"
                                onClick={() => setExlibrisBookHash(hash)}
                              >
                                Guardar Exlibris
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Libros en curso */}
                <section
                  className="journey-card journey-section"
                  aria-label="Libros en curso"
                >
                  <div className="journey-section-head">
                    <h2 className="journey-section-title">En curso</h2>
                    <span className="meta">{inProgressBooks.length}</span>
                  </div>
                  {inProgressBooks.length === 0 ? (
                    <p className="meta">
                      No tienes libros a medias ahora mismo.
                    </p>
                  ) : (
                    <div className="journey-books-list">
                      {inProgressBooks.map((item) => {
                        const stored = booksByHash.get(item.bookHash);
                        const pct = Math.round(item.progress * 100);
                        const title = bookDisplayName(
                          stored ?? { name: item.title, title: item.title },
                        );
                        return (
                          <article
                            key={item.bookHash}
                            className="journey-book-row journey-book-row--compact"
                          >
                            <div className="journey-book-cover journey-book-cover--sm">
                              {stored ? (
                                <BookCover book={stored} />
                              ) : (
                                <div
                                  className="journey-book-cover-fallback"
                                  aria-hidden="true"
                                >
                                  <Icon name="book" size={20} />
                                </div>
                              )}
                            </div>
                            <div className="journey-book-meta">
                              <h3 className="journey-book-title" title={title}>
                                {title}
                              </h3>
                              {item.author ? (
                                <p className="journey-book-author">
                                  {item.author}
                                </p>
                              ) : null}
                              <div className="journey-progress-bar">
                                <div
                                  className="journey-progress-fill"
                                  style={{ inlineSize: `${pct}%` }}
                                />
                              </div>
                              <div className="journey-book-stats">
                                <span>
                                  <strong>{pct}%</strong>
                                </span>
                                {item.minutes > 0 ? (
                                  <span>{formatMinutes(item.minutes)}</span>
                                ) : null}
                                {item.remainingMin != null ? (
                                  <span>
                                    Quedan ~{formatMinutes(item.remainingMin)}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="btn journey-btn-sm"
                              onClick={() => onOpenBook?.(item.bookHash)}
                            >
                              Continuar
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            ) : null}

            {/* ======================================================== */}
            {/* DETALLE — TU GATO                                        */}
            {/* ======================================================== */}
            {activeTab === "companion" ? (
              <div className="journey-pane" data-pane="companion">
                {companionEnabled && companion?.state && companionLevel ? (
                  <>
                    <section
                      className="journey-sanctuary"
                      aria-label="Santuario del Gato"
                    >
                      <div className="journey-sanctuary-scene">
                        {companion.stage >= 4 ? (
                          <span
                            className="journey-sanctuary-sun"
                            aria-hidden="true"
                          />
                        ) : null}
                        <CompanionStage
                          name={companion.name}
                          stage={companion.stage}
                          mood={companion.mood}
                          accessories={companion.accessories ?? []}
                          activeCare={companion.activeCare ?? null}
                          onCare={(k) => void companion?.care?.(k)}
                          reducedMotion={Boolean(companion.reducedMotion)}
                          streakDays={companion.state.stats.streakDays ?? 0}
                          hasReadToday={
                            Boolean(todayKey) &&
                            companion.state.stats.lastDayKey === todayKey
                          }
                          weeklyReadDays={weeklyProgress.readDays}
                          weeklyTarget={weeklyProgress.target}
                          greetingText={sanctuaryGreeting}
                          careStatusText={null}
                          tryOnArticle={null}
                          tryOnLevel={null}
                          onClearTryOn={() => {}}
                        />
                      </div>

                      <div
                        className="journey-sanctuary-actions"
                        role="toolbar"
                        aria-label="Acciones del santuario"
                      >
                        <button
                          type="button"
                          className="btn journey-action-btn"
                          onClick={() => {
                            if (companion?.openPanel) {
                              companion.openPanel("closet");
                            }
                          }}
                          aria-label="Abrir vestidor del gato"
                        >
                          <Icon name="shirt" size={15} /> Vestidor del Gato
                        </button>
                        <button
                          type="button"
                          className="btn journey-action-btn"
                          onClick={() => setIsInboxOpen(true)}
                          aria-label={`Buzón del Gato${unreadLettersCount > 0 ? ` (${unreadLettersCount} sin leer)` : ""}`}
                        >
                          <Icon name="mail" size={15} /> Buzón del Gato
                          {unreadLettersCount > 0 ? (
                            <span className="journey-badge-count">
                              {unreadLettersCount}
                            </span>
                          ) : null}
                        </button>
                        <button
                          type="button"
                          className="btn journey-action-btn"
                          onClick={() => setIsGoalModalOpen(true)}
                          aria-label="Ajustar meta de lectura diaria"
                        >
                          <Icon name="target" size={15} /> Ajustar Meta Diaria
                        </button>
                      </div>
                    </section>

                    <section
                      className="journey-card journey-section journey-companion-section"
                      aria-label="Progreso del compañero"
                    >
                      <div className="journey-section-head">
                        <h2 className="journey-section-title">
                          Compañero · {companion.name}
                        </h2>
                        <span className="meta">
                          Nivel del compañero {companionLevel.level + 1} ·{" "}
                          {companionLevel.name}
                        </span>
                      </div>

                      <div className="journey-companion-stats">
                        <p className="meta">
                          {companion.state.stats.streakDays > 0
                            ? `${companion.state.stats.streakDays} ${companion.state.stats.streakDays === 1 ? "día seguido" : "días seguidos"} de lectura`
                            : "Sin prisa: cada lectura cuenta"}
                        </p>
                        <ProgressInk
                          value={companion.state.xp}
                          max={companionLevel.ceil ?? companionLevel.floor}
                          floor={companionLevel.floor}
                          level={companionLevel.level}
                          label="Puntos para el siguiente nivel"
                        />
                      </div>

                      <h3 className="eyebrow" style={{ marginTop: "var(--s-4)" }}>
                        Pasaporte de Sellos
                      </h3>

                      <div
                        className="journey-seals-categories"
                        role="list"
                        aria-label="Sellos de familias"
                      >
                        {(["strategies", "words", "companion"] as SealCategory[]).map(
                          (cat) => {
                            const fams = sealsByCategory[cat];
                            if (!fams || fams.length === 0) return null;
                            return (
                              <div
                                key={cat}
                                className="journey-seals-category-block"
                              >
                                <h4 className="journey-category-title">
                                  {SEAL_CATEGORY_LABELS[cat]}
                                </h4>
                                <div
                                  className="journey-seals-row"
                                  role="group"
                                  aria-label={`Categoría: ${SEAL_CATEGORY_LABELS[cat]}`}
                                >
                                  {fams.map((fam) => {
                                    const progress =
                                      fam.nextAchievement !== null
                                        ? `${Math.floor(fam.current)} / ${fam.goal}`
                                        : null;
                                    return (
                                      <button
                                        type="button"
                                        key={fam.family}
                                        className="journey-seal-item journey-seal-btn"
                                        title={`${fam.info.name}: rango ${fam.ranksEarned} de ${fam.ranksTotal}`}
                                        aria-haspopup="dialog"
                                        aria-label={`${fam.info.name}: ver detalle del sello`}
                                        onClick={() =>
                                          setActiveSealFamily(fam.family)
                                        }
                                      >
                                        <span aria-hidden="true" inert>
                                          <Seal
                                            family={fam.family}
                                            rank={fam.ranksEarned}
                                            maxRank={fam.ranksTotal}
                                            size={48}
                                            category={cat}
                                            label={
                                              fam.ranksEarned > 0
                                                ? `Sello ${fam.info.name}: rango ${toRoman(fam.ranksEarned)} de ${toRoman(fam.ranksTotal)}`
                                                : `Sello ${fam.info.name}: bloqueado${progress ? `, progreso ${progress}` : ""}`
                                            }
                                            rewardIcon={
                                              fam.ranksEarned > 0 ? (
                                                <Icon name="sparkles" size={12} />
                                              ) : undefined
                                            }
                                          />
                                        </span>
                                        <span className="journey-seal-label">
                                          {fam.info.name}
                                        </span>
                                        {fam.ranksEarned === 0 && progress ? (
                                          <span className="journey-seal-progress">
                                            {progress}
                                          </span>
                                        ) : null}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          },
                        )}
                      </div>
                    </section>
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* ======================================================== */}
      {/* MODALES                                                  */}
      {/* ======================================================== */}
      {activeSealFamily
        ? (() => {
            const fam = familyList.find((f) => f.family === activeSealFamily);
            if (!fam) return null;
            const unit = fam.info.unit;
            const have = Math.floor(fam.current);
            const next = fam.nextAchievement;
            const missing = next ? Math.max(0, next.goal - have) : 0;
            return (
              <Dialog
                label={`Sello ${fam.info.name}`}
                className="journey-goal-card journey-seal-detail"
                onClose={() => setActiveSealFamily(null)}
              >
                <div className="journey-goal-head">
                  <div>
                    <p className="eyebrow" style={{ margin: 0 }}>Sello</p>
                    <h3 className="journey-goal-title">{fam.info.name}</h3>
                  </div>
                  <button
                    type="button"
                    className="btn--quiet"
                    data-dialog-close
                    aria-label="Cerrar detalle del sello"
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
                <p className="meta" style={{ margin: "var(--s-2) 0" }}>
                  Rango {fam.ranksEarned} de {fam.ranksTotal}. Llevas {have}{" "}
                  {have === 1 ? unit.singular : unit.plural}.
                </p>
                {next ? (
                  <p style={{ margin: 0 }}>
                    Siguiente: <strong>{next.title}</strong> — {next.desc} Te{" "}
                    {missing === 1 ? "falta" : "faltan"} {missing}{" "}
                    {missing === 1 ? unit.singular : unit.plural} (meta {next.goal}).
                  </p>
                ) : (
                  <p style={{ margin: 0 }}>
                    Completaste todos los rangos de este sello.
                  </p>
                )}
              </Dialog>
            );
          })()
        : null}

      {isInboxOpen ? (
        <Dialog
          label="Buzón del Gato"
          className="journey-inbox-card"
          onClose={() => setIsInboxOpen(false)}
        >
          <div className="journey-inbox-head">
            <div>
              <p className="eyebrow" style={{ margin: 0 }}>Correspondencia</p>
              <h3 className="journey-inbox-title">
                Buzón del Gato <Icon name="mail" size={16} />
              </h3>
            </div>
            <button
              type="button"
              className="btn--quiet"
              data-dialog-close
              aria-label="Cerrar buzón"
            >
              <Icon name="close" size={16} />
            </button>
          </div>

          <div className="journey-inbox-list">
            {letters.map((letter) => (
              <article
                key={letter.id}
                className={`journey-letter-card ${letter.read ? "" : "journey-letter-card--unread"}`}
              >
                <div className="journey-letter-head">
                  <span className="journey-letter-title">{letter.title}</span>
                  <span className="meta">
                    {new Date(letter.date).toLocaleDateString("es-MX", {
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                </div>
                <p className="journey-letter-body">{letter.note}</p>
                <div className="journey-letter-footer">
                  <span className="journey-letter-sign">{letter.signOff}</span>
                  {!letter.read ? (
                    <button
                      type="button"
                      className="btn--quiet journey-letter-read-btn"
                      onClick={() => handleMarkSingleLetterRead(letter.id)}
                    >
                      Marcar leída
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>

          <div className="journey-inbox-actions">
            {unreadLettersCount > 0 ? (
              <button
                type="button"
                className="btn--quiet"
                onClick={handleMarkAllLettersRead}
              >
                Marcar todas como leídas
              </button>
            ) : null}
            <button type="button" className="btn" data-dialog-close>
              Cerrar buzón
            </button>
          </div>
        </Dialog>
      ) : null}

      {isGoalModalOpen ? (
        <Dialog
          label="Ajustar Meta Diaria"
          className="journey-goal-card"
          onClose={() => setIsGoalModalOpen(false)}
        >
          <div className="journey-goal-head">
            <div>
              <p className="eyebrow" style={{ margin: 0 }}>Hábito Sostenible</p>
              <h3 className="journey-goal-title">
                Meta de Lectura Diaria <Icon name="target" size={16} />
              </h3>
            </div>
            <button
              type="button"
              className="btn--quiet"
              data-dialog-close
              aria-label="Cerrar selector de meta"
            >
              <Icon name="close" size={16} />
            </button>
          </div>

          <p className="meta" style={{ margin: "var(--s-2) 0 var(--s-4)" }}>
            ¿Cuántos minutos al día te sientan bien? Una meta breve y amable
            sostiene el hábito sin presiones.
          </p>

          <div
            className="journey-goal-options"
            role="radiogroup"
            aria-label="Minutos diarios"
          >
            {[3, 5, 10, 15, 20, 30].map((mins) => {
              const isSelected = selectedGoalMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`journey-goal-pill ${isSelected ? "journey-goal-pill--active" : ""}`}
                  onClick={() => setSelectedGoalMinutes(mins)}
                >
                  <span className="goal-pill-mins">{mins}</span>
                  <span className="goal-pill-unit">min / día</span>
                </button>
              );
            })}
          </div>

          <div className="journey-goal-quote">
            <Icon name="paw" size={16} />
            <em>
              «Incluso 5 minutos al día bastan para no perder el hilo de una
              historia.»
            </em>
          </div>

          <div className="journey-goal-actions">
            <button type="button" className="btn--quiet" data-dialog-close>
              Cancelar
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => handleSaveGoal(selectedGoalMinutes)}
            >
              Guardar meta
            </button>
          </div>
        </Dialog>
      ) : null}

      {colophonBookHash ? (
        <Suspense fallback={null}>
          <BookColophonSheet
            bookHash={colophonBookHash}
            title={bookDisplayName({
              name: colophonBook?.name,
              title: colophonBookLabel?.title ?? "Libro terminado",
            })}
            author={colophonBookLabel?.author || undefined}
            sectionIndex={colophonSectionIndex}
            onClose={() => setColophonBookHash(null)}
            onOpenExlibris={() => {
              const hash = colophonBookHash;
              setColophonBookHash(null);
              setExlibrisBookHash(hash);
            }}
          />
        </Suspense>
      ) : null}

      {exlibrisBookHash ? (
        <Suspense fallback={null}>
          <ExlibrisModal
            bookTitle={exlibrisBook?.title ?? exlibrisBookLabel?.title}
            bookName={exlibrisBook?.name}
            author={exlibrisBookLabel?.author}
            readingMinutes={exlibrisBookMinutes}
            words={exlibrisBookWords}
            onClose={() => setExlibrisBookHash(null)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
