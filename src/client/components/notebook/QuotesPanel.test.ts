// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { filterQuotes, quoteTone } from "./QuotesPanel";
import type { SavedAnnotation } from "../../lib/idb";

const quote = (over: Partial<SavedAnnotation>): SavedAnnotation => ({
  key: `${over.bookHash ?? "a"}:${over.id ?? "1"}`,
  id: "1",
  bookHash: "a",
  kind: "passage",
  sectionIndex: 0,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

const titles: Record<string, string> = { a: "Niebla", b: "Marianela" };
const title = (hash: string | undefined) => titles[hash ?? ""] ?? "";

describe("filterQuotes", () => {
  const list = [
    quote({ id: "1", bookHash: "a", text: "La vida es sueño", note: "Releer" }),
    quote({ id: "2", bookHash: "b", text: "Corazón de piedra", color: "salvia" }),
    quote({ id: "3", bookHash: "a", text: "Otra página", color: "dario" }),
  ];

  it("busca sin acentos en texto, nota y título del libro", () => {
    const ids = (q: string) =>
      filterQuotes(list, { query: q, book: "all", tone: "all" }, title).map((x) => x.id);
    expect(ids("corazon")).toEqual(["2"]);
    expect(ids("releer")).toEqual(["1"]);
    expect(ids("niebla")).toEqual(["1", "3"]);
  });

  it("filtra por libro y por tinta; sin color cuenta como ámbar", () => {
    expect(filterQuotes(list, { query: "", book: "a", tone: "all" }, title)).toHaveLength(2);
    expect(
      filterQuotes(list, { query: "", book: "all", tone: "amber" }, title).map((x) => x.id),
    ).toEqual(["1"]);
    expect(quoteTone(list[0])).toBe("amber");
  });
});
