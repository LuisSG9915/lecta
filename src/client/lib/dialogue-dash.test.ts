// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { bindDialogueDashes, unbindDialogueDashes } from "./dialogue-dash";
import { applySyntacticLines, clearSyntacticLines, syntacticSegments } from "./syntactic-lines";

const bind = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  const before = root.textContent;
  bindDialogueDashes(root);
  // El texto no cambia: anclas, subrayados y voz cuentan caracteres.
  expect(root.textContent).toBe(before);
  return [...root.querySelectorAll(".dash-bind")].map((el) => el.textContent!.trim());
};

describe("bindDialogueDashes", () => {
  it("une la raya que abre a su palabra", () => {
    expect(bind("<p>—Los muertos están muertos —contestó Gared.</p>")).toEqual(["—contestó"]);
  });

  it("une la raya que cierra a la palabra anterior y a su puntuación", () => {
    expect(bind("<p>—Sí —respondió Gared—. Si él dice</p>")).toEqual(["—respondió", "Gared—."]);
  });

  it("un inciso de una sola palabra queda entero", () => {
    expect(bind("<p>—Ven —dijo—, rápido</p>")).toEqual(["—dijo—,"]);
  });

  it("conserva los signos de apertura junto a la raya", () => {
    expect(bind("<p>Habló. —¿Quién anda ahí?</p>")).toEqual(["—¿Quién"]);
  });

  it("no parte palabras con apóstrofo o guion", () => {
    expect(bind("<p>dijo O’Neil— y calló; del Rey-más-allá— no</p>")).toEqual(["O’Neil—", "Rey-más-allá—"]);
  });

  it("deja libre la raya entre dos palabras (inglés)", () => {
    expect(bind("<p>the old house—quiet and dark—stood</p>")).toEqual([]);
  });

  it("raya al inicio de un nodo: solo si la precede un espacio", () => {
    expect(bind("<p>Vino <em>ayer</em> —dijo ella</p>")).toEqual(["—dijo"]);
    expect(bind("<p>Vino <em>ayer </em>—dijo ella</p>")).toEqual(["—dijo"]);
    expect(bind("<p>the <em>house</em>—quiet</p>")).toEqual([]);
  });

  it("sin rayas no toca nada", () => {
    expect(bind("<p>Una casa <em>vieja</em>.</p>")).toEqual([]);
  });
});

describe("bindDialogueDashes: repetir y deshacer", () => {
  const HTML = "<p>Hola a todos los presentes. —dijo él desde la puerta—. Luego se fue a su casa.</p>";
  const make = () => {
    const root = document.createElement("div");
    root.innerHTML = HTML;
    return root;
  };

  it("repetir no anida y deshacer devuelve el párrafo original", () => {
    const root = make();
    bindDialogueDashes(root);
    const once = root.innerHTML;
    bindDialogueDashes(root);
    expect(root.innerHTML).toBe(once);
    unbindDialogueDashes(root);
    expect(root.innerHTML).toBe(HTML);
    expect(root.querySelector("p")!.childNodes).toHaveLength(1);
  });

  it("las líneas sintácticas cortan igual con las rayas unidas, al activar, quitar y volver", () => {
    const root = make();
    const text = root.textContent!;
    const expected = syntacticSegments(text, "es");
    bindDialogueDashes(root);
    const lines = () => [...root.querySelectorAll(".syn-line")].map((el) => el.textContent!.trim());
    for (let i = 0; i < 2; i++) {
      applySyntacticLines(root, { lang: "es" });
      expect(lines()).toEqual(expected);
      expect(root.querySelectorAll(".dash-bind")).toHaveLength(2);
      clearSyntacticLines(root);
      expect(root.textContent).toBe(text);
      expect(root.querySelectorAll(".dash-bind")).toHaveLength(2);
    }
  });
});
