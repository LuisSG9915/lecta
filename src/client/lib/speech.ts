// Utilidad bilingüe inteligente para pronunciar palabras individuales con
// síntesis de voz: KittenTTS neural a 24kHz para inglés si está listo, o selección
// explícita de voz por idioma en speechSynthesis (evitando fonética española en inglés).

import { ensureVoices, pickVoiceForLanguage } from "./ttsSpeech";
import { kittenTtsEngine } from "./kittenTtsEngine";
import { loadTtsSettings } from "./ttsSettings";

export function isSpeechAvailable(): boolean {
  return (
    (typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      typeof window.SpeechSynthesisUtterance !== "undefined") ||
    kittenTtsEngine.isSupported()
  );
}

// Marca de parada: stopSpeaking la incrementa y speakWord la compara
// al entrar y tras cada espera. Sin ella, un «Detener» que cae durante
// la síntesis de KittenTTS hace fallar synthesize() y el fallback de
// speechSynthesis termina pronunciando la palabra de todos modos.
let stopGeneration = 0;

// Detiene cualquier pronunciación en curso (síntesis del sistema y
// KittenTTS): la usa «Detener» de la hoja de pantalla y el cierre.
export function stopSpeaking(): void {
  stopGeneration++;
  try {
    kittenTtsEngine.stop();
  } catch {
    /* el motor puede no estar iniciado */
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* cancelación no disponible */
    }
  }
}

export type SpeakWordFailure = "synthesis-failed" | "interrupted";

// Resuelve el error si el sistema no pudo decirla entera: "synthesis-failed"
// (no arrancó) o "interrupted" (la cortaron, p. ej. Android al pasar la app a
// segundo plano). Quien llama decide si reintenta.
export async function speakWord(
  word: string,
  language = "es",
  rate = 0.9,
  // false: solo la voz del sistema (quien llama ya decidió no usar la neural).
  { neural = true }: { neural?: boolean } = {},
): Promise<void | SpeakWordFailure> {
  const trimmed = word.trim();
  if (!trimmed || !isSpeechAvailable()) return;
  const generation = stopGeneration;
  const stopped = () => stopGeneration !== generation;

  const isEn = language.toLowerCase().startsWith("en");

  // 1. Si es inglés y KittenTTS está disponible/listo, pronunciar con voz neural a 24kHz
  if (neural && isEn && kittenTtsEngine.isReady()) {
    try {
      kittenTtsEngine.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      const settings = loadTtsSettings();
      const buffer = await kittenTtsEngine.synthesize(trimmed, settings.kittenVoice, rate);
      if (stopped()) return;
      return await new Promise<void>((resolve) => {
        kittenTtsEngine.play(buffer, rate, () => resolve());
      });
    } catch {
      // Degradar limpiamente al fallback de speechSynthesis
    }
  }

  // 2. Fallback de window.speechSynthesis con selección rigurosa de voz bilingüe
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

  const synth = window.speechSynthesis;
  try {
    synth.cancel();
  } catch {
    /* ignorar fallo de cancelación */
  }

  const voices = await ensureVoices(500);
  if (stopped()) return;
  const { voice, defaultLangTag } = pickVoiceForLanguage(voices, language);

  return new Promise<void | SpeakWordFailure>((resolve) => {
    const utterance = new SpeechSynthesisUtterance(trimmed);
    utterance.lang = voice?.lang ?? (isEn ? "en-US" : defaultLangTag);
    // Voz no asignable en algunos motores (o el arnés e2e): basta el lang.
    if (voice) {
      try {
        utterance.voice = voice;
      } catch {
        /* se habla con utterance.lang */
      }
    }
    // Tasa ligeramente reducida para dicción clara en aprendizaje de idiomas
    utterance.rate = rate;
    utterance.volume = 1;

    let settled = false;
    const settle = (outcome?: SpeakWordFailure) => {
      if (!settled) {
        settled = true;
        resolve(outcome);
      }
    };

    utterance.onend = () => settle();
    utterance.onerror = (event) =>
      settle(
        event.error === "synthesis-failed" || event.error === "interrupted" ? event.error : undefined,
      );

    // Red de seguridad adaptativa por si onend se pierde en plataformas móviles
    const safetyTimeoutMs = Math.max(4_000, Math.min(18_000, trimmed.length * 120));
    setTimeout(() => settle(), safetyTimeoutMs);

    try {
      synth.speak(utterance);
    } catch {
      settle();
    }
  });
}
