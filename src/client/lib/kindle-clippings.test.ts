// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  clippingId,
  normalizeBookTitle,
  parseKindleClippings,
  planClippingImport,
} from "./kindle-clippings";

const SAMPLE = [
  "﻿Niebla (Miguel de Unamuno)",
  "- La subrayado en la página 12 | posición 170-172 | Añadido el lunes, 3 de junio de 2024 9:10:00",
  "",
  "La vida es una niebla.",
  "==========",
  "Niebla (Miguel de Unamuno)",
  "- La nota en la posición 172 | Añadido el lunes, 3 de junio de 2024 9:11:00",
  "",
  "Releer en voz alta",
  "==========",
  "Niebla (Miguel de Unamuno)",
  "- El marcador en la posición 200 | Añadido el lunes, 3 de junio de 2024 9:12:00",
  "",
  "",
  "==========",
  "The Old Man and the Sea: A Novel (Hemingway, Ernest)",
  "- Your Highlight on page 3 | Location 40-41 | Added on Monday, June 3, 2024 9:13:00 AM",
  "",
  "A man can be destroyed but not defeated.",
  "==========",
  "The Old Man and the Sea: A Novel (Hemingway, Ernest)",
  "- Your Highlight on page 3 | Location 40-41 | Added on Monday, June 3, 2024 9:14:00 AM",
  "",
  "A man can be destroyed but not defeated.",
  "==========",
].join("\r\n");

describe("parseKindleClippings", () => {
  it("lee subrayados en español e inglés, une la nota y omite marcadores y repetidos", () => {
    expect(parseKindleClippings(SAMPLE)).toEqual([
      {
        title: "Niebla",
        author: "Miguel de Unamuno",
        text: "La vida es una niebla.",
        note: "Releer en voz alta",
        location: 170,
      },
      {
        title: "The Old Man and the Sea: A Novel",
        author: "Hemingway, Ernest",
        text: "A man can be destroyed but not defeated.",
        location: 40,
      },
    ]);
  });

  it("archivo vacío o ajeno no da citas", () => {
    expect(parseKindleClippings("")).toEqual([]);
    expect(parseKindleClippings("hola\nmundo")).toEqual([]);
  });
});

describe("normalizeBookTitle", () => {
  it("ignora acentos, subtítulo y ediciones entre paréntesis", () => {
    expect(normalizeBookTitle("El nombre del viento: Crónica (Spanish Edition)")).toBe(
      "el nombre del viento",
    );
    expect(normalizeBookTitle("The Old Man and the Sea")).toBe("the old man and the sea");
  });
});

describe("clippingId", () => {
  it("es estable, cabe en el límite de id y distingue libros", () => {
    const a = clippingId("abc", "texto");
    expect(clippingId("abc", "texto")).toBe(a);
    expect(clippingId("xyz", "texto")).not.toBe(a);
    expect(a.length).toBeLessThanOrEqual(64);
  });
});

describe("planClippingImport", () => {
  const clips = parseKindleClippings(SAMPLE);

  it("importa solo las citas de libros de la Biblioteca", () => {
    const plan = planClippingImport(clips, [{ hash: "h-niebla", title: "Niebla" }], new Set());
    expect(plan.passages).toHaveLength(1);
    expect(plan.passages[0]).toMatchObject({
      bookHash: "h-niebla",
      sectionIndex: 0,
      text: "La vida es una niebla.",
      note: "Releer en voz alta",
      color: "amber",
    });
    expect(plan.matchedBooks).toBe(1);
    expect(plan.unmatched).toBe(1);
    expect(plan.unmatchedBooks).toBe(1);
  });

  it("no repite citas ya importadas", () => {
    const books = [{ hash: "h-niebla", title: "Niebla" }];
    const first = planClippingImport(clips, books, new Set());
    const again = planClippingImport(clips, books, new Set(first.passages.map((p) => p.id)));
    expect(again.passages).toHaveLength(0);
    expect(again.duplicates).toBe(1);
  });
});

describe("parseKindleClippings compatibilidad Kindles viejos (Ola 2)", () => {
  it("reconoce Pos., rangos abreviados (1234-38) y separadores de miles", () => {
    const raw = [
      "Ficciones (Jorge Luis Borges)",
      "- Tu subrayado en la Pos. 1,234-38 | Añadido el lunes",
      "",
      "El universo (que otros llaman la Biblioteca).",
      "==========",
      "Ficciones (Jorge Luis Borges)",
      "- Tu nota en la Pos. 1,236 | Añadido el lunes",
      "",
      "Cita clave",
      "==========",
    ].join("\n");
    const parsed = parseKindleClippings(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      title: "Ficciones",
      location: 1234,
      note: "Cita clave",
    });
  });

  it("no pega una nota de otra página (PDF sin location) a un subrayado ajeno", () => {
    const raw = [
      "Ensayo PDF",
      "- Your Highlight on page 12 | Added on Monday",
      "",
      "Cita de la página doce.",
      "==========",
      "Ensayo PDF",
      "- Your Note on page 45 | Added on Monday",
      "",
      "Nota suelta de la página 45",
      "==========",
    ].join("\n");
    const parsed = parseKindleClippings(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].note).toBeUndefined();
  });

  it("reemplaza subrayado editado en el mismo rango sin duplicarlo", () => {
    const raw = [
      "Pedro Páramo (Juan Rulfo)",
      "- Tu subrayado en la posición 100-105 | Añadido el lunes",
      "",
      "Vine a Comala",
      "==========",
      "Pedro Páramo (Juan Rulfo)",
      "- Tu subrayado en la posición 100-112 | Añadido el lunes",
      "",
      "Vine a Comala porque me dijeron que acá vivía mi padre.",
      "==========",
    ].join("\n");
    const parsed = parseKindleClippings(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].text).toBe("Vine a Comala porque me dijeron que acá vivía mi padre.");
  });
});
