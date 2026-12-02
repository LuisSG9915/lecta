import { describe, expect, it } from "vitest";
import { Rating, scheduleReview } from "./fsrs";
import { episodicRating } from "./reviews";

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
