// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const speakWord = vi.fn(
  async (_text: string, _lang?: string, _rate?: number, _opts?: { neural?: boolean }) => {},
);
vi.mock("./speech", () => ({ speakWord, stopSpeaking: vi.fn() }));
vi.mock("./ttsSettings", () => ({
  loadTtsSettings: () => ({ engine: "auto", kittenVoice: "expr-voice-2-f" }),
}));
vi.mock("./piperModel", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PIPER_VOICE_ID: "es_MX",
}));

type Speak = (opts: { sentences: string[]; onSentenceAudioStart?: () => void }) => Promise<void>;
const engine = {
  isEngineModelDownloaded: vi.fn(async () => true),
  speakSentenceWithLookahead: vi.fn<Speak>(async (opts) => opts.onSentenceAudioStart?.()),
  stop: vi.fn(),
};
vi.mock("./kittenTtsEngine", () => ({ kittenTtsEngine: engine }));

const { speakWithBestVoice, stopBestVoice, resetBestVoiceState, NEURAL_SLOW_WAIT_MS, SYSTEM_VOICE_RETRY_MS } =
  await import(
  "./audio-review"
);

// Reloj de prueba: cada síntesis «tarda» lo que diga `wait` hasta el primer audio.
function clockWithWait(wait: number) {
  let t = 0;
  engine.speakSentenceWithLookahead.mockImplementation(async (opts) => {
    t += wait;
    opts.onSentenceAudioStart?.();
  });
  return () => t;
}

