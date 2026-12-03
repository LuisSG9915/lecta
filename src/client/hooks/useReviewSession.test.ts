// @vitest-environment jsdom
// Prerrequisito H8 (F17): un fallo seguido de rescate (o sin rescate posible)
// califica Again aunque el usuario acierte después.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Rating, newCard } from "../lib/fsrs";
import type { SavedWord } from "../lib/idb";
import type { QueueItem } from "../lib/notebook-model";
import { useReviewSession, type UseReviewSessionResult } from "./useReviewSession";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const recordReviewMock = vi.hoisted(() => vi.fn(async () => {}));
const updateSavedWordMock = vi.hoisted(() => vi.fn(async (w: unknown) => w));
const saveKnowledgeMock = vi.hoisted(() =>
  vi.fn(async (row: Record<string, unknown>) => ({
    key: `${row.language}:${row.lemma}`,
    updatedAt: 1,
    ...row,
  })),
);

vi.mock("../lib/idb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/idb")>()),
  captureDbScope: vi.fn(() => ({})),
  saveKnowledge: (row: Record<string, unknown>) => saveKnowledgeMock(row),
  updateSavedWord: (w: unknown) => updateSavedWordMock(w),
}));
vi.mock("../lib/reading-sync", () => ({ pushKnowledgeToServer: vi.fn(async () => {}) }));
vi.mock("../lib/reviews", () => ({ scheduleCapturedReview: vi.fn(), recordReview: (...a: unknown[]) => recordReviewMock(...(a as [])) }));
vi.mock("../lib/vocab", () => ({ pushWordsToServer: vi.fn(async () => {}) }));
const verifySentenceMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/lexicon", () => ({
  answerItem: vi.fn(async () => {}),
  batchLookup: vi.fn(async () => ({})),
  explainInContext: vi.fn(),
  fetchItems: vi.fn(async () => []),
  verifySentence: (...a: unknown[]) => verifySentenceMock(...a),
}));
vi.mock("../lib/account-plan", () => ({ useUserPlan: () => "lecta_plus" }));
vi.mock("../lib/haptics", () => ({ triggerHaptic: vi.fn(), triggerPurrHaptic: vi.fn() }));
vi.mock("../lib/companion-audio", () => ({ playCompanionSound: vi.fn() }));
vi.mock("../lib/practice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/practice")>()),
  rescueChallenge: (c: object) => ({ ...c, level: 1, hint: null }),
}));

const word = {
  key: "es:casa",
  language: "es",
  form: "casa",
  meaning: "Edificio",
  card: newCard(),
  deleted: false,
} as unknown as SavedWord;

