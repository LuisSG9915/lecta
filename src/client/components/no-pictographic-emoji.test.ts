// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Cero emojis en lo que ve el lector: cliente (TS, TSX y CSS), worker y
// código compartido. Solo pictogramas con presentación de emoji o con el
// selector U+FE0F; los glifos de texto (✓ ✕ ★ ⌫ ⏮ ⌘) se quedan.
const SRC = path.resolve(__dirname, "../..");
const ROOTS = ["client", "worker", "shared"].map((d) => path.join(SRC, d));
const EMOJI_RX = /\p{Emoji_Presentation}|️/u;
const COMMENT_RX = /^\s*(\/\/|\/?\*)/;

function list(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) list(full, out);
    else if (/\.(tsx?|css)$/.test(entry.name) && !entry.name.includes(".test.")) out.push(full);
  }
  return out;
}

describe("Regla editorial: cero emojis fuera de comentarios", () => {
  it("cliente, worker y shared no pintan emojis", () => {
    const offenders: string[] = [];
    for (const file of ROOTS.flatMap((r) => list(r))) {
      fs.readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (COMMENT_RX.test(line)) return;
          const m = line.match(EMOJI_RX);
          if (m) offenders.push(`${path.relative(SRC, file)}:${i + 1} (${m[0]})`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
