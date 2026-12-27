// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { apiPathOf } from "./assets";

describe("apiPathOf", () => {
  it("devuelve la ruta de /api/ relativa o con el origen de la app", () => {
    expect(apiPathOf("/api/catalog/quijote/cover", "https://localhost")).toBe(
      "/api/catalog/quijote/cover",
    );
    expect(apiPathOf("https://localhost/api/books/x/cover", "https://localhost")).toBe(
      "/api/books/x/cover",
    );
  });
  it("ignora todo lo demás", () => {
    expect(apiPathOf("/icons/icon-192.png", "https://localhost")).toBeNull();
    expect(apiPathOf("https://evil.example/api/x", "https://localhost")).toBeNull();
    expect(apiPathOf("blob:https://localhost/abc", "https://localhost")).toBeNull();
  });
});
