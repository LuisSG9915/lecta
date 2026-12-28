// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Rating, scheduleReview } from "./fsrs";
import type { SavedWord } from "./idb";

const stores = vi.hoisted(() => ({
  savedWords: new Map<string, SavedWord>(),
  reviews: new Map<string, Record<string, unknown>>(),
  knowledge: new Map<string, Record<string, unknown>>(),
}));

vi.mock("./idb", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./idb")>();
  const fakeDb = {
    get: async (store: "savedWords" | "reviews" | "knowledge", key: string) =>
      stores[store].get(key),
    put: async (store: "savedWords" | "reviews" | "knowledge", value: { key?: string; id?: string }) => {
      const k = store === "reviews" ? value.id! : value.key!;
      stores[store].set(k, value as never);
    },
    getAll: async (store: "savedWords" | "reviews" | "knowledge") =>
      [...stores[store].values()],
  };
  return {
    ...mod,
    captureDbScope: () => ({ userId: null }),
    withDb: async (_scope: unknown, fn: (db: typeof fakeDb) => unknown) => fn(fakeDb),
    saveReview: async (review: Record<string, unknown>) => {
      const saved = { id: String(review.id ?? "r-1"), ...review };
      stores.reviews.set(String(saved.id), saved);
      return saved;
    },
  };
});
vi.mock("./reading-sync", () => ({ pushReviewsToServer: vi.fn(async () => {}) }));
vi.mock("./vocab", () => ({ pushWordsToServer: vi.fn(async () => {}) }));
vi.mock("./game", () => ({
  award: vi.fn(async () => {}),
  localDayKey: (ms: number) => new Date(ms).toISOString().slice(0, 10),
}));

import {
  consolidateEpisodicWord,
  episodicRating,
  recordPassiveReencounter,
} from "./reviews";

describe("episodicRating", () => {
  it("otorga Rating.Good a un acierto limpio a la primera sin pista", () => {
    expect(episodicRating()).toBe(Rating.Good);
    expect(episodicRating({ errorCount: 0, usedHint: false })).toBe(Rating.Good);
  });

  it("otorga Rating.Hard cuando se resolvió sin errores pero con pista", () => {
    expect(episodicRating({ errorCount: 0, usedHint: true })).toBe(Rating.Hard);
    expect(episodicRating({ usedHint: true })).toBe(Rating.Hard);
  });

  it("otorga Rating.Again cuando hubo al menos un error", () => {
    expect(episodicRating({ errorCount: 1, usedHint: false })).toBe(Rating.Again);
    expect(episodicRating({ errorCount: 2, usedHint: true })).toBe(Rating.Again);
  });

  it("un acierto limpio episódico gradúa una tarjeta nueva a días en ts-fsrs", () => {
    const now = new Date("2026-01-01T10:00:00Z");
    const rating = episodicRating({ errorCount: 0, usedHint: false });
    const card = scheduleReview(undefined, rating, now);
    expect(card.scheduled_days).toBeGreaterThanOrEqual(1);
    expect(card.due.getTime() - now.getTime()).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000);
  });
});

describe("Herbario multicontexto en reviews.ts", () => {
  beforeEach(() => {
    stores.savedWords.clear();
    stores.reviews.clear();
    stores.knowledge.clear();
  });

  it("recordPassiveReencounter añade una nueva cita real sin inflar FSRS ni mutar estabilidad", async () => {
    const now = new Date("2026-12-03T12:00:00Z");
    const card = {
      ...scheduleReview(undefined, Rating.Good, new Date("2026-12-01T12:00:00Z")),
      stability: 3.5,
      reps: 2,
    };
    const word: SavedWord = {
      key: "es:atisbo",
      form: "atisbo",
      lemma: "atisbo",
      language: "es",
      context: "Solo quedó un atisbo de luz tras la tormenta.",
      bookHash: "libro-1",
      bookTitle: "Libro Uno",
      presentedAt: 100,
      savedAt: 100,
      card,
    };
    stores.savedWords.set(word.key, word);

    await recordPassiveReencounter(word, undefined, now, {
      text: "En sus palabras había un atisbo de ironía.",
      bookHash: "libro-2",
      bookTitle: "Libro Dos",
    });

    const updated = stores.savedWords.get(word.key)!;
    expect(updated.context).toBe(word.context);
    expect(updated.contexts).toHaveLength(1);
    expect(updated.contexts?.[0]).toMatchObject({
      text: "En sus palabras había un atisbo de ironía.",
      bookHash: "libro-2",
      bookTitle: "Libro Dos",
    });
    // FSRS intacto
    expect(updated.card?.stability).toBe(3.5);
    expect(updated.card?.reps).toBe(2);
  });

  it("consolidateEpisodicWord captura una nueva cita en word.contexts aunque la tarjeta no esté vencida", async () => {
    const futureDue = new Date(Date.now() + 5 * 86_400_000);
    const card = {
      ...scheduleReview(undefined, Rating.Good),
      due: futureDue,
      stability: 6.2,
      reps: 3,
    };
    const word: SavedWord = {
      key: "es:efímero",
      form: "efímero",
      lemma: "efímero",
      language: "es",
      context: "Fue un brillo efímero sobre el mar.",
      bookHash: "libro-1",
      presentedAt: 100,
      savedAt: 100,
      card,
    };
    stores.savedWords.set(word.key, word);

    const res = await consolidateEpisodicWord(
      {
        lemma: "efímero",
        surfaceForm: "efímero",
        lang: "es",
        chapterSentence: "Aquel triunfo efímero se desvaneció pronto.",
        source: "notebook-reencounter",
      },
      "libro-2",
    );

    expect(res?.contexts).toHaveLength(1);
    expect(res?.contexts?.[0].text).toBe("Aquel triunfo efímero se desvaneció pronto.");
    expect(res?.contexts?.[0].bookHash).toBe("libro-2");
    // Sin inflar FSRS ni mutar estabilidad
    expect(res?.card?.stability).toBe(6.2);
    expect(res?.card?.reps).toBe(3);
  });
});
