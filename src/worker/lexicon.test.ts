import { describe, expect, it, vi } from "vitest";
import {
  findEntriesForFormsSlim,
  insertEnrichment,
  pendingEnrichmentJobs,
  sampleForCalibration,
  type LexiconEntryView,
} from "./lexicon";
import {
  CALIBRATION_BANK_EN,
  CALIBRATION_BANK_LEARNER,
  CALIBRATION_BANK_NATIVE,
  CALIBRATION_PER_BAND,
  calibrationBandsFor,
  calibrationBankFor,
  type CalibrationProfile,
} from "../shared/calibration-bank";

const entry = (over: Partial<LexiconEntryView>): LexiconEntryView => ({
  entryId: null,
  lemma: "lema",
  pos: null,
  freqRank: null,
  zipf: null,
  senses: [],
  ...over,
});

const sense = { definition: "Definición útil.", example: null, senseOrder: 1 };

describe("pendingEnrichmentJobs", () => {
  it("omite formas cubiertas por una acepción no vacía", () => {
    const jobs = pendingEnrichmentJobs(
      ["casa", "fantasma"],
      {
        casa: [entry({ entryId: "1", lemma: "casa", senses: [sense] })],
      },
    );
    expect(jobs).toEqual([{ form: "fantasma", entryId: null }]);
  });

  it("una entrada sin acepciones sigue pendiente", () => {
    const jobs = pendingEnrichmentJobs(
      ["abajo"],
      { abajo: [entry({ entryId: "3", lemma: "abajar" })] },
    );
    expect(jobs).toEqual([{ form: "abajo", entryId: "3" }]);
  });

  it("deduplica varias formas que apuntan a la misma entrada", () => {
    const shared = entry({ entryId: "7", lemma: "perenne" });
    const jobs = pendingEnrichmentJobs(
      ["perenne", "perennes", "fantasma", "PERENNE"],
      {
        perenne: [shared],
        perennes: [shared],
      },
    );
    expect(jobs).toEqual([
      { form: "perenne", entryId: "7" },
      { form: "fantasma", entryId: null },
    ]);
  });

  it("no confunde una definición vacía con cobertura", () => {
    const jobs = pendingEnrichmentJobs(
      ["vacia"],
      { vacia: [entry({ senses: [{ definition: "  ", example: null, senseOrder: 1 }] })] },
    );
    expect(jobs).toEqual([{ form: "vacia", entryId: null }]);
  });
});

describe("insertEnrichment", () => {
  it("vincula la forma consultada aunque el modelo devuelva otro lema", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const client = {
      async query(sql: string, params: unknown[] = []) {
        calls.push({ sql, params });
        if (sql.includes("FROM") && sql.includes("lexicon_entries"))
          return { rows: [] };
        if (sql.includes("INSERT INTO") && sql.includes("lexicon_entries"))
          return { rows: [{ id: "42" }] };
        return { rows: [] };
      },
    };

    await insertEnrichment(
      client as never,
      "es",
      {
        lemma: "adusto",
        pos: "adjetivo",
        freqRank: null,
        forms: ["adusto", "adustos"],
        senses: [{ definition: "Severo o seco.", example: "Un semblante adusto." }],
      },
      "adusta",
    );

    // El insert de formas es por lote (unnest): params[1] lleva todas las
    // formas vinculadas en una sola llamada.
    const formInserts = calls.filter(
      ({ sql }) => sql.includes("INSERT INTO") && sql.includes("lexicon_forms"),
    );
    expect(formInserts).toHaveLength(1);
    expect(formInserts[0].params[1]).toEqual(
      expect.arrayContaining(["adusta", "adusto", "adustos"]),
    );
    const senseInserts = calls.filter(
      ({ sql }) => sql.includes("INSERT INTO") && sql.includes("lexicon_senses"),
    );
    expect(senseInserts).toHaveLength(1);
    expect(senseInserts[0].params[1]).toEqual([1]);
    expect(senseInserts[0].params[2]).toEqual(["Severo o seco."]);
    expect(senseInserts[0].params[3]).toEqual(["Un semblante adusto."]);
  });
});

