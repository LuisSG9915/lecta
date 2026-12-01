import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useModalBehavior } from "../lib/modal";
import Dialog from "./Dialog";
import { useCloseOnBack } from "../hooks/useCloseOnBack";
import { defaultLevelTheta, inputsForCoverage, levelThetaOf } from "../lib/coverage";
import { reportClientError } from "../lib/client-errors";
import {
  captureDbScope,
  listAllReviews,
  listIntervals,
  listKnowledge,
  listPositions,
  listSavedWords,
  loadSessionValue,
  saveSessionValue,
  type KnownWord,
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
  calculateInkPoints,
  computeLanguageLexicalGrowth,
  computeRetentionSummary,
  finishedBookHashes,
  inkPathNodes,
  LITERARY_RANKS,
  literaryRankFor,
  readingRecords,
  totalReadingMs,
  weeksHistory,
  wordStages,
  type InkMilestoneNode,
  type LanguageLexicalCurvePoint,
} from "../lib/journey";
import {
  Seal,
  FAMILY_TO_SEAL_CATEGORY,
  SEAL_CATEGORY_LABELS,
  toRoman,
  type SealCategory,
} from "./Seal";
import { ProgressInk } from "./ProgressInk";
import BookCover from "./BookCover";
import { displayTitle } from "../lib/cover";
import { CompanionStage } from "./CompanionStage";
import ReadingActivity from "./ReadingActivity";
import JourneyInsights from "./JourneyInsights";
const StudyPlanCard = lazy(() => import("./StudyPlanCard"));
const FluencyForecastCard = lazy(() => import("./FluencyForecastCard"));
const CoachCard = lazy(() => import("./CoachCard"));
const ExlibrisModal = lazy(() => import("./ExlibrisModal"));
import JourneyFold from "./JourneyFold";
import PlanNote from "./PlanNote";
import { useUserPlan } from "../lib/account-plan";
import { dayKeyOf } from "../lib/reading-activity";
import { summarizeChapterFollows } from "../lib/chapter-follow";
import {
  parseReadingGoal,
  READING_GOAL_KEY,
  serializeGoal,
  serializeReadingGoal,
} from "../lib/reading-goal";
import {
  COMPANION_LETTERS_KEY,
  parseCompanionLetters,
  type CompanionLetter,
} from "../lib/companion-inbox";

export interface JourneyProps {
  onClose: () => void;
  books: Pick<
    StoredBook,
    "hash" | "name" | "title" | "author" | "language" | "cover"
  >[];
}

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

// Coordenadas relativas en porcentaje para los 7 hitos a lo largo del sendero
// Clamped entre 24% y 74% para evitar desbordamientos en pantallas móviles estrechas
const NODE_COORDINATES: { x: number; y: number }[] = [
  { x: 50, y: 8 },
  { x: 74, y: 22 },
  { x: 26, y: 36 },
  { x: 74, y: 50 },
  { x: 26, y: 64 },
  { x: 72, y: 78 },
  { x: 50, y: 92 },
];

function LexicalCurveSparkline({
  points,
  lang,
  label,
}: {
  points: LanguageLexicalCurvePoint[];
  lang: string;
  label: string;
}) {
  const safePoints: LanguageLexicalCurvePoint[] =
    points && points.length >= 2
      ? points
      : points && points.length === 1
        ? [
            { ...points[0], index: 0 },
            { ...points[0], index: 1 },
          ]
        : [
            { index: 0, theta: 0, normalizedScore: 50 },
            { index: 1, theta: 0, normalizedScore: 50 },
          ];

  const paddingX = 14;
  const paddingTop = 10;
  const paddingBottom = 14;
  const plotWidth = 240 - 2 * paddingX;
  const plotHeight = 64 - paddingTop - paddingBottom;

  const coords = safePoints.map((p, i) => {
    const x = Number(
      (paddingX + (i / (safePoints.length - 1)) * plotWidth).toFixed(1),
    );
    const rawScore = p.normalizedScore;
    const scoreVal =
      typeof rawScore === "number" && !Number.isNaN(rawScore) ? rawScore : 50;
    const scoreClamped = Math.max(5, Math.min(100, scoreVal));
    const y = Number(
      (64 - paddingBottom - ((scoreClamped - 5) / 95) * plotHeight).toFixed(1),
    );
    return { x, y };
  });

  const pathD = coords.reduce(
    (acc, pt, idx) => (idx === 0 ? `M ${pt.x} ${pt.y}` : `${acc} L ${pt.x} ${pt.y}`),
    "",
  );
  const areaD = `${pathD} L ${coords[coords.length - 1].x} 64 L ${coords[0].x} 64 Z`;
  const gradientId = `lexical-curve-grad-${lang}`;
  const lastPt = coords[coords.length - 1];

  return (
    <div className="journey-lexical-curve-wrap">
      <svg
        viewBox="0 0 240 64"
        className="journey-lexical-curve"
        role="img"
        aria-label={label}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              stopColor="var(--accent-primary, #a24317)"
              stopOpacity="0.22"
            />
            <stop
              offset="100%"
              stopColor="var(--accent-primary, #a24317)"
              stopOpacity="0.0"
            />
          </linearGradient>
        </defs>
        <path d={areaD} fill={`url(#${gradientId})`} />
        <path
          d={pathD}
          fill="none"
          stroke="var(--accent-primary, #a24317)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx={lastPt.x}
          cy={lastPt.y}
          r="7"
          fill="var(--accent-primary, #a24317)"
          opacity="0.2"
        />
        <circle
          cx={lastPt.x}
          cy={lastPt.y}
          r="4"
          fill="var(--accent-primary, #a24317)"
        />
      </svg>
    </div>
  );
}