describe("voz del repaso en audio", () => {
  beforeEach(() => {
    resetBestVoiceState();
    speakWord.mockReset();
    speakWord.mockResolvedValue(undefined);
    engine.speakSentenceWithLookahead.mockReset();
    engine.isEngineModelDownloaded.mockResolvedValue(true);
  });

  it("usa la voz neural cuando responde a tiempo", async () => {
    const now = clockWithWait(800);
    for (let i = 0; i < 4; i++) await speakWithBestVoice("lantern", "en", 1, now);
    expect(engine.speakSentenceWithLookahead).toHaveBeenCalledTimes(4);
    expect(speakWord).not.toHaveBeenCalled();
  });

  it("tras dos esperas largas, ese motor pasa a la voz del sistema", async () => {
    const now = clockWithWait(NEURAL_SLOW_WAIT_MS + 1000);
    await speakWithBestVoice("The air shimmers with heat.", "en", 1, now);
    await speakWithBestVoice("The market deflates.", "en", 1, now);
    await speakWithBestVoice("harbor", "en", 1, now);
    expect(engine.speakSentenceWithLookahead).toHaveBeenCalledTimes(2);
    expect(speakWord).toHaveBeenCalledWith("harbor", "en", 1, { neural: false });
    // El otro motor no se toca.
    await speakWithBestVoice("puerto", "es", 1, now);
    expect(engine.speakSentenceWithLookahead).toHaveBeenCalledTimes(3);
  });

  it("una síntesis que falla no se vuelve a intentar", async () => {
    engine.speakSentenceWithLookahead.mockRejectedValueOnce(new Error("TTS inference timed out after 12000ms"));
    await speakWithBestVoice("The market deflates.", "en");
    await speakWithBestVoice("trinkets", "en");
    expect(engine.speakSentenceWithLookahead).toHaveBeenCalledTimes(1);
    expect(speakWord.mock.calls.map((c) => c[0])).toEqual(["The market deflates.", "trinkets"]);
  });

  describe("con la pestaña oculta", () => {
    let hidden = true;
    beforeEach(() => {
      hidden = true;
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      Reflect.deleteProperty(document, "hidden");
    });

    it("la voz del sistema espera a que vuelva en vez de correr en silencio", async () => {
      engine.isEngineModelDownloaded.mockResolvedValue(false);
      const done = speakWithBestVoice("swirling", "en");
      await vi.advanceTimersByTimeAsync(5000);
      expect(speakWord).not.toHaveBeenCalled();
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      await done;
      expect(speakWord).toHaveBeenCalledWith("swirling", "en", 1, { neural: false });
    });

    it("parar mientras espera no habla al volver", async () => {
      engine.isEngineModelDownloaded.mockResolvedValue(false);
      const done = speakWithBestVoice("swirling", "en");
      await vi.advanceTimersByTimeAsync(100);
      stopBestVoice();
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(speakWord).not.toHaveBeenCalled();
    });

    it("la voz neural sigue sonando oculta", async () => {
      const done = speakWithBestVoice("lantern", "en");
      await vi.advanceTimersByTimeAsync(0);
      await done;
      expect(engine.speakSentenceWithLookahead).toHaveBeenCalledTimes(1);
    });
  });

  describe("voz del sistema que falla (segundo plano sin aviso)", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("reintenta la misma frase en vez de pasar a la siguiente", async () => {
      engine.isEngineModelDownloaded.mockResolvedValue(false);
      speakWord
        .mockResolvedValueOnce("synthesis-failed" as never)
        .mockResolvedValueOnce("synthesis-failed" as never)
        .mockResolvedValueOnce(undefined);
      let finished = false;
      const done = speakWithBestVoice("swirling", "en").then(() => (finished = true));
      await vi.advanceTimersByTimeAsync(SYSTEM_VOICE_RETRY_MS + 500);
      expect(finished).toBe(false);
      await vi.advanceTimersByTimeAsync(SYSTEM_VOICE_RETRY_MS + 500);
      await done;
      expect(speakWord).toHaveBeenCalledTimes(3);
    });

    it("la frase cortada al pasar a segundo plano (interrupted) se repite", async () => {
      engine.isEngineModelDownloaded.mockResolvedValue(false);
      speakWord.mockResolvedValueOnce("interrupted" as never).mockResolvedValueOnce(undefined);
      const done = speakWithBestVoice("last the Caterpillar", "en");
      await vi.advanceTimersByTimeAsync(SYSTEM_VOICE_RETRY_MS + 500);
      await done;
      expect(speakWord.mock.calls.map((call) => call[0])).toEqual([
        "last the Caterpillar",
        "last the Caterpillar",
      ]);
    });

    it("una frase que cortamos nosotros (Siguiente, Detener) no se repite", async () => {
      engine.isEngineModelDownloaded.mockResolvedValue(false);
      let finish: (v: "interrupted") => void = () => {};
      speakWord.mockImplementationOnce(() => new Promise((r) => (finish = r)) as never);
      const done = speakWithBestVoice("hookah", "en");
      await vi.advanceTimersByTimeAsync(0);
      stopBestVoice();
      finish("interrupted");
      await vi.advanceTimersByTimeAsync(SYSTEM_VOICE_RETRY_MS * 2);
      await done;
      expect(speakWord).toHaveBeenCalledTimes(1);
    });

    it("parar corta los reintentos", async () => {
      engine.isEngineModelDownloaded.mockResolvedValue(false);
      speakWord.mockResolvedValue("synthesis-failed" as never);
      const done = speakWithBestVoice("swirling", "en");
      await vi.advanceTimersByTimeAsync(500);
      stopBestVoice();
      await vi.advanceTimersByTimeAsync(SYSTEM_VOICE_RETRY_MS * 3);
      await done;
      expect(speakWord).toHaveBeenCalledTimes(1);
    });
  });

  it("parar corta la frase en curso: no cae a la voz del sistema", async () => {
    let reject: (e: Error) => void = () => {};
    engine.speakSentenceWithLookahead.mockImplementationOnce(
      () => new Promise<void>((_, r) => (reject = r)),
    );
    const pending = speakWithBestVoice("¡Embadurnadla!", "es");
    await vi.waitFor(() => expect(engine.speakSentenceWithLookahead).toHaveBeenCalled());
    stopBestVoice();
    reject(new Error("cancelled"));
    await pending;
    expect(speakWord).not.toHaveBeenCalled();
  });
});
