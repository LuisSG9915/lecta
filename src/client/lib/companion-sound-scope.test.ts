// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// «Sonido del gato» en Cuenta promete que suena solo al abrir su hoja o al
// acariciarlo: ni la lectura ni las prácticas lo disparan al acertar.
const SILENT = [
  "src/client/components/WordScrambleGame.tsx",
  "src/client/components/SentenceBuilderGame.tsx",
  "src/client/components/GrammarGame.tsx",
  "src/client/hooks/useReviewSession.ts",
  "src/client/hooks/useReaderCompanion.ts",
  "src/client/hooks/useReaderDeepReadingCycle.ts",
];

describe("alcance del sonido del gato", () => {
  it.each(SILENT)("%s no reproduce sonidos del gato", (file) => {
    const src = readFileSync(resolve(process.cwd(), file), "utf8");
    expect(src).not.toMatch(/playCompanionSound\(/);
  });
});