describe("sampleForCalibration", () => {
  // zipf dentro de la banda declarada de cada lema del banco según perfil.
  const zipfInBand = (lemma: string, profile: CalibrationProfile = "native") => {
    const bank = calibrationBankFor(profile);
    const bands = calibrationBandsFor(profile);
    const band = bank.findIndex((list) => list.includes(lemma));
    if (band < 0) throw new Error(`${lemma} no está en el banco (${profile})`);
    const [min, max] = bands[band];
    return Number(((min + max) / 2).toFixed(2));
  };
  const row = (
    lemma: string,
    over: Record<string, unknown> = {},
    profile: CalibrationProfile = "native",
  ) => ({
    id: "1",
    lemma,
    pos: null,
    zipf: zipfInBand(lemma, profile),
    definition: `definición de ${lemma}`,
    def_count: 1,
    ...over,
  });
  const clientWith = (rows: Record<string, unknown>[]) =>
    ({ query: async () => ({ rows }) }) as never;

  it("sin definición, sin medición o fuera de banda no entra", async () => {
    const words = await sampleForCalibration(
      clientWith([
        row("subyugar"),
        row("zancada", { zipf: 3.9 }), // medido fuera de su banda [2.3, 2.6)
        row("hibernar", { zipf: null }),
        row("altivez", { definition: null }),
      ]),
      "es",
      "native",
    );
    expect(words.map((w) => w.lemma)).toEqual(["subyugar"]);
    expect(words[0].definition).toBe("definición de subyugar");
  });

  it("una banda corta da menos sin rellenar de otras", async () => {
    // Toda la muestra disponible es un solo lema elegible.
    const words = await sampleForCalibration(
      clientWith([row("purpúreo")]),
      "es",
      "native",
    );
    expect(words).toHaveLength(1);
  });

  it("con el banco nativo completo la muestra queda en 18 (3 por banda)", async () => {
    const rows = CALIBRATION_BANK_NATIVE.flatMap((lemmas) =>
      lemmas.map((lemma) => row(lemma, {}, "native")),
    );
    const words = await sampleForCalibration(clientWith(rows), "es", "native");
    expect(words).toHaveLength(CALIBRATION_BANK_NATIVE.length * CALIBRATION_PER_BAND);
    // Reparte parejo: no hay banda con más de lo suyo.
    const inBand = (lemma: string) =>
      CALIBRATION_BANK_NATIVE.findIndex((list) => list.includes(lemma));
    for (let band = 0; band < CALIBRATION_BANK_NATIVE.length; band++) {
      expect(
        words.filter((w) => inBand(w.lemma) === band).length,
      ).toBeLessThanOrEqual(CALIBRATION_PER_BAND);
    }
  });

  it("con el banco aprendiz completo la muestra queda en 18 (3 por banda)", async () => {
    const rows = CALIBRATION_BANK_LEARNER.flatMap((lemmas) =>
      lemmas.map((lemma) => row(lemma, {}, "learner")),
    );
    const words = await sampleForCalibration(clientWith(rows), "es", "learner");
    expect(words).toHaveLength(CALIBRATION_BANK_LEARNER.length * CALIBRATION_PER_BAND);
    const inBand = (lemma: string) =>
      CALIBRATION_BANK_LEARNER.findIndex((list) => list.includes(lemma));
    for (let band = 0; band < CALIBRATION_BANK_LEARNER.length; band++) {
      expect(
        words.filter((w) => inBand(w.lemma) === band).length,
      ).toBeLessThanOrEqual(CALIBRATION_PER_BAND);
    }
  });

  it("a empate de acepciones el homónimo decide por id, no por orden de SQL", async () => {
    // Dos fichas de «cuarto» en banco aprendiz con el mismo def_count:
    // gana la de menor id, lleguen en el orden que lleguen.
    const a = row("cuarto", { id: "900", def_count: 3, definition: "habitación" }, "learner");
    const b = row("cuarto", { id: "12", def_count: 3, definition: "cuarta parte" }, "learner");
    for (const rows of [
      [a, b],
      [b, a],
    ]) {
      const words = await sampleForCalibration(clientWith(rows), "es", "learner");
      expect(words).toHaveLength(1);
      expect(words[0].definition).toBe("cuarta parte");
    }
    // Y con más acepciones sí gana la ficha dominante.
    const words = await sampleForCalibration(
      clientWith([
        row("cuarto", { id: "900", def_count: 5, definition: "habitación" }, "learner"),
        b,
      ]),
      "es",
      "learner",
    );
    expect(words[0].definition).toBe("habitación");
  });

  it("devuelve muestra completa de 18 lemas para inglés", async () => {
    const words = await sampleForCalibration(clientWith([]), "en");
    expect(words).toHaveLength(CALIBRATION_BANK_EN.length * CALIBRATION_PER_BAND);
    for (const w of words) {
      expect(typeof w.definition).toBe("string");
      expect(w.definition!.length).toBeGreaterThan(0);
    }
  });
});


describe("findEntriesForFormsSlim", () => {
  const slimRow = (form: string, lemma: string, over: Record<string, unknown> = {}) => ({
    queried_form: form,
    entry_id: `id-${lemma}`,
    lemma,
    pos: "sustantivo",
    freq_rank: 10,
    zipf: "5.5",
    ipa: null,
    ...over,
  });

  it("consulta sin lexicon_senses y devuelve entradas sin acepciones", async () => {
    const query = vi.fn(async () => ({
      rows: [slimRow("casas", "casa"), slimRow("casas", "casar", { pos: "verbo" })],
    }));
    const result = await findEntriesForFormsSlim({ query } as never, "es", [" Casas ", "CASAS"]);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).not.toContain("lexicon_senses");
    expect(sql).not.toMatch(/definition|example|sense_order/);
    expect(params).toEqual(["es", ["casas"]]);
    expect(result.casas.map((e) => e.lemma)).toEqual(["casa", "casar"]);
    expect(result.casas.every((e) => e.senses.length === 0)).toBe(true);
    expect(result.casas[0].zipf).toBe(5.5);
  });

  it("respeta el tope de 2000 formas y no cachea entre llamadas", async () => {
    const query = vi.fn(async () => ({ rows: [slimRow("f0", "f")] }));
    const forms = Array.from({ length: 2500 }, (_, i) => `f${i}`);
    await findEntriesForFormsSlim({ query } as never, "es", forms);
    await findEntriesForFormsSlim({ query } as never, "es", forms);
    const [, params] = query.mock.calls[0] as unknown as [string, string[][]];
    expect(params[1]).toHaveLength(2000);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("sin formas no consulta", async () => {
    const query = vi.fn();
    expect(await findEntriesForFormsSlim({ query } as never, "es", ["  ", ""])).toEqual({});
    expect(query).not.toHaveBeenCalled();
  });
});
