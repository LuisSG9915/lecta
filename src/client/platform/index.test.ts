// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { isNativeShell } from "./index";

describe("isNativeShell", () => {
  afterEach(() => {
    delete (globalThis as { Capacitor?: unknown }).Capacitor;
  });

  it("es falso sin el puente de Capacitor", () => {
    expect(isNativeShell()).toBe(false);
  });

  it("lee isNativePlatform del puente inyectado", () => {
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    expect(isNativeShell()).toBe(true);
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => false };
    expect(isNativeShell()).toBe(false);
  });
});
