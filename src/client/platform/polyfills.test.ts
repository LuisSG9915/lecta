// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { installPolyfills } from "./polyfills";

const O = Object as unknown as Record<string, unknown>;
const real = O.groupBy;

describe("installPolyfills", () => {
  afterEach(() => {
    O.groupBy = real;
  });

  it("agrega Object.groupBy cuando falta y agrupa igual que el nativo", () => {
    delete O.groupBy;
    installPolyfills();
    const out = (O.groupBy as (a: number[], f: (n: number) => string) => Record<string, number[]>)(
      [1, 2, 3, 4],
      (n) => (n % 2 ? "impar" : "par"),
    );
    expect(out).toEqual({ impar: [1, 3], par: [2, 4] });
  });

  it("no pisa lo que ya existe", () => {
    const mine = () => ({});
    O.groupBy = mine;
    installPolyfills();
    expect(O.groupBy).toBe(mine);
  });
});