describe("useReviewSession: fallo + rescate = Again", () => {
  let container: HTMLDivElement;
  let root: Root;
  let session: UseReviewSessionResult;

  beforeEach(() => {
    recordReviewMock.mockClear();
    updateSavedWordMock.mockClear();
    container = document.createElement("div");
    root = createRoot(container);
    const companion = {
      combo: 0,
      setCatPose: vi.fn(),
      setCatSpeech: vi.fn(),
      setCombo: vi.fn(),
      settleCatAfter: vi.fn(),
      resultPose: "idle",
      setResultPose: vi.fn(),
      resetCat: vi.fn(),
    };
    function Probe() {
      session = useReviewSession({
        reviewWords: [word],
        scopedWords: [word],
        all: [word],
        retentionCheckCandidates: [],
        useAi: false,
        canHint: false,
        setWords: vi.fn(),
        wordsRef: { current: [word] },
        notifyVocabChange: vi.fn(),
        setSaveError: vi.fn(),
        practiceCompanion: companion as never,
      });
      return null;
    }
    act(() => root.render(h(Probe)));
  });

  afterEach(() => act(() => root.unmount()));

  async function gradeGood(item: QueueItem) {
    await act(async () => {
      await session.grade(item, Rating.Good);
    });
    return (recordReviewMock.mock.calls[0] as unknown as [{ rating: string }])[0].rating;
  }

  it("rescate de un reto de nivel 2: marca missed y el acierto posterior se guarda como again", async () => {
    const item = {
      word,
      mode: "meaning",
      adaptiveChallenge: { level: 2, hint: null },
    } as unknown as QueueItem;
    act(() => session.setQueue({ total: 1, items: [item] }));
    let rescued = false;
    act(() => {
      rescued = session.tryRescue(item, "");
    });
    expect(rescued).toBe(true);
    expect(session.missed).toBe(true);
    expect(await gradeGood(item)).toBe("again");
    expect(session.missed).toBe(false);
    expect(session.sessionFailedCount).toBe(1);
  });

  it("sin fallo previo, el mismo acierto se guarda como good y sessionFailedCount sigue en 0", async () => {
    const item = { word, mode: "meaning" } as unknown as QueueItem;
    act(() => session.setQueue({ total: 1, items: [item] }));
    expect(await gradeGood(item)).toBe("good");
    expect(session.sessionFailedCount).toBe(0);
  });

  it("markCurrentKnown declara la palabra conocida y avanza la cola", async () => {
    saveKnowledgeMock.mockClear();
    const item = { word, mode: "meaning" } as unknown as QueueItem;
    act(() => session.setQueue({ total: 1, items: [item] }));
    await act(async () => {
      await session.markCurrentKnown();
    });
    expect(saveKnowledgeMock).toHaveBeenCalledWith(
      expect.objectContaining({ lemma: "casa", known: true, source: "declared" }),
    );
    expect(session.queue?.items).toHaveLength(0);
  });

  it("parkCurrentWord pospone la palabra 30 días, reinicia lapses y avanza la cola", async () => {
    const leech = {
      ...word,
      key: "es:ignoto",
      form: "ignoto",
      card: { ...newCard(), reps: 5, stability: 4, lapses: 4, state: 2 },
    } as unknown as SavedWord;
    const item = { word: leech, mode: "meaning" } as unknown as QueueItem;
    act(() => session.setQueue({ total: 1, items: [item] }));
    await act(async () => {
      await session.parkCurrentWord();
    });
    expect(updateSavedWordMock).toHaveBeenCalledTimes(1);
    const saved = updateSavedWordMock.mock.calls[0][0] as SavedWord;
    expect(saved.card?.lapses).toBe(0);
    expect(saved.card?.stability).toBe(4);
    expect(new Date(saved.card!.due).getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect(session.queue?.items).toHaveLength(0);
  });

  it("chequeo de 30 días: acertar no reprograma la tarjeta; fallar sí", async () => {
    const ok = { word, mode: "meaning", retentionCheck: true } as unknown as QueueItem;
    const onRetentionChecked = vi.fn();
    let checkedSession!: UseReviewSessionResult;
    function CheckedHarness() {
      checkedSession = useReviewSession({
        reviewWords: [word],
        scopedWords: [word],
        all: [word],
        retentionCheckCandidates: [word],
        useAi: false,
        canHint: false,
        setWords: vi.fn(),
        wordsRef: { current: [word] },
        notifyVocabChange: vi.fn(),
        onRetentionChecked,
        setSaveError: vi.fn(),
        practiceCompanion: {
          combo: 0,
          setCatPose: vi.fn(),
          setCatSpeech: vi.fn(),
          setCombo: vi.fn(),
          settleCatAfter: vi.fn(),
          resultPose: "idle",
          setResultPose: vi.fn(),
          resetCat: vi.fn(),
        } as never,
      });
      return null;
    }
    await act(async () => {
      root.render(h(CheckedHarness));
    });
    act(() => checkedSession.setQueue({ total: 2, items: [ok, ok] }));
    await act(async () => {
      await checkedSession.grade(ok, Rating.Good);
    });
    expect(updateSavedWordMock).not.toHaveBeenCalled();
    expect(recordReviewMock).toHaveBeenCalledTimes(1);
    expect(onRetentionChecked).toHaveBeenCalledWith(word.key, expect.any(Number));
    await act(async () => {
      await checkedSession.grade(ok, Rating.Again);
    });
    expect(updateSavedWordMock).toHaveBeenCalledTimes(1);
  });

  it("retentionCheckAged excluye la palabra recién comprobada aunque la tarjeta FSRS siga intacta", async () => {
    const { retentionCheckAged } = await import("../lib/notebook-model");
    const now = new Date("2026-11-29T00:00:00Z");
    const card = {
      ...newCard(now),
      reps: 4,
      stability: 30,
      last_review: new Date("2026-10-01T00:00:00Z"),
    };
    expect(retentionCheckAged(card, now)).toBe(true);
    expect(retentionCheckAged(card, now, now.getTime())).toBe(false);
    expect(
      retentionCheckAged(card, now, new Date("2026-10-15T00:00:00Z").getTime()),
    ).toBe(true);
  });

  it("submitBridge valida acierto insensible a tildes/mayúsculas y rescata en fallo de Nivel 2", () => {
    const bridgeWord = {
      ...word,
      key: "es:efímero",
      form: "efímero",
      lemma: "efímero",
      context: "Un brillo efímero cruzó el cielo.",
      meaning: "Que dura poco tiempo",
    } as unknown as SavedWord;
    const freeItem = { word: bridgeWord, mode: "bridge" } as unknown as QueueItem;
    act(() => session.setQueue({ total: 1, items: [freeItem] }));
    act(() => session.setBridgeText("  Efimero "));
    act(() => session.submitBridge());
    expect(session.bridgeResult).toEqual({ correct: true, expected: "efímero" });

    // En modo adaptativo nivel 2, un error degrada vía tryRescue
    const adaptiveItem = {
      word: bridgeWord,
      mode: "bridge",
      adaptiveChallenge: { level: 2, hint: null },
    } as unknown as QueueItem;
    act(() => {
      session.setQueue({ total: 1, items: [adaptiveItem] });
      session.setBridgeResult(null);
      session.setBridgeText("otra");
    });
    act(() => session.submitBridge());
    expect(session.missed).toBe(true);
    expect(session.queue?.items[0].mode).toBe("choose");
  });

  it("checkWriteSentence lee naturalVersion/suggestion/rewrite de forma defensiva y saveUserSentence persiste userSentence", async () => {
    verifySentenceMock.mockResolvedValueOnce({
      ok: true,
      correct: true,
      feedback: "Muy natural.",
      naturalVersion: "Volví a casa antes del anochecer.",
    });
    const item = { word, mode: "write" } as unknown as QueueItem;
    act(() => {
      session.setQueue({ total: 1, items: [item] });
      session.setWriteText("Regresé a mi casa temprano.");
    });
    await act(async () => {
      await session.checkWriteSentence();
    });
    expect(session.verifyResult).toEqual({
      correct: true,
      feedback: "Muy natural.",
      naturalVersion: "Volví a casa antes del anochecer.",
    });

    // Compatibilidad con campo `suggestion` (Prioridad 5B)
    verifySentenceMock.mockResolvedValueOnce({
      ok: true,
      correct: false,
      feedback: "Prueba esta forma.",
      suggestion: "En aquella casa siempre había música.",
    });
    await act(async () => {
      await session.checkWriteSentence();
    });
    expect(session.verifyResult?.naturalVersion).toBe("En aquella casa siempre había música.");

    // Guardar frase propia en el Herbario
    await act(async () => {
      const ok = await session.saveUserSentence();
      expect(ok).toBe(true);
    });
    expect(session.userSentenceSaved).toBe(true);
    expect(updateSavedWordMock).toHaveBeenCalledWith(
      expect.objectContaining({ key: word.key, userSentence: "Regresé a mi casa temprano." }),
    );
  });

  it("startPractice('match') pide al menos dos palabras y evita tanda de una", async () => {
    await act(async () => {
      await session.startPractice("match");
    });
    expect(session.queue).toBeNull();
    expect(session.practiceNote).toContain("Parejas necesita al menos dos palabras");
  });
});
