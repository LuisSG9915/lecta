// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  batchLookup,
  clearBatchLookupMemory,
  enrichBatch,
  enrichWord,
  explainInContext,
  fetchItems,
  lookupWord,
  reportSense,
  reportShownSense,
  verifySentence,
  BATCH_LOOKUP_LIMIT,
} from "./lexicon";

afterEach(() => {
  vi.unstubAllGlobals();
  clearBatchLookupMemory();
});

const mockFetch = (impl: (forms: string[]) => unknown) =>
  vi.fn(async (_url: unknown, init?: { body?: string }) => {
    const forms = JSON.parse(init?.body ?? "{}").forms ?? [];
    return new Response(JSON.stringify(impl(forms)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

describe("batchLookup", () => {
  it("«constructor» sin ficha no devuelve la propiedad de Object, ni al repetir", async () => {
    vi.stubGlobal("fetch", mockFetch(() => ({ entries: {} })));
    for (let i = 0; i < 2; i++) {
      const result = await batchLookup(["constructor"]);
      expect(result.entries["constructor"]).toBeUndefined();
    }
  });

  it("recuerda la respuesta de la red: repetir el lote no vuelve a pedir y solo consulta lo nuevo", async () => {
    const bodies: string[][] = [];
    const spy = mockFetch((forms) => {
      bodies.push(forms);
      return { entries: forms.includes("casa") ? { casa: [{ lemma: "casa" }] } : {} };
    });
    vi.stubGlobal("fetch", spy);
    const first = await batchLookup(["casa", "zzz"]);
    const again = await batchLookup(["casa", "zzz"]);
    expect(again).toEqual(first);
    expect(spy).toHaveBeenCalledTimes(1);
    await batchLookup(["casa", "perro"]);
    expect(bodies).toEqual([["casa", "zzz"], ["perro"]]);
    await batchLookup(["casa"], "en");
    expect(bodies.at(-1)).toEqual(["casa"]);
  });

  it("fresh va a la red y enriquecer olvida lo recordado de esas formas", async () => {
    const bodies: string[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: { body?: string }) => {
        const forms = JSON.parse(init?.body ?? "{}").forms ?? [];
        if (String(url).includes("/api/lexicon/batch")) bodies.push(forms);
        return new Response(JSON.stringify({ entries: {}, count: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    await batchLookup(["zzz"]);
    await batchLookup(["zzz"]);
    expect(bodies).toHaveLength(1);
    await batchLookup(["zzz"], "es", undefined, { fresh: true });
    expect(bodies).toHaveLength(2);
    await enrichBatch(["zzz"], "es");
    await batchLookup(["zzz"]);
    expect(bodies).toHaveLength(3);
  });

  it("lista vacía devuelve éxito sin petición", async () => {
    const spy = mockFetch(() => ({ entries: {} }));
    vi.stubGlobal("fetch", spy);
    const result = await batchLookup([]);
    expect(result).toEqual({ ok: true, entries: {} });
    expect(spy).not.toHaveBeenCalled();
  });

  it("formas duplicadas se envían una sola vez", async () => {
    const bodies: string[][] = [];
    const spy = mockFetch((forms) => {
      bodies.push(forms);
      return { entries: {} };
    });
    vi.stubGlobal("fetch", spy);
    await batchLookup(["casa", "casa", "perro"]);
    expect(bodies[0]).toEqual(["casa", "perro"]);
  });

  it(`hasta ${BATCH_LOOKUP_LIMIT} formas van en un lote`, async () => {
    const spy = mockFetch(() => ({ entries: {} }));
    vi.stubGlobal("fetch", spy);
    await batchLookup(Array.from({ length: BATCH_LOOKUP_LIMIT }, (_, i) => `f${i}`));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it(`${BATCH_LOOKUP_LIMIT + 1} formas se reparten en dos lotes`, async () => {
    const sizes: number[] = [];
    const spy = mockFetch((forms) => {
      sizes.push(forms.length);
      return { entries: Object.fromEntries(forms.map((f) => [f, []])) };
    });
    vi.stubGlobal("fetch", spy);
    const forms = Array.from({ length: BATCH_LOOKUP_LIMIT + 1 }, (_, i) => `f${i}`);
    const result = await batchLookup(forms);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(sizes).toEqual([BATCH_LOOKUP_LIMIT, 1]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(result.entries)).toHaveLength(BATCH_LOOKUP_LIMIT + 1);
  });

  it("un lote fallido invalida el análisis completo", async () => {
    let call = 0;
    const spy = vi.fn(async (_url: unknown, init?: { body?: string }) => {
      call += 1;
      if (call === 2)
        return new Response(JSON.stringify({ error: "lote caído" }), { status: 500 });
      const forms = JSON.parse(init?.body ?? "{}").forms ?? [];
      return new Response(
        JSON.stringify({ entries: Object.fromEntries(forms.map((f: string) => [f, []])) }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", spy);
    const forms = Array.from({ length: BATCH_LOOKUP_LIMIT + 5 }, (_, i) => `f${i}`);
    const result = await batchLookup(forms);
    expect(result.ok).toBe(false);
    // Las formas servidas por el primer lote no se clasifican a medias.
    expect(result.entries).toEqual({});
  });

  it("sin conexión devuelve fallo explícito", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("down"))));
    const result = await batchLookup(["casa"]);
    expect(result).toEqual({
      ok: false,
      error: "Sin conexión con el catálogo.",
      entries: {},
    });
  });
});

describe("referencias de acepción", () => {
  // entryId es int8 > 2^53: debe llegar al servidor como string de
  // dígitos intacto, nunca truncado por un Number intermedio.
  it("reportSense envía el entryId como string de dígitos", async () => {
    const spy = vi.fn<(url: unknown, init?: { body?: string }) => Promise<Response>>(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", spy);
    const result = await reportSense("1234567890123456789", 2);
    expect(result.ok).toBe(true);
    const body = JSON.parse(String(spy.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({ entryId: "1234567890123456789", senseOrder: 2 });
  });

  it("fetchItems conserva el entryId string en los refs", async () => {
    const spy = vi.fn<(url: unknown, init?: { body?: string }) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", spy);
    await fetchItems([{ entryId: "1234567890123456789", senseOrder: 3 }]);
    const body = JSON.parse(String(spy.mock.calls[0]?.[1]?.body));
    expect(body.refs).toEqual([{ entryId: "1234567890123456789", senseOrder: 3 }]);
  });
});

describe("lexicon language learning and AI endpoints", () => {
  it("lookupWord devuelve definición editorial de respaldo para palabras del banco de calibración en inglés", async () => {
    // 404 del catálogo
    const spy = vi.fn(async () => new Response(JSON.stringify({ error: "no encontrado" }), { status: 404 }));
    vi.stubGlobal("fetch", spy);

    const result = await lookupWord("wander", "en");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.found).toBe(true);
      expect(result.entries[0]?.lemma).toBe("wander");
      expect(result.entries[0]?.senses[0]?.definition.toLowerCase()).toContain("vagar");
    }
  });

  it("enrichWord envía nativeLanguage en el cuerpo de la petición", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const spy = vi.fn(async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? "{}");
      return new Response(JSON.stringify({ entries: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", spy);

    await enrichWord("wander", "en", "He wandered around.", undefined, "es");
    expect(capturedBody).toMatchObject({
      form: "wander",
      language: "en",
      context: "He wandered around.",
      nativeLanguage: "es",
    });
  });

  it("explainInContext envía nativeLanguage en el cuerpo de la petición", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const spy = vi.fn(async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? "{}");
      return new Response(JSON.stringify({ explanation: "Significa caminar sin rumbo." }), { status: 200 });
    });
    vi.stubGlobal("fetch", spy);

    const result = await explainInContext("wander", "en", "He wandered.", undefined, "es");
    expect(result.ok).toBe(true);
    expect(capturedBody).toMatchObject({
      form: "wander",
      language: "en",
      context: "He wandered.",
      nativeLanguage: "es",
    });
  });

  it("verifySentence envía language y nativeLanguage en el cuerpo y expone naturalVersion", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const spy = vi.fn(async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? "{}");
      return new Response(
        JSON.stringify({
          correct: true,
          feedback: "¡Bien hecho!",
          naturalVersion: "I wandered through the quiet woods.",
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", spy);

    const result = await verifySentence("wander", "vagar", "I wander in the woods.", undefined, "en", "es");
    expect(result).toEqual({
      ok: true,
      correct: true,
      feedback: "¡Bien hecho!",
      naturalVersion: "I wandered through the quiet woods.",
    });
    expect(capturedBody).toMatchObject({
      form: "wander",
      meaning: "vagar",
      sentence: "I wander in the woods.",
      language: "en",
      nativeLanguage: "es",
    });
  });
});

describe("verifySentence · plan", () => {
  it("402 LECTA_PLUS_REQUIRED devuelve planRequired (sin error crudo)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ code: "LECTA_PLUS_REQUIRED", error: "Lecta+" }), { status: 402 }),
      ),
    );
    const result = await verifySentence("wander", "vagar", "I wander.", undefined, "en", "es");
    expect(result).toMatchObject({ ok: false, planRequired: true });
  });

  it("otro error no marca planRequired", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 })));
    const result = await verifySentence("wander", "vagar", "I wander.", undefined, "en", "es");
    expect(result).toEqual({ ok: false, error: "boom" });
  });
});

describe("reportShownSense", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const lookupBody = {
    found: true,
    entries: [
      {
        entryId: "9007199254740993",
        lemma: "casa",
        senses: [
          { definition: "Edificio.", senseOrder: 1 },
          { definition: "Familia  o linaje.", senseOrder: 2 },
        ],
      },
    ],
  };

  it("con ids del servidor reporta directo, sin lookup", async () => {
    const spy = vi.fn(async () => json({ ok: true }));
    vi.stubGlobal("fetch", spy);
    const res = await reportShownSense({ form: "casa", lang: "es", entryId: "7", senseOrder: 2 }, "x");
    expect(res).toEqual({ ok: true });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse((spy.mock.calls[0] as unknown[])[1] ? ((spy.mock.calls[0] as unknown[])[1] as { body: string }).body : "{}")).toEqual({ entryId: "7", senseOrder: 2 });
  });

  it("sin ids busca por red la acepción con la misma definición", async () => {
    const spy = vi.fn(async (url: unknown) =>
      String(url).includes("/api/lexicon/lookup") ? json(lookupBody) : json({ ok: true }),
    );
    vi.stubGlobal("fetch", spy);
    const res = await reportShownSense({ form: "casa", lang: "es" }, "familia o linaje.");
    expect(res).toEqual({ ok: true });
    const post = spy.mock.calls.find((c) => String((c as unknown[])[0]).includes("/report")) as unknown[];
    expect(JSON.parse((post[1] as { body: string }).body)).toEqual({
      entryId: "9007199254740993",
      senseOrder: 2,
    });
  });

  it("sin coincidencia o con 404 da aviso amable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(lookupBody)));
    expect(await reportShownSense({ form: "casa", lang: "es" }, "otra cosa")).toEqual({
      ok: false,
      error: "No pudimos reportarla ahora.",
    });
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "nada" }, 404)));
    expect(await reportShownSense({ form: "casa", lang: "es" }, "Edificio.")).toEqual({
      ok: false,
      error: "No pudimos reportarla ahora.",
    });
  });
});
