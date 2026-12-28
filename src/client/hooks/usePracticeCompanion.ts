// Hook extraído de Vocabulary.tsx (Fase 5, V1): el estado del gato en la
// ficha de Aprender y en el cierre del repaso — modo (animado / tranquilo /
// oculto), pose, frase y racha.
import { useCallback, useState } from "react";
import type { CompanionPose } from "../components/Companion";
import {
  loadPracticeCompanionMode,
  savePracticeCompanionMode,
  type PracticeCompanionMode,
} from "../lib/settings";

export type UsePracticeCompanionResult = {
  companionMode: PracticeCompanionMode;
  updateCompanionMode: (mode: PracticeCompanionMode) => void;
  catPose: CompanionPose;
  setCatPose: (pose: CompanionPose | ((prev: CompanionPose) => CompanionPose)) => void;
  catSpeech: string;
  setCatSpeech: (speech: string) => void;
  combo: number;
  setCombo: (value: number | ((prev: number) => number)) => void;
  /** Cambio de reto o de sesión: el gato vuelve a «idle». */
  resetCat: () => void;
};

export function usePracticeCompanion(): UsePracticeCompanionResult {
  const [companionMode, setCompanionMode] = useState<PracticeCompanionMode>(() =>
    loadPracticeCompanionMode(),
  );
  const [catPose, setCatPose] = useState<CompanionPose>("idle");
  const [catSpeech, setCatSpeech] = useState<string>("");
  const [combo, setCombo] = useState(0);

  const resetCat = useCallback(() => setCatPose("idle"), []);

  const updateCompanionMode = useCallback((mode: PracticeCompanionMode) => {
    setCompanionMode(mode);
    savePracticeCompanionMode(mode);
  }, []);

  return {
    companionMode,
    updateCompanionMode,
    catPose,
    setCatPose,
    catSpeech,
    setCatSpeech,
    combo,
    setCombo,
    resetCat,
  };
}
