// Traduce el nivel (θ = 4 − umbral zipf) a una etiqueta entendible para la
// pantalla de resultado y Cuenta. No es un diagnóstico psicométrico:
// solo orienta qué tanto vocabulario reconoció la persona en la
// prueba de 15 segundos.

export type VocabLevel = "broad" | "medium" | "developing";

// Escala única: θ = 4 − umbral zipf. «Amplio» desde θ 1.75 (umbral ≤ 2.25:
// reconoce hasta lo raro; nativo de partida, 2.0), «medio» desde 0.75
// (umbral ≤ 3.25; segunda lengua de partida, 3.0) y por debajo «en desarrollo».
export function vocabLevelOf(theta: number): VocabLevel {
  if (theta >= 1.75) return "broad";
  if (theta >= 0.75) return "medium";
  return "developing";
}

export const VOCAB_LEVEL_LABEL: Record<VocabLevel, string> = {
  broad: "amplio",
  medium: "medio",
  developing: "en desarrollo",
};

// «amplio» | «medio» | «en desarrollo» a partir del θ del CAT. Es la
// única etiqueta de nivel visible (Cuenta incluida): el umbral Zipf de
// knowledge.ts ya no se muestra.
export function catLevelLabel(theta: number): string {
  return VOCAB_LEVEL_LABEL[vocabLevelOf(theta)];
}
