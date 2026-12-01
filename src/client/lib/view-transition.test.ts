// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { startSafeViewTransition } from "./view-transition";

describe("startSafeViewTransition", () => {
  afterEach(() => {
    delete (document as unknown as Record<string, unknown>).startViewTransition;
    vi.restoreAllMocks();
  });

  it("captura los rechazos de ready, finished y updateCallbackDone", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const err = new DOMException("Transition was skipped", "AbortError");
    (document as unknown as Record<string, unknown>).startViewTransition = vi.fn(
      () => ({
        ready: Promise.reject(err),
        finished: Promise.reject(err),
        updateCallbackDone: Promise.reject(err),
      }),
    );
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    const cb = vi.fn();
    startSafeViewTransition(cb);
    await new Promise((r) => setTimeout(r, 20));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("sin soporte ejecuta el callback de inmediato", () => {
    const cb = vi.fn();
    startSafeViewTransition(cb);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