// Una lectura de IndexedDB que no se resuelve no puede dejar la vista en
// «Cargando tu recorrido…» para siempre: cada trabajo caduca, el recorrido
// se pinta con lo que haya y se ofrece reintentar. El caso real que lo
// motivó: la base queda encolada detrás de un `deleteDatabase` bloqueado
// por otra pestaña y no hay ningún evento que despierte la promesa.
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

export default function Journey({ onClose, books }: JourneyProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Con el panel del gato (Vestidor) encima, Camino sigue montado pero
  // oculto y sin trampa de foco: al cerrar el panel (botón o «atrás») el
  // lector vuelve a Camino donde estaba, sin apilar dos capas modales.
  const companionPanelOpen = useCompanionSafe()?.open === true;
  useModalBehavior(ref, onClose, { enabled: !companionPanelOpen });
  // Free con plan conocido: una sola nota de Lecta+ agrupa coach, plan y predicción.
  const isFreePlan = useUserPlan()?.plan === "free";

  const [loading, setLoading] = useState(true);
  const [loadIssue, setLoadIssue] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [intervals, setIntervals] = useState<SavedInterval[]>([]);
  const [words, setWords] = useState<SavedWord[]>([]);
  const [knownWords, setKnownWords] = useState<KnownWord[]>([]);
  const [positions, setPositions] = useState<SavedBookPosition[]>([]);
  const [reviews, setReviews] = useState<SavedReview[]>([]);
  const [chapterFollows, setChapterFollows] = useState({ answered: 0, atEase: 0 });

  // Estados interactivos para hitos y modales
  const [activeMilestone, setActiveMilestone] =
    useState<InkMilestoneNode | null>(null);
  const [activeSealFamily, setActiveSealFamily] = useState<string | null>(null);
  const [isInboxOpen, setIsInboxOpen] = useState(false);
  const [isGoalModalOpen, setIsGoalModalOpen] = useState(false);
  const [selectedGoalMinutes, setSelectedGoalMinutes] = useState(15);
  const [selectedLang, setSelectedLang] = useState<string>("all");
  const [exlibrisBookHash, setExlibrisBookHash] = useState<string | null>(null);

  // «Atrás» cierra el detalle del hito (no el Camino entero).
  useCloseOnBack(Boolean(activeMilestone), () => setActiveMilestone(null));

  const companion = useCompanionSafe();
  const companionEnabled = Boolean(companion?.enabled && companion?.state);

  // Reintento manual: vuelve a leer el dispositivo sin cerrar el recorrido.
  const retryLoad = () => {
    setLoadIssue(false);
    setLoading(true);
    setReloadToken((token) => token + 1);
  };

  // Cartas del compañero cargadas desde la sesión. Sin ninguna guardada,
  // el buzón muestra una carta de bienvenida con el rango real (ver
  // `letters` más abajo, cuando ya se conocen los puntos de tinta).
  const [storedLetters, setLetters] = useState<CompanionLetter[]>([]);
  const [welcomeDate] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const scope = captureDbScope();
    Promise.all([
      withDeadline(listIntervals(scope), [] as SavedInterval[]),
      withDeadline(listSavedWords(undefined, scope), [] as SavedWord[]),
      withDeadline(listPositions(scope), [] as SavedBookPosition[]),
      withDeadline(listAllReviews(scope), [] as SavedReview[]),
      withDeadline(listKnowledge(undefined, scope), [] as KnownWord[]),
      withDeadline(Promise.resolve(loadSessionValue(COMPANION_LETTERS_KEY, scope)), null),
      withDeadline(Promise.resolve(loadSessionValue(READING_GOAL_KEY, scope)), null),
    ])
      .then(([ints, wrds, pos, revs, knw, rawLetters, rawGoal]) => {
        if (cancelled) return;
        setIntervals(ints.value);
        setWords(wrds.value.filter((w) => !w.deleted));
        setPositions(pos.value);
        setReviews(revs.value);
        setKnownWords(knw.value || []);
        // Fuera la carta de relleno vieja «¡Nuevo rango: Caminante de
        // Papel!» que quedaba guardada al marcarla leída: el primer rango
        // nunca es nuevo.
        const parsedLetters = parseCompanionLetters(rawLetters.value).filter(
          (l) =>
            !(
              l.rankName === LITERARY_RANKS[0].name &&
              l.title.startsWith("¡Nuevo rango")
            ),
        );
        if (parsedLetters.length > 0) {
          setLetters(parsedLetters);
        }
        const parsedGoal = parseReadingGoal(rawGoal.value);
        if (parsedGoal) {
          const mins = parsedGoal.dailyGoalMs ? Math.round(parsedGoal.dailyGoalMs / 60_000) : 15;
          setSelectedGoalMinutes(mins);
        }
        // Alguna lectura caducó o falló: el recorrido se pinta igual, con un
        // aviso discreto y la opción de reintentar. Se reporta el hecho (sin
        // mensaje libre) para poder diagnosticarlo desde los logs.
        const degraded = [ints, wrds, pos, revs, knw, rawLetters, rawGoal].some(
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
        // Pase lo que pase, el mensaje de carga no se queda para siempre.
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  // Nivel por idioma: el umbral de la evidencia, como Cuenta y Explora. Va
  // aparte del resto de la carga porque consulta el catálogo por lotes.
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

  const totalMs = useMemo(() => totalReadingMs(intervals), [intervals]);
  const totalMinutes = useMemo(
    () => Math.round(totalMs / 60_000),
    [totalMs],
  );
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
  }, []);
  const stages = useMemo(() => wordStages(words), [words]);
  const retention = useMemo(
    () => computeRetentionSummary(words, reviews),
    [words, reviews],
  );
  const settledTotal = stages.settledCount + stages.masteredCount;
  const dueCount = useMemo(
    () => words.filter((w) => isReviewDueWord(w, new Date())).length,
    [words],
  );
  const streakDays = companion?.state?.stats?.streakDays ?? 0;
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
    () => finishedBookHashes(positions),
    [positions],
  );
  const weeks = useMemo(() => weeksHistory(intervals, 8), [intervals]);

  const maxWeekMinutes = useMemo(() => {
    const max = Math.max(...weeks.map((w) => w.minutes), 0);
    return Math.max(max, 30);
  }, [weeks]);

  const booksByHash = useMemo(
    () => new Map(books.map((b) => [b.hash, b])),
    [books],
  );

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

  const familyList = useMemo(
    () => (companion?.state ? listFamilyProgress(companion.state) : []),
    [companion],
  );
  const companionLevel = companion?.state
    ? levelProgress(companion.state.xp)
    : null;

  // Cálculo de puntos de tinta y rango literario. Sin término de
  // estrategias: no hay un registro fiable de cuáles se usaron.
  const inkPoints = useMemo(
    () => calculateInkPoints(totalMinutes, stages.masteredCount),
    [totalMinutes, stages.masteredCount],
  );
  const rankProgress = useMemo(
    () => literaryRankFor(inkPoints),
    [inkPoints],
  );
  const currentRank = rankProgress.currentRank;
  const nextRank = rankProgress.nextRank;
  const inkPath = useMemo(
    () => inkPathNodes(inkPoints),
    [inkPoints],
  );

  // Carta de bienvenida: nombra el rango actual sin anunciarlo como nuevo.
  const catName = companion?.name || "Michi";
  const letters = useMemo<CompanionLetter[]>(
    () =>
      storedLetters.length > 0
        ? storedLetters
        : [
            {
              id: "letter-welcome",
              date: welcomeDate,
              title: "¡Una nota de tu compañero!",
              note: `Hoy caminas el Sendero de tinta como «${currentRank.name}». Cada página leída suma tinta a tu camino.`,
              signOff: `Con cariño, ${catName}`,
              read: false,
              fromCat: true,
              rankName: currentRank.name,
            },
          ],
    [storedLetters, welcomeDate, currentRank.name, catName],
  );
  const unreadLettersCount = useMemo(
    () => letters.filter((l) => !l.read).length,
    [letters],
  );

  const lexicalGrowths = useMemo(
    () =>
      computeLanguageLexicalGrowth({
        knownWords,
        savedWords: words,
        books,
        levelThetaByLang,
      }),
    [knownWords, words, books, levelThetaByLang],
  );

  const displayedGrowths = useMemo(() => {
    if (selectedLang === "all") return lexicalGrowths;
    const filtered = lexicalGrowths.filter((g) => g.lang === selectedLang);
    return filtered.length > 0 ? filtered : lexicalGrowths;
  }, [lexicalGrowths, selectedLang]);

  // Agrupación de sellos en las 3 grandes categorías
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

  // Acciones del buzón de cartas
  const handleMarkAllLettersRead = () => {
    const updated = letters.map((l) => ({ ...l, read: true }));
    setLetters(updated);
    try {
      const scope = captureDbScope();
      if (typeof saveSessionValue === "function") {
        void saveSessionValue(COMPANION_LETTERS_KEY, JSON.stringify(updated), scope);
      }
    } catch {
      // Ignorar errores de guardado en test
    }
  };

  const handleMarkSingleLetterRead = (id: string) => {
    const updated = letters.map((l) =>
      l.id === id ? { ...l, read: true } : l,
    );
    setLetters(updated);
    try {
      const scope = captureDbScope();
      if (typeof saveSessionValue === "function") {
        void saveSessionValue(COMPANION_LETTERS_KEY, JSON.stringify(updated), scope);
      }
    } catch {
      // Ignorar errores de guardado en test
    }
  };

  // Ajuste de meta de lectura diaria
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
      const base = parsed ?? parseReadingGoal(serializeReadingGoal(5))!;
      const serialized = serializeGoal({
        ...base,
        updatedAt: Date.now(),
        dailyGoalMs: minutes * 60_000,
      });
      if (typeof saveSessionValue === "function") {
        await saveSessionValue(READING_GOAL_KEY, serialized, scope);
      }
    } catch {
      // Ignorar
    }
  };

  const [todayKey] = useState(() =>
    dayKeyOf(
      Date.now(),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ),
  );

  return (
    <div
      ref={ref}
      className="journey-sheet"
      role="dialog"
      aria-modal={companionPanelOpen ? undefined : "true"}
      aria-hidden={companionPanelOpen ? true : undefined}
      style={companionPanelOpen ? { visibility: "hidden" } : undefined}
      aria-label="Camino"
    >
      <header className="journey-head">
        <div>
          <p className="eyebrow">Lectura y palabras</p>
          <h1 className="journey-title">Camino</h1>
        </div>
        <button
          type="button"
          className="btn--quiet"
          onClick={onClose}
          aria-label="Cerrar camino"
          data-autofocus
        >
          Cerrar
        </button>
      </header>

      <main className="journey-content">
        {loading ? (
          <p className="meta" role="status">
            Cargando tu camino…
          </p>
        ) : (
          <>
            {loadIssue && (
              <p className="meta" role="status">
                No pudimos leer todo lo guardado en este dispositivo.{" "}
                <button type="button" className="btn--quiet" onClick={retryLoad}>
                  Reintentar
                </button>
              </p>
            )}
            {/* ======================================================== */}
            {/* ACTO 1 — HOY                                             */}
            {/* ======================================================== */}
            <section
              className="journey-act"
              data-act="today"
              aria-labelledby="journey-act-today"
            >
              <header className="journey-act-head">
                <h2 id="journey-act-today" className="journey-act-title">
                  Hoy
                </h2>
              </header>

              {/* Santuario del Gato */}
              {companionEnabled && companion?.state ? (
                <section
                  className="journey-sanctuary"
                  aria-label="Santuario del Gato"
                >
                  <div className="journey-sanctuary-scene">
                    {/* Etapa máxima (bibliotecario, catStageForLevel = 4): sol
                        bermellón detrás del gato, como en el landing. */}
                    {companion.stage >= 4 ? (
                      <span className="journey-sanctuary-sun" aria-hidden="true" />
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
                      greetingText={`¡Bienvenido a tu santuario de lectura, lector!`}
                      careStatusText={null}
                      tryOnArticle={null}
                      tryOnLevel={null}
                      onClearTryOn={() => {}}
                    />
                  </div>

                  <div className="journey-sanctuary-actions" role="toolbar" aria-label="Acciones del santuario">
                    <button
                      type="button"
                      className="btn journey-action-btn"
                      onClick={() => {
                        if (companion?.openPanel) {
                          // Camino queda oculto (no cerrado) mientras el
                          // vestidor está abierto: ver companionPanelOpen.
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
              ) : null}

              {/* Resumen accionable: qué hacer hoy */}
              <section
                className="journey-section journey-today"
                aria-label="Qué hacer hoy"
              >
                <div className="journey-today-grid">
                  <div className="journey-today-item">
                    <span className="journey-today-value">{dueCount}</span>
                    <span className="journey-today-label">
                      {dueCount === 1 ? "repaso vencido" : "repasos vencidos"}
                    </span>
                  </div>
                  <div className="journey-today-item">
                    <span className="journey-today-value">{stages.masteredCount}</span>
                    <span className="journey-today-label">
                      {stages.masteredCount === 1
                        ? "palabra dominada"
                        : "palabras dominadas"}
                    </span>
                  </div>
                  <div className="journey-today-item">
                    <span className="journey-today-value">{streakDays}</span>
                    <span className="journey-today-label">
                      {streakDays === 1 ? "día seguido" : "días seguidos"}
                    </span>
                  </div>
                </div>
                {dueCount > 0 ? (
                  <p className="meta journey-today-hint">
                    Tienes {dueCount} {dueCount === 1 ? "palabra" : "palabras"} por
                    repasar en tu Herbario.
                  </p>
                ) : stages.total > 0 ? (
                  <p className="meta journey-today-hint">
                    Sin repasos vencidos. Sigue leyendo para guardar más palabras.
                  </p>
                ) : (
                  <p className="meta journey-today-hint">
                    Abre un libro y toca una palabra para empezar tu Herbario.
                  </p>
                )}
              </section>

              {/* Métricas clave en resumen */}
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
                    {finishedHashes.length}
                  </span>
                  <span className="journey-hero-label">
                    {finishedHashes.length === 1
                      ? "Libro terminado"
                      : "Libros terminados"}
                  </span>
                </div>
                <div className="journey-hero-stat">
                  <span className="journey-hero-value">{words.length}</span>
                  <span className="journey-hero-label">Palabras guardadas</span>
                </div>
              </section>

              {isFreePlan ? (
                <section className="journey-coach journey-plus-note" aria-label="Lecta+ en tu recorrido" data-testid="journey-plus-note">
                  <h3 className="journey-insight-title">Coach, plan de estudio y predicción</h3>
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

              {/* Actividad Empática con Racha Viva y Gotas Semanales */}
              <section className="journey-section" aria-label="Actividad de lectura">
                <ReadingActivity books={books} words={words} />
              </section>
            </section>

            {/* ======================================================== */}
            {/* ACTO 2 — TU EVOLUCIÓN                                    */}
            {/* ======================================================== */}
            <section
              className="journey-act"
              data-act="evolution"
              aria-labelledby="journey-act-evolution"
            >
              <header className="journey-act-head">
                <h2 id="journey-act-evolution" className="journey-act-title">
                  Tu evolución
                </h2>
              </header>

              {/* Tu Horizonte de Palabras (Crecimiento Léxico) */}
              <section
                className="journey-section journey-lexical-section"
                aria-label="Tu horizonte de palabras"
              >
                <JourneyFold
                  title="Tu horizonte de palabras"
                  headExtra={
                    <span className="meta">
                      {lexicalGrowths.length === 1
                        ? "1 idioma activo"
                        : `${lexicalGrowths.length} idiomas`}
                    </span>
                  }
                >
                  <p className="meta">
                    Descubre cómo evoluciona tu vocabulario en cada idioma y el
                    impacto de la lectura fluida sin fricción.
                  </p>

                  {lexicalGrowths.length > 1 ? (
                    <div
                      className="journey-lang-pills"
                      role="tablist"
                      aria-label="Idiomas de lectura"
                    >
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
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selectedLang === "all"}
                        className={`journey-lang-pill ${selectedLang === "all" ? "journey-lang-pill--active" : ""}`}
                        onClick={() => setSelectedLang("all")}
                      >
                        Todos
                      </button>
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
                            <h3 className="journey-lang-stage-title">{g.stageTitle}</h3>
                            <span className="journey-lang-badge">{g.langLabel}</span>
                          </div>
                          <p className="journey-lang-stage-sub meta">{g.stageSubtitle}</p>
                          <span className="journey-lang-score-label meta">
                            Nivel léxico · {g.normalizedLevel}/100
                          </span>
                        </div>

                        <LexicalCurveSparkline
                          points={g.curvePoints}
                          lang={g.lang}
                          label={`Curva de crecimiento léxico en ${g.langLabel}: ${g.stageTitle}, nivel ${g.normalizedLevel}/100`}
                        />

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
                              <strong>Absorbidas de corrido ({g.passiveMasteredCount})</strong>
                            </div>
                            <p className="journey-mastery-card-desc meta">
                              Palabras integradas sin detener tu lectura gracias a la preparación previa.
                            </p>
                          </div>

                          <div className="journey-mastery-card journey-mastery-card--active">
                            <div className="journey-mastery-card-head">
                              <Icon name="search" size={16} />
                              <strong>Exploradas al tocar ({g.activeQueriedCount})</strong>
                            </div>
                            <p className="journey-mastery-card-desc meta">
                              Palabras consultadas y guardadas mientras leías.
                            </p>
                          </div>
                        </div>
                        {isFreePlan ? null : (
                          <Suspense fallback={null}>
                            <FluencyForecastCard lang={g.lang} />
                          </Suspense>
                        )}
                      </article>
                    ))}
                  </div>
                </JourneyFold>
              </section>

              {/* Vocabulario por etapas FSRS */}
              <section
                className="journey-section"
                aria-label="Vocabulario por etapas"
              >
                <div className="journey-section-head">
                  <h3 className="journey-section-title">Vocabulario por etapas</h3>
                  <span className="meta">
                    {stages.total} {stages.total === 1 ? "palabra" : "palabras"} en total
                  </span>
                </div>
                <p className="meta">
                  Cómo de firmes están tus palabras según el repaso espaciado.
                </p>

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
                          <strong className="vocab-progress-count">{stages.learningCount}</strong>
                        </span>
                        <span className="vocab-progress-item vocab-progress-item--new">
                          <span className="vocab-progress-dot" aria-hidden="true" />
                          <span className="vocab-progress-name">Nueva</span>
                          <strong className="vocab-progress-count">{stages.newCount}</strong>
                        </span>
                      </div>
                      <p className="meta journey-retention-summary">
                        {retention.recallRatePct !== null
                          ? `Retención en repasos: ${retention.recallRatePct}% · ${retention.retained30dCount} con memoria estimada de 30+ días (${retention.retained7dCount} de 7+ días)`
                          : `${retention.retained30dCount} con memoria estimada de 30+ días · Haz tu primer repaso en tu Herbario para medir tu retención`}
                      </p>
                      <p className="meta journey-follow-summary">
                        {chapterFollows.answered > 0
                          ? `Seguiste el hilo en ${chapterFollows.atEase} de ${chapterFollows.answered} capítulos · tu propia valoración`
                          : "Al cerrar un capítulo puedes marcar si seguiste el hilo; tu valoración aparecerá aquí"}
                      </p>
                    </>
                  ) : (
                    <p className="meta">
                      Aún no has guardado palabras en tu Herbario. Toca cualquier palabra mientras lees.
                    </p>
                  )}
                </div>
              </section>

              {/* Tu análisis: semanas, horarios, repasos y año */}
              <JourneyInsights
                intervals={intervals}
                positions={positions}
                reviews={reviews}
                words={words}
                books={books}
                weeksChart={
                  <div
                    className="journey-weeks-chart"
                    role="region"
                    aria-label="Minutos leídos por semana"
                  >
                    {weeks.map((item) => {
                      const percent = Math.round(
                        (item.minutes / maxWeekMinutes) * 100,
                      );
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
                }
              />

              {/* Récords personales */}
              <section
                className="journey-section"
                aria-label="Récords personales"
              >
                <JourneyFold title="Récords personales">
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
                      <span className="journey-record-title">
                        Sesión más larga
                      </span>
                      <span className="journey-record-value">
                        {records.longestSessionMinutes > 0
                          ? formatMinutes(records.longestSessionMinutes)
                          : "—"}
                      </span>
                      <span className="journey-record-sub meta">
                        Lectura continua
                      </span>
                    </div>

                    <div className="journey-record-item">
                      <span className="journey-record-title">
                        Día con más palabras
                      </span>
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
                      <span className="journey-record-title">
                        Día con más repasos
                      </span>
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
                </JourneyFold>
              </section>
            </section>

            {/* ======================================================== */}
            {/* ACTO 3 — TU COLECCIÓN                                    */}
            {/* ======================================================== */}
            <section
              className="journey-act"
              data-act="collection"
              aria-labelledby="journey-act-collection"
            >
              <header className="journey-act-head">
                <h2 id="journey-act-collection" className="journey-act-title">
                  Tu colección
                </h2>
              </header>

              {/* Libros concluidos (Exlibris) */}
              <section
                className="journey-section"
                aria-label="Libros concluidos"
              >
                <h3 className="journey-section-title">Libros concluidos</h3>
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
                            <h4
                              className="exlibris-title"
                              title={displayTitle(book?.name ?? "", label.title)}
                            >
                              {displayTitle(book?.name ?? "", label.title)}
                            </h4>
                            {label.author ? (
                              <p className="exlibris-author">{label.author}</p>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            className="exlibris-action-btn"
                            onClick={() => setExlibrisBookHash(hash)}
                          >
                            Guardar Exlibris
                          </button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Compañero y Pasaporte de Sellos en 3 Categorías */}
              {companionEnabled && companion?.state && companionLevel ? (
                <section
                  className="journey-section journey-companion-section"
                  aria-label="Progreso del compañero"
                >
                  <div className="journey-section-head">
                    <h3 className="journey-section-title">
                      Compañero · {companion.name}
                    </h3>
                    <span className="meta">
                      Nivel del compañero {companionLevel.level + 1} · {companionLevel.name}
                    </span>
                  </div>

                  <div className="journey-companion-stats">
                    <p className="meta">
                      {companion.state.stats.streakDays > 0
                        ? `${companion.state.stats.streakDays} ${companion.state.stats.streakDays === 1 ? "día seguido" : "días seguidos"} de lectura`
                        : "Sin racha activa"}
                      {" · "}
                      {Math.floor(companion.state.xp)} puntos acumulados
                    </p>
                    <ProgressInk
                      value={companion.state.xp}
                      max={companionLevel.ceil ?? companionLevel.floor}
                      floor={companionLevel.floor}
                      level={companionLevel.level}
                      label="Puntos para el siguiente nivel"
                    />
                  </div>

                  <h4 className="eyebrow" style={{ marginTop: "var(--s-4)" }}>
                    Sellos obtenidos
                  </h4>

                  {/* Sellos agrupados en las 3 grandes categorías */}
                  <div className="journey-seals-categories" role="list" aria-label="Sellos de familias">
                    {(["strategies", "words", "companion"] as SealCategory[]).map(
                      (cat) => {
                        const fams = sealsByCategory[cat];
                        if (!fams || fams.length === 0) return null;
                        return (
                          <div key={cat} className="journey-seals-category-block">
                            <h5 className="journey-category-title">
                              {SEAL_CATEGORY_LABELS[cat]}
                            </h5>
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
                                    onClick={() => setActiveSealFamily(fam.family)}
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
              ) : null}

              {/* Sendero de tinta (plegado por defecto en móvil) */}
              <section
                className="journey-section journey-trail-fold"
                aria-label="Sendero de tinta"
              >
                <JourneyFold
                  title="Sendero de tinta"
                  headExtra={
                    <span className="meta">
                      {currentRank.name} · {inkPoints} pts de tinta
                    </span>
                  }
                >
                  {/* Tarjeta de Rango Literario */}
                  <section
                    className="journey-rank-card"
                    aria-label="Rango Literario"
                  >
                    <div className="journey-rank-head">
                      <div>
                        <p className="eyebrow" style={{ margin: 0 }}>Rango Literario</p>
                        <h3 className="journey-rank-name">
                          {currentRank.name}
                        </h3>
                      </div>
                      <span className="journey-rank-points-badge">
                        {inkPoints} pts de tinta
                      </span>
                    </div>
                    <p className="meta" style={{ margin: "var(--s-1) 0 var(--s-3)" }}>
                      {currentRank.description}
                    </p>

                    <div className="journey-rank-progress">
                      <ProgressInk
                        value={inkPoints}
                        floor={currentRank.minInkPoints}
                        max={
                          nextRank
                            ? nextRank.minInkPoints
                            : currentRank.minInkPoints
                        }
                        level={currentRank.level}
                        label="Puntos de tinta para el siguiente rango"
                        variant="vermilion"
                      />
                      <div className="journey-rank-progress-labels">
                        <span className="meta">{inkPoints} pts</span>
                        <span className="meta">
                          {nextRank
                            ? `Siguiente: ${nextRank.name} (${nextRank.minInkPoints} pts)`
                            : "¡Rango Máximo Alcanzado!"}
                        </span>
                      </div>
                    </div>
                  </section>

                  {/* El Sendero de Tinta (Hitos Estilo Odisea) */}
                  <section
                    className="journey-section journey-ink-section"
                    aria-label="Sendero de Tinta"
                  >
                    <div className="journey-section-head journey__intro">
                      <h3 className="journey-section-title">El Sendero de Tinta</h3>
                      <span className="meta">
                        Hito {inkPath.nextNode ? inkPath.nodes.findIndex((n) => n.id === inkPath.nextNode!.id) + 1 : inkPath.nodes.length} de {inkPath.nodes.length}
                      </span>
                    </div>
                    <p className="meta journey__intro">
                      Tu odisea literaria: cada minuto de lectura y palabra dominada
                      traza tu avance en el mapa de sabiduría.
                    </p>

                    {/* Banner de requerimiento para el siguiente hito */}
                    <div className="journey-milestone-banner" role="status">
                      <span className="milestone-banner-icon" aria-hidden="true">
                        <Icon name="scroll" size={16} />
                      </span>
                      <p className="milestone-banner-text">{inkPath.remainingText}</p>
                    </div>

                    {/* Mapa de Sendero con curva SVG y Nodos interactivos */}
                    <div className="journey-ink-path journey__trail-map" role="region" aria-label="Mapa de hitos">
                      <svg
                        className="ink-path-svg journey-path"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M 50 8 C 78 8, 78 22, 74 22 C 66 22, 22 36, 26 36 C 32 36, 78 50, 74 50 C 68 50, 22 64, 26 64 C 32 64, 76 78, 72 78 C 66 78, 50 88, 50 92"
                          fill="none"
                          stroke="var(--vermilion, #b83d1c)"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeDasharray="3 5"
                          vectorEffect="non-scaling-stroke"
                          className="ink-path-stroke"
                        />
                      </svg>

                      <div className="ink-path-nodes">
                        {inkPath.nodes.map((node, idx) => {
                          const coords = NODE_COORDINATES[idx] || { x: 50, y: 50 };
                          const isCompleted = node.status === "completed";
                          const isCurrent = node.status === "current";

                          return (
                            <div
                              key={node.id}
                              className={`ink-node-wrapper ink-node-wrapper--${node.status}`}
                              style={{
                                left: `${coords.x}%`,
                                top: `${coords.y}%`,
                              }}
                            >
                              <button
                                type="button"
                                className={`ink-node-btn ink-node-btn--${node.status}`}
                                onClick={() => setActiveMilestone(node)}
                                aria-label={`Hito: ${node.title} (${node.requiredInk} pts) - ${isCompleted ? "Completado" : isCurrent ? "Hito actual" : "Bloqueado"}`}
                              >
                                {isCompleted ? (
                                  <span className="ink-node-badge ink-node-badge--completed" aria-hidden="true">
                                    <Icon name="check" size={14} />
                                  </span>
                                ) : isCurrent ? (
                                  <span className="ink-node-badge ink-node-badge--current" aria-hidden="true">
                                    <Icon name="paw" size={14} />
                                  </span>
                                ) : (
                                  <span className="ink-node-badge ink-node-badge--upcoming" aria-hidden="true">
                                    <Icon name="lock" size={14} />
                                  </span>
                                )}
                              </button>
                              <span className="ink-node-label journey__node-label journey-node-label">{node.title}</span>
                            </div>
                          );
                        })}
                      </div>

                      {/* Popover / Ficha flotante al tocar un hito */}
                      {activeMilestone ? (
                        <div
                          className="ink-node-popover"
                          role="dialog"
                          aria-modal="false"
                          aria-label={`Detalle del hito: ${activeMilestone.title}`}
                        >
                          <div className="ink-popover-head">
                            <h4 className="ink-popover-title">{activeMilestone.title}</h4>
                            <button
                              type="button"
                              className="btn--quiet"
                              onClick={() => setActiveMilestone(null)}
                              aria-label="Cerrar detalle de hito"
                            >
                              <Icon name="close" size={16} />
                            </button>
                          </div>
                          <div className="ink-popover-meta">
                            <span className="companion-item-badge">
                              {activeMilestone.status === "completed"
                                ? "Completado"
                                : activeMilestone.status === "current"
                                  ? "Hito Actual"
                                  : "Bloqueado"}
                            </span>
                            <span className="meta">{activeMilestone.requiredInk} puntos de tinta</span>
                          </div>
                          <p className="ink-popover-tip">
                            <Icon name="bulb" size={15} /> <em>{activeMilestone.tip}</em>
                          </p>
                        </div>
                      ) : null}
                    </div>
                  </section>
                </JourneyFold>
              </section>
            </section>
          </>
        )}
      </main>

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
                  <p style={{ margin: 0 }}>Completaste todos los rangos de este sello.</p>
                )}
              </Dialog>
            );
          })()
        : null}

      {/* ======================================================== */}
      {/* MODAL 1: Buzón de Cartas del Gato                        */}
      {/* ======================================================== */}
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
                Buzón de Tinta <Icon name="mail" size={16} />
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

      {/* ======================================================== */}
      {/* MODAL 2: Ajuste de Meta Diaria                           */}
      {/* ======================================================== */}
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
            ¿Cuántos minutos al día deseas dedicarle a la lectura? Una meta
            corta y constante alimenta el vínculo con tu gato y protege tu
            racha.
          </p>

          <div className="journey-goal-options" role="radiogroup" aria-label="Minutos diarios">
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
            <em>«Incluso 5 minutos al día llenan el tintero de grandes historias.»</em>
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
