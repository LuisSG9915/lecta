// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// --ink-faint ya está en el límite de contraste: con opacidad encima cae por
// debajo de AA (0.65 sobre papel = 2.6:1).
describe("texto tenue sin opacidad", () => {
  it("«No recordar personajes» usa --ink-faint sin opacidad", () => {
    const css = readFileSync(resolve(process.cwd(), "src/client/styles/components.css"), "utf8");
    const rules = [...css.matchAll(/\.btn--disable-character-memory[^{]*\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, body] of rules) expect(body).not.toMatch(/opacity/);
  });
});
