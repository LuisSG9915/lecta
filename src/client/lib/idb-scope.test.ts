// @vitest-environment jsdom
// Pruebas del aislamiento de cuenta: generación de contexto,
// migración anónimo→cuenta y escrituras tardías que aterrizan en la
// base dueña. IndexedDB se simula con un Map por base; `openDB` se
// sustituye pero el resto del módulo corre de verdad.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyCard } from "ts-fsrs";
import type { SavedWord } from "./idb";

const KEY_PATHS: Record<string, string> = {
  books: "hash",
  positions: "bookHash",
  savedWords: "key",
  annotations: "key",
  activity: "id",
  reviews: "id",
  knowledge: "key",
  readingEvents: "id",
  bookOps: "id",
  companionEvents: "id",
  companionReceipts: "id",
  lexiconCache: "key",
};

class FakeDb {
  stores = new Map<string, Map<unknown, unknown>>();
  closed = false;

  private storeFor(name: string) {
    let store = this.stores.get(name);
    if (!store) {
      store = new Map();
      this.stores.set(name, store);
    }
    return store;
  }

  get(name: string, key: unknown) {
    return Promise.resolve(this.storeFor(name).get(key));
  }

  getAll(name: string) {
    return Promise.resolve([...this.storeFor(name).values()]);
  }

  getAllKeys(name: string) {
    return Promise.resolve([...this.storeFor(name).keys()]);
  }

  put(name: string, value: unknown, key?: unknown) {
    const k = key ?? (value as Record<string, unknown>)[KEY_PATHS[name]];
    this.storeFor(name).set(k, value);
    return Promise.resolve(k);
  }

  delete(name: string, key: unknown) {
    this.storeFor(name).delete(key);
    return Promise.resolve();
  }

  // Transacción simulada: las escrituras quedan en espera hasta
  // `done`; `abort` las descarta, como IDB real. Un valor con
  // `fail: true` rechaza el put — fuerza el fallo a mitad de lote.
  transaction() {
    const pending: (() => void)[] = [];
    let aborted = false;
    return {
      objectStore: (name: string) => ({
        get: (key: unknown) => this.get(name, key),
        // Como IDB real dentro de una transacción… salvo que este mock
        // solo lee lo ya confirmado: los puts quedan pendientes hasta
        // `done`, así que el código probado no puede apoyarse en leer
        // lo que él mismo acaba de encolar.
        getAll: () => this.getAll(name),
        getAllKeys: () => this.getAllKeys(name),
        put: (value: unknown, key?: unknown) => {
          if (aborted) return Promise.reject(new Error("tx abortada"));
          if ((value as { fail?: boolean } | null)?.fail === true)
            return Promise.reject(new Error("fallo simulado"));
          pending.push(() => {
            void this.put(name, value, key);
          });
          return Promise.resolve(
            key ?? (value as Record<string, unknown>)[KEY_PATHS[name]],
          );
        },
        delete: (key: unknown) => {
          pending.push(() => this.delete(name, key));
          return Promise.resolve();
        },
        clear: () => {
          pending.push(() => this.storeFor(name).clear());
          return Promise.resolve();
        },
      }),
      abort() {
        aborted = true;
        pending.length = 0;
      },
      get done() {
        if (!aborted) pending.forEach((run) => run());
        return Promise.resolve();
      },
    };
  }

  close() {
    this.closed = true;
  }
}

// Un «disco» de IndexedDB por nombre: sobrevive a los reseteos de
// módulo así como la base real sobrevive al cambio de sesión.
const disk = new Map<string, FakeDb>();
const dbFor = (name: string) => {
  let db = disk.get(name);
  if (!db) {
    db = new FakeDb();
    disk.set(name, db);
  }
  return db;
};

vi.mock("idb", () => ({
  openDB: vi.fn(async (name: string) => dbFor(name)),
}));

const freshIdb = async () => {
  vi.resetModules();
  return import("./idb");
};

const word = (form: string, over: Record<string, unknown> = {}) => ({
  key: `es:${form}`,
  form,
  language: "es",
  savedAt: 1,
  updatedAt: 1,
  ...over,
});

const kRow = (lemma: string, over: Record<string, unknown> = {}) => ({
  language: "es",
  lemma,
  known: true,
  source: "inferred",
  ...over,
});

beforeEach(() => {
  disk.clear();
});

describe("contexto de cuenta", () => {
  it("la generación sube en cada transición y los contextos viejos vencen", async () => {
    const idb = await freshIdb();
    const anon = idb.captureDbScope();
    expect(anon).toEqual({ userId: null, generation: 0 });
    expect(idb.isDbScopeActive(anon)).toBe(true);

    await idb.setDbUser("u1");
    const u1 = idb.captureDbScope();
    expect(u1).toEqual({ userId: "u1", generation: 1 });
    expect(idb.isDbScopeActive(anon)).toBe(false);
    expect(idb.isDbScopeActive(u1)).toBe(true);

    await idb.setDbUser("u2");
    // A→B→A no reviva un contexto viejo de la misma cuenta.
    await idb.setDbUser("u1");
    expect(idb.isDbScopeActive(u1)).toBe(false);
    expect(idb.captureDbScope()).toEqual({ userId: "u1", generation: 3 });
  });

  it("setDbUser serializa transiciones concurrentes", async () => {
    const idb = await freshIdb();
    await Promise.all([idb.setDbUser("u1"), idb.setDbUser("u2")]);
    expect(idb.getActiveUserId()).toBe("u2");
    expect(idb.captureDbScope().generation).toBe(2);
  });
});

describe("migración anónimo→cuenta", () => {
  it("traslada los datos y limpia el espacio anónimo", async () => {
    const idb = await freshIdb();
    await idb.putSavedWord(word("perenne"));
    await idb.saveBook({
      hash: "h1",
      name: "libro.epub",
      data: new Blob(),
      addedAt: 1,
    });
    await idb.saveSessionValue(
      "preparation:v1:h1:cap1",
      JSON.stringify({ updatedAt: 5, answers: {} }),
    );
    await idb.saveSessionValue("vocabLastSyncAt", "123");

    await idb.setDbUser("u1");

    const target = dbFor("lecta:u:u1");
    const anon = dbFor("lecta");
    expect(target.stores.get("savedWords")?.get("es:perenne")).toMatchObject({
      form: "perenne",
    });
    expect(target.stores.get("books")?.get("h1")).toMatchObject({ hash: "h1" });
    // La clave del ciclo del lector migra; los marcadores de sync no.
    expect(target.stores.get("session")?.has("preparation:v1:h1:cap1")).toBe(
      true,
    );
    expect(target.stores.get("session")?.has("vocabLastSyncAt")).toBe(false);
    // El anónimo quedó limpio: otra persona no recibe lo anterior.
    for (const store of anon.stores.values()) expect(store.size).toBe(0);
  });

  it("el borrador de calibración migra; el de la cuenta no se pisa", async () => {
    const draft = JSON.stringify({ v: 2, answers: { x: "known" }, step: 0 });
    const idb = await freshIdb();
    await idb.saveSessionValue("calibrationDraft", draft);
    await idb.setDbUser("u1");
    expect(
      dbFor("lecta:u:u1").stores.get("session")?.get("calibrationDraft"),
    ).toBe(draft);

    // La cuenta ya tiene su propio borrador: sin updatedAt en ambos,
    // el de la cuenta gana siempre — lo anónimo jamás lo pisa.
    const idb2 = await freshIdb();
    const accountDraft = JSON.stringify({ v: 2, answers: { y: "unknown" }, step: 1 });
    dbFor("lecta:u:u2").stores.set(
      "session",
      new Map([["calibrationDraft", accountDraft]]),
    );
    await idb2.saveSessionValue(
      "calibrationDraft",
      JSON.stringify({ v: 2, answers: { z: "known" }, step: 0 }),
    );
    await idb2.setDbUser("u2");
    expect(
      dbFor("lecta:u:u2").stores.get("session")?.get("calibrationDraft"),
    ).toBe(accountDraft);
  });

  it("la meta semanal migra y la de la cuenta con updatedAt mayor gana", async () => {
    const idb = await freshIdb();
    await idb.saveSessionValue(
      "readingGoal:v1",
      JSON.stringify({ version: 1, daysPerWeek: 3, updatedAt: 100 }),
    );
    await idb.setDbUser("u1");
    expect(
      dbFor("lecta:u:u1").stores.get("session")?.get("readingGoal:v1"),
    ).toContain('"daysPerWeek":3');

    // La cuenta ya tiene una meta más nueva: el arbitraje por
    // updatedAt conserva la suya, no la del invitado.
    const idb2 = await freshIdb();
    const accountGoal = JSON.stringify({
      version: 1,
      daysPerWeek: 5,
      updatedAt: 200,
    });
    dbFor("lecta:u:u2").stores.set(
      "session",
      new Map([["readingGoal:v1", accountGoal]]),
    );
    await idb2.saveSessionValue(
      "readingGoal:v1",
      JSON.stringify({ version: 1, daysPerWeek: 2, updatedAt: 50 }),
    );
    await idb2.setDbUser("u2");
    expect(
      dbFor("lecta:u:u2").stores.get("session")?.get("readingGoal:v1"),
    ).toBe(accountGoal);
  });

  it("las respuestas de capítulo migran una a una y la cuenta conserva la más reciente", async () => {
    const idb = await freshIdb();
    await idb.saveSessionValue(
      "chapterFollow:v1:b1:c1",
      JSON.stringify({ version: 1, level: "al-dia", updatedAt: 300 }),
    );
    await idb.saveSessionValue(
      "chapterFollow:v1:b1:c2",
      JSON.stringify({ version: 1, level: "perdido", updatedAt: 100 }),
    );
    const accountC2 = JSON.stringify({ version: 1, level: "mas-o-menos", updatedAt: 200 });
    const accountC3 = JSON.stringify({ version: 1, level: "al-dia", updatedAt: 50 });
    dbFor("lecta:u:u-follow").stores.set(
      "session",
      new Map([
        ["chapterFollow:v1:b1:c2", accountC2],
        ["chapterFollow:v1:b1:c3", accountC3],
      ]),
    );
    await idb.setDbUser("u-follow");
    const session = dbFor("lecta:u:u-follow").stores.get("session");
    expect(session?.get("chapterFollow:v1:b1:c1")).toContain('"level":"al-dia"');
    expect(session?.get("chapterFollow:v1:b1:c2")).toBe(accountC2);
    expect(session?.get("chapterFollow:v1:b1:c3")).toBe(accountC3);
  });

  it("el registro de exposición de Aprender migra con la cuenta", async () => {
    const idb = await freshIdb();
    const exposure = JSON.stringify({
      version: 1,
      seen: { "es:casa": { at: 1, verdict: "learn" } },
      updatedAt: 100,
    });
    await idb.saveSessionValue("learnExposure:v1", exposure);
    await idb.setDbUser("u1");
    expect(
      dbFor("lecta:u:u1").stores.get("session")?.get("learnExposure:v1"),
    ).toBe(exposure);
  });

  it("la fila de la cuenta con updatedAt mayor no se pisa con lo anónimo", async () => {
    // La cuenta ya tenía una versión más nueva de la misma palabra.
    dbFor("lecta:u:u1").stores.set(
      "savedWords",
      new Map([["es:perenne", word("perenne", { updatedAt: 50 })]]),
    );
    const idb = await freshIdb();
    await idb.putSavedWord(word("perenne", { updatedAt: 10 }));

    await idb.setDbUser("u1");

    expect(
      dbFor("lecta:u:u1").stores.get("savedWords")?.get("es:perenne"),
    ).toMatchObject({ updatedAt: 50 });
  });
});

describe("arbitraje convergente de conocimiento", () => {
  it("una inferencia con sello más nuevo no pisa una respuesta explícita", async () => {
    const idb = await freshIdb();
    await idb.saveKnowledge(
      kRow("perenne", { source: "declared", updatedAt: 100 }),
    );
    await idb.saveKnowledge(
      kRow("perenne", { source: "inferred", known: false, updatedAt: 200 }),
    );
    const row = (await idb.listAllKnowledge())[0];
    expect(row).toMatchObject({
      source: "declared",
      known: true,
      updatedAt: 100,
    });
  });

  it("una lápida explícita no se reviva con una inferencia posterior", async () => {
    const idb = await freshIdb();
    await idb.putKnowledge({
      key: "es:perenne",
      language: "es",
      lemma: "perenne",
      known: true,
      source: "declared",
      updatedAt: 300,
      deleted: true,
    });
    await idb.saveKnowledge(
      kRow("perenne", { source: "inferred", updatedAt: 400 }),
    );
    const row = (await idb.listAllKnowledge())[0];
    expect(row.deleted).toBe(true);
    expect(row.updatedAt).toBe(300);
  });

  it("una respuesta explícita posterior sí revive una lápida", async () => {
    const idb = await freshIdb();
    await idb.putKnowledge({
      key: "es:perenne",
      language: "es",
      lemma: "perenne",
      known: true,
      source: "inferred",
      updatedAt: 300,
      deleted: true,
    });
    await idb.saveKnowledge(
      kRow("perenne", { source: "declared", updatedAt: 400 }),
    );
    const row = (await idb.listAllKnowledge())[0];
    expect(row.deleted).toBeFalsy();
    expect(row.source).toBe("declared");
  });

  it("la exposición pasiva no revive una lápida ni mueve su sello", async () => {
    const idb = await freshIdb();
    await idb.saveKnowledge(
      kRow("perenne", { source: "declared", known: true }),
    );
    const tombstone = await idb.removeKnowledge(
      idb.knowledgeKey("es", "perenne"),
    );
    expect(tombstone?.deleted).toBe(true);

    await idb.recordPassiveExposure("es", "perenne");

    const row = (await idb.listAllKnowledge())[0];
    expect(row.deleted).toBe(true);
    expect(row.updatedAt).toBe(tombstone?.updatedAt);
    expect(row.passiveSeenCount).toBeUndefined();
  });

  it("la exposición pasiva es métrica: no crea filas ni cambia el estado de una existente", async () => {
    const idb = await freshIdb();
    expect(await idb.recordPassiveExposure("es", "nueva")).toBeNull();
    expect(await idb.listAllKnowledge()).toHaveLength(0);

    await idb.saveKnowledge(kRow("perenne", { known: false, source: "declared", updatedAt: 100 }));
    for (let i = 0; i < 3; i++) await idb.recordPassiveExposure("es", "perenne");
    const row = (await idb.listAllKnowledge())[0];
    expect(row.passiveSeenCount).toBe(3);
    expect(row.known).toBe(false);
    expect(row.status).toBeUndefined();
    expect(row.source).toBe("declared");
  });

  it("la escritura redundante (misma fuerza y veredicto) no mueve el sello", async () => {
    const idb = await freshIdb();
    await idb.saveKnowledge(
      kRow("perenne", { source: "declared", updatedAt: 100 }),
    );
    await idb.saveKnowledge(
      kRow("perenne", { source: "calibration", updatedAt: 200 }),
    );
    const row = (await idb.listAllKnowledge())[0];
    expect(row.updatedAt).toBe(100);
  });
});

describe("escrituras con contexto vencido", () => {
  it("una escritura anónima tardía aterriza en la cuenta heredera", async () => {
    const idb = await freshIdb();
    const staleAnon = idb.captureDbScope();
    await idb.setDbUser("u1");

    // El guardado empezó como invitado y termina ya dentro de sesión:
    // pertenece a la cuenta que absorbió lo anónimo, no al espacio
    // limpiado ni (peor) a otra base.
    await idb.putSavedWord(word("tardia"), staleAnon);

    expect(
      dbFor("lecta:u:u1").stores.get("savedWords")?.has("es:tardia"),
    ).toBe(true);
    expect(
      dbFor("lecta").stores.get("savedWords")?.has("es:tardia") ?? false,
    ).toBe(false);
  });

  it("una escritura de la cuenta A durante A→B aterriza en A, jamás en B", async () => {
    const idb = await freshIdb();
    await idb.setDbUser("u1");
    const scopeU1 = idb.captureDbScope();
    await idb.setDbUser("u2");

    await idb.putSavedWord(word("de-u1"), scopeU1);

    expect(
      dbFor("lecta:u:u1").stores.get("savedWords")?.has("es:de-u1"),
    ).toBe(true);
    expect(
      dbFor("lecta:u:u2").stores.get("savedWords")?.has("es:de-u1") ?? false,
    ).toBe(false);
  });
});

describe("aislamiento del juego", () => {
  const meta = (id: string, at = 1_000) => ({
    id,
    at,
    dayKey: "2025-06-10",
  });

  it("un premio encolado bajo un contexto vencido no toca la cuenta nueva", async () => {
    const idb = await freshIdb();
    const game = await import("./game");
    await idb.setDbUser("u1");
    const scopeU1 = idb.captureDbScope();

    // El premio nace bajo u1; antes de que la cola lo escriba la
    // sesión ya es u2 — aborta sin aterrizar en ninguna base ajena.
    await idb.setDbUser("u2");
    await game.award({ kind: "read", ms: 60_000 }, scopeU1, meta("read:i1"));

    expect(
      dbFor("lecta:u:u2").stores.get("companionEvents")?.size ?? 0,
    ).toBe(0);
    expect(
      dbFor("lecta:u:u1").stores.get("companionEvents")?.size ?? 0,
    ).toBe(0);
  });

  it("premios de cuentas distintas quedan en bases distintas", async () => {
    const idb = await freshIdb();
    const game = await import("./game");
    await idb.setDbUser("u1");
    await game.award(
      { kind: "read", ms: 60_000 },
      idb.captureDbScope(),
      meta("read:u1"),
    );

    await idb.setDbUser("u2");
    game.resetGameCache();
    await game.award(
      { kind: "read", ms: 120_000 },
      idb.captureDbScope(),
      meta("read:u2"),
    );

    const u1Events = dbFor("lecta:u:u1").stores.get("companionEvents");
    const u2Events = dbFor("lecta:u:u2").stores.get("companionEvents");
    expect(u1Events?.has("read:u1")).toBe(true);
    expect(u2Events?.has("read:u2")).toBe(true);
    // Journals separados: el premio de cada cuenta no se mezcla.
    expect(u1Events?.has("read:u2") ?? false).toBe(false);
    expect(u2Events?.has("read:u1") ?? false).toBe(false);
  });
});

describe("migración de gameState v1", () => {
  const gameStateV1 = JSON.stringify({
    version: 1,
    xp: 42,
    stats: {
      minutes: 40,
      longestSessionMin: 20,
      consulted: 3,
      saved: 2,
      rareSaved: 0,
      reviews: 1,
      booksFinished: 0,
      streakDays: 2,
      lastDayKey: "2025-06-09",
    },
    achievements: { palabra_1: 1_700_000_000_000 },
    chests: [],
    finishedBooks: ["h1"],
    caredAt: 1_700_000_000_000,
  });

  it("crea el baseline y conserva el gameState original intacto", async () => {
    const idb = await freshIdb();
    dbFor("lecta").stores.set("session", new Map([["gameState", gameStateV1]]));

    const result = await idb.migrateGameStateV1(idb.captureDbScope());
    expect(result).toMatchObject({
      already: false,
      hadState: true,
      corrupt: false,
    });
    const originId = result.originId as string;
    expect(originId).toBeTruthy();

    const session = dbFor("lecta").stores.get("session")!;
    // El string original queda byte a byte como estaba.
    expect(session.get("gameState")).toBe(gameStateV1);
    const baselines = JSON.parse(
      session.get("companionBaselines:v1") as string,
    ) as Record<string, { originId: string; state: { xp: number } }>;
    expect(Object.keys(baselines)).toEqual([originId]);
    expect(baselines[originId].state.xp).toBe(42);
    const marker = JSON.parse(
      session.get("companionMigration:v1") as string,
    ) as { originId: string };
    expect(marker.originId).toBe(originId);

    // Segunda llamada: ya está sellado, no duplica nada.
    expect(await idb.migrateGameStateV1(idb.captureDbScope())).toEqual({
      already: true,
    });
    expect(Object.keys(baselines)).toHaveLength(1);
  });

  it("un gameState dañado se conserva y se sella con corrupt", async () => {
    const idb = await freshIdb();
    dbFor("lecta").stores.set(
      "session",
      new Map([["gameState", "{no es json"]]),
    );

    const result = await idb.migrateGameStateV1(idb.captureDbScope());
    expect(result).toMatchObject({
      already: false,
      hadState: true,
      corrupt: true,
    });

    const session = dbFor("lecta").stores.get("session")!;
    // Nada de reset silencioso: el valor dañado sigue ahí.
    expect(session.get("gameState")).toBe("{no es json");
    expect(session.has("companionBaselines:v1")).toBe(false);
    expect(session.has("companionMigration:v1")).toBe(true);
  });

  it("sin gameState también se sella, con originId null", async () => {
    const idb = await freshIdb();
    const result = await idb.migrateGameStateV1(idb.captureDbScope());
    expect(result).toMatchObject({
      already: false,
      originId: null,
      hadState: false,
      corrupt: false,
    });
  });

  it("al entrar sesión el compañero anónimo se copia antes de limpiar", async () => {
    const idb = await freshIdb();
    const game = await import("./game");
    const seed = dbFor("lecta");
    seed.stores.set("session", new Map([["gameState", gameStateV1]]));
    // Un premio anónimo: dispara el sellado y deja un evento en el
    // journal del invitado.
    await game.award(
      { kind: "read", ms: 60_000 },
      idb.captureDbScope(),
      { id: "read:anon", at: 1_000, dayKey: "2025-06-10" },
    );
    await idb.mergeCompanionReceipts(
      [{ id: "chest-open:level:1", at: 500 }],
      idb.captureDbScope(),
    );

    await idb.setDbUser("u1");

    const target = dbFor("lecta:u:u1");
    const session = target.stores.get("session")!;
    // El baseline sellado, el sello y el gameState original cruzan a
    // la cuenta; el journal y las recepciones copian por id.
    const baselines = JSON.parse(
      session.get("companionBaselines:v1") as string,
    ) as Record<string, { state: { xp: number } }>;
    expect(Object.values(baselines)[0].state.xp).toBe(42);
    expect(session.has("companionMigration:v1")).toBe(true);
    expect(session.get("gameState")).toBe(gameStateV1);
    expect(
      target.stores.get("companionEvents")?.has("read:anon"),
    ).toBe(true);
    expect(
      target.stores.get("companionReceipts")?.has("chest-open:level:1"),
    ).toBe(true);
    // Y la base anónima quedó limpia por completo.
    for (const store of seed.stores.values()) expect(store.size).toBe(0);
  });
});

describe("palabras guardadas y tarjetas FSRS", () => {
  // Tarjeta repasada (state=Review): su historial jamás se reinicia
  // por un guardado repetido ni por restaurar su lápida.
  const card = {
    due: new Date("2025-01-02T00:00:00Z"),
    stability: 3.5,
    difficulty: 5.1,
    elapsed_days: 2,
    scheduled_days: 3,
    learning_steps: 0,
    reps: 4,
    lapses: 1,
    state: 2,
    last_review: new Date("2025-01-01T00:00:00Z"),
  };

  const knowledge = {
    language: "es",
    lemma: "perennir",
    known: false,
    source: "saved" as const,
  };

  it("restaurar una lápida repasada conserva tarjeta, savedAt y acepción", async () => {
    const idb = await freshIdb();
    const seed = dbFor("lecta");
    seed.stores.set(
      "savedWords",
      new Map([
        [
          "es:perenne",
          word("perenne", {
            deleted: true,
            savedAt: 5,
            updatedAt: 7,
            card,
            lemma: "perennir",
            pos: "verbo",
            meaning: "que dura",
            senseEntryId: "9",
            senseOrder: 2,
            context: "frase original",
            bookHash: "h1",
          }),
        ],
      ]),
    );

    const { word: restored } = await idb.saveWordWithKnowledge({
      word: {
        form: "perenne",
        language: "es",
        lemma: "perennir-otro",
        meaning: "significado nuevo",
        context: "otra frase",
        bookHash: "h2",
      },
      knowledge,
    });

    expect(restored.card).toEqual(card);
    expect(restored.savedAt).toBe(5);
    // Los campos ya guardados ganan; solo se rellenarían huecos.
    expect(restored.meaning).toBe("que dura");
    expect(restored.senseEntryId).toBe("9");
    expect(restored.senseOrder).toBe(2);
    expect(restored.context).toBe("frase original");
    expect(restored.bookHash).toBe("h1");
    expect(restored.deleted).toBeUndefined();
    expect(restored.updatedAt).toBeGreaterThan(7);
    // Lo persistido es exactamente lo devuelto.
    expect(
      seed.stores.get("savedWords")?.get("es:perenne"),
    ).toEqual(restored);
  });

  it("guardar con significado programa el primer repaso para mañana; sin él queda pendiente", async () => {
    const idb = await freshIdb();
    dbFor("lecta");
    const { word: seen } = await idb.saveWordWithKnowledge({
      word: { form: "atisbo", language: "es", meaning: "vislumbre" },
      knowledge,
    });
    expect(seen.presentedAt).toBe(seen.savedAt);
    expect(new Date(seen.card!.due).getTime()).toBe(seen.savedAt + 86_400_000);
    expect(seen.card!.reps).toBe(0);
    const { word: blank } = await idb.saveWordWithKnowledge({
      word: { form: "sesgo", language: "es", meaning: " " },
      knowledge,
    });
    expect(blank.presentedAt).toBeUndefined();
    expect(blank.card).toBeUndefined();
  });

  it("guardar una palabra activa no reinicia su tarjeta ni su fecha", async () => {
    const idb = await freshIdb();
    const seed = dbFor("lecta");
    const active = word("perenne", {
      savedAt: 5,
      updatedAt: 7,
      card,
      meaning: "que dura",
    });
    seed.stores.set("savedWords", new Map([["es:perenne", active]]));

    const { word: result } = await idb.saveWordWithKnowledge({
      word: { form: "perenne", language: "es", meaning: "otra cosa" },
      knowledge,
    });

    // La fila vigente se devuelve tal cual: nada se reescribe.
    expect(result).toEqual(active);
    expect(seed.stores.get("savedWords")?.get("es:perenne")).toEqual(active);
  });

  it("fillSavedWordMeaning rellena huecos sin tocar tarjeta ni fechas", async () => {
    const idb = await freshIdb();
    const seed = dbFor("lecta");
    seed.stores.set(
      "savedWords",
      new Map([
        ["es:vacia", word("vacia", { savedAt: 5, updatedAt: 9, card })],
      ]),
    );

    const filled = await idb.fillSavedWordMeaning(
      "es:vacia",
      9,
      {
        meaning: "definición del catálogo",
        lemma: "vacir",
        pos: "verbo",
        senseEntryId: "4",
        senseOrder: 1,
      },
      idb.captureDbScope(),
    );

    expect(filled?.meaning).toBe("definición del catálogo");
    expect(filled?.card).toEqual(card);
    expect(filled?.savedAt).toBe(5);
    expect(filled?.updatedAt).toBeGreaterThan(9);
    expect(seed.stores.get("savedWords")?.get("es:vacia")).toEqual(filled);
  });

  it("fillSavedWordMeaning rellena un significado guardado como cadena vacía", async () => {
    const idb = await freshIdb();
    dbFor("lecta").stores.set(
      "savedWords",
      new Map([["es:vacia", word("vacia", { updatedAt: 9, meaning: "", pos: "" })]]),
    );
    const patch = { meaning: "definición", pos: "verbo" };
    const filled = await idb.fillSavedWordMeaning("es:vacia", 9, patch, idb.captureDbScope());
    expect(filled).toMatchObject(patch);
    // Ya completa: la segunda pasada no vuelve a escribir.
    expect(
      await idb.fillSavedWordMeaning("es:vacia", filled?.updatedAt, patch, idb.captureDbScope()),
    ).toBeNull();
  });

  it("fillSavedWordMeaning no escribe si la fila cambió, se borró o ya tiene significado", async () => {
    const idb = await freshIdb();
    const seed = dbFor("lecta");
    const rows = new Map([
      // Un repaso durante la consulta cambia updatedAt: el sello
      // esperado ya no coincide y el relleno aborta.
      ["es:repasada", word("repasada", { updatedAt: 50, card })],
      ["es:lapsus", word("lapsus", { updatedAt: 9, deleted: true })],
      [
        "es:conmigo",
        word("conmigo", { updatedAt: 9, meaning: "ya la tiene" }),
      ],
    ]);
    seed.stores.set("savedWords", rows);
    const snapshot = structuredClone(Object.fromEntries(rows));

    const patch = {
      meaning: "definición",
      lemma: "lema",
      pos: "verbo",
      senseEntryId: "1",
      senseOrder: 1,
    };
    // Sello viejo (9) pero la fila ya está en 50.
    expect(
      await idb.fillSavedWordMeaning("es:repasada", 9, patch, idb.captureDbScope()),
    ).toBeNull();
    // Lápida: el relleno jamás la revive.
    expect(
      await idb.fillSavedWordMeaning("es:lapsus", 9, patch, idb.captureDbScope()),
    ).toBeNull();
    // Ya con significado: nada que rellenar.
    expect(
      await idb.fillSavedWordMeaning("es:conmigo", 9, patch, idb.captureDbScope()),
    ).toBeNull();
    // Fila inexistente.
    expect(
      await idb.fillSavedWordMeaning("es:noexiste", 9, patch, idb.captureDbScope()),
    ).toBeNull();

    // Ninguna fila cambió: ni sello ni contenido.
    expect(
      Object.fromEntries(seed.stores.get("savedWords")!),
    ).toEqual(snapshot);
  });

  it("consolidar un ejercicio al cerrar capítulo: codifica la nueva, califica la vencida y no adelanta la no vencida", async () => {
    const idb = await freshIdb();
    vi.doMock("./reading-sync", () => ({
      pushReviewsToServer: vi.fn(),
    }));
    vi.doMock("./vocab", () => ({
      pushWordsToServer: vi.fn(),
    }));
    const { consolidateEpisodicWord } = await import("./reviews");
    const scope = idb.captureDbScope();
    const reviewsOf = () =>
      [...(dbFor("lecta").stores.get("reviews")?.values() ?? [])] as {
        kind: string;
        rating: string;
        form: string;
      }[];
    const item = { lemma: "quimera", surfaceForm: "quimera", lang: "es" };

    // Palabra nueva: el reto es codificación. Tarjeta sin calificar,
    // presentada y con su primera recuperación para mañana; sin repaso.
    const first = await consolidateEpisodicWord(
      { ...item, shortGloss: "Ilusión", chapterSentence: "Perseguía una quimera." },
      "book-1",
      scope,
    );
    expect(first?.form).toBe("quimera");
    expect(first?.card?.reps).toBe(0);
    expect(first?.presentedAt).toBeGreaterThan(0);
    expect(new Date(first!.card!.due).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
    expect(reviewsOf()).toHaveLength(0);

    // Ya vencida: acierto limpio a la primera sin pista = Good (gradúa a días).
    const due = { ...first!, card: { ...first!.card!, due: new Date(Date.now() - 1000) } };
    dbFor("lecta").stores.get("savedWords")!.set(due.key, due);
    const second = await consolidateEpisodicWord(item, "book-1", scope, { errorCount: 0, usedHint: false });
    expect(second?.card?.reps).toBe(1);
    expect(second?.card?.scheduled_days).toBeGreaterThanOrEqual(1);
    expect(reviewsOf().map((r) => r.rating)).toEqual(["good"]);
    expect(reviewsOf()[0].kind).toBe("context");

    // No vencida y acertada: no se adelanta el repaso.
    const third = await consolidateEpisodicWord(item, "book-1", scope);
    expect(third?.card?.reps).toBe(1);
    expect(reviewsOf()).toHaveLength(1);

    // No vencida pero fallada: el fallo sí llega a FSRS.
    const fourth = await consolidateEpisodicWord(item, "book-1", scope, { errorCount: 1 });
    expect(fourth?.card?.reps).toBe(2);
    expect(new Date(fourth!.card!.due).getTime()).toBeLessThan(Date.now() + 3600_000);
    expect(reviewsOf().map((r) => r.rating)).toEqual(["good", "again"]);
  });
});

describe("consolidateEpisodicWord: altas y lápidas", () => {
  const setup = async () => {
    const idb = await freshIdb();
    vi.doMock("./reading-sync", () => ({ pushReviewsToServer: vi.fn() }));
    vi.doMock("./vocab", () => ({ pushWordsToServer: vi.fn() }));
    const { consolidateEpisodicWord } = await import("./reviews");
    return { idb, consolidateEpisodicWord, scope: idb.captureDbScope() };
  };

  it("no revive una palabra quitada", async () => {
    const { consolidateEpisodicWord, scope } = await setup();
    dbFor("lecta").stores.set("savedWords", new Map([["es:brisa", word("brisa", { deleted: true })]]));
    const out = await consolidateEpisodicWord({ lemma: "brisa", lang: "es", source: "in-chapter-lookup" }, "b", scope);
    expect(out).toBeNull();
    expect((dbFor("lecta").stores.get("savedWords")!.get("es:brisa") as SavedWord).deleted).toBe(true);
  });

  it("otra flexión avanza la tarjeta guardada por lema y no crea otra", async () => {
    const { consolidateEpisodicWord, scope } = await setup();
    const due = { ...createEmptyCard(new Date(0)), reps: 2, stability: 3, state: 2 as const, due: new Date(0), last_review: new Date(0) };
    dbFor("lecta").stores.set(
      "savedWords",
      new Map([["es:corrió", word("corrió", { lemma: "correr", card: due, presentedAt: 1 })]]),
    );
    const out = await consolidateEpisodicWord(
      { lemma: "correr", surfaceForm: "corrieron", lang: "es", source: "notebook-reencounter" },
      "b",
      scope,
    );
    expect(out?.key).toBe("es:corrió");
    expect(out?.card?.reps).toBe(3);
    expect(dbFor("lecta").stores.get("savedWords")!.has("es:corrieron")).toBe(false);
  });

  it("no da de alta una palabra solo preparada ni una declarada conocida", async () => {
    const { idb, consolidateEpisodicWord, scope } = await setup();
    expect(
      await consolidateEpisodicWord({ lemma: "quimera", lang: "es", source: "pre-chapter-primed" }, "b", scope),
    ).toBeNull();
    await idb.saveKnowledge(kRow("ardid", { known: true, source: "declared", updatedAt: 1 }));
    expect(
      await consolidateEpisodicWord({ lemma: "ardid", lang: "es", source: "in-chapter-lookup" }, "b", scope),
    ).toBeNull();
    expect(dbFor("lecta").stores.get("savedWords")?.size ?? 0).toBe(0);
  });
});

describe("recordLookupLapse", () => {
  it("reconsultar una palabra repasada registra Again una vez al día y sin XP", async () => {
    const idb = await freshIdb();
    vi.doMock("./reading-sync", () => ({ pushReviewsToServer: vi.fn() }));
    vi.doMock("./vocab", () => ({ pushWordsToServer: vi.fn() }));
    const { recordLookupLapse } = await import("./reviews");
    const scope = idb.captureDbScope();
    const yesterday = new Date(Date.now() - 36 * 3600_000);
    const card = { ...createEmptyCard(yesterday), reps: 3, stability: 10, state: 2 as const, last_review: yesterday, due: new Date(Date.now() + 5 * 86400_000) };
    const saved = word("brisa", { card });
    dbFor("lecta").stores.set("savedWords", new Map([["es:brisa", saved]]));

    const first = await recordLookupLapse(saved, scope);
    expect(first?.card?.reps).toBe(4);
    expect(new Date(first!.card!.due).getTime()).toBeLessThan(Date.now() + 86400_000);
    const reviews = [...dbFor("lecta").stores.get("reviews")!.values()] as { rating: string }[];
    expect(reviews.map((r) => r.rating)).toEqual(["again"]);

    // Mismo día: no se castiga dos veces.
    expect(await recordLookupLapse(first!, scope)).toBeNull();
    // Palabra nunca repasada: nada.
    expect(await recordLookupLapse(word("nueva", { card: createEmptyCard() }), scope)).toBeNull();
  });
});

describe("saveCalibrationBatch", () => {
  const card = { reps: 2, stability: 30 } as never;

  it("escribe evidencia y restaura lápidas en una sola transacción", async () => {
    const idb = await freshIdb();
    const seed = dbFor("lecta");
    // Una lápida con repaso y una palabra activa que no debe tocarse.
    seed.stores.set(
      "savedWords",
      new Map([
        ["es:rara", word("rara", { deleted: true, card })],
        ["es:activa", word("activa", { updatedAt: 7 })],
      ]),
    );

    const out = await idb.saveCalibrationBatch(
      {
        knowledge: [
          { language: "es", lemma: "rara", known: false, source: "calibration" },
          { language: "es", lemma: "activa", known: false, source: "calibration" },
        ],
        words: [
          { form: "rara", lemma: "rara", language: "es", meaning: "poco común" },
          { form: "activa", lemma: "activa", language: "es" },
        ],
      },
      idb.captureDbScope(),
    );

    // La evidencia entró; la lápida se restauró conservando su tarjeta
    // y rellenando el significado; la activa no se reescribió.
    expect(out.knowledge).toHaveLength(2);
    expect(out.words).toHaveLength(1);
    const restored = seed.stores.get("savedWords")?.get("es:rara") as {
      deleted?: boolean;
      card?: unknown;
      meaning?: string;
    };
    expect(restored.deleted).toBeUndefined();
    expect(restored.card).toEqual(card);
    expect(restored.meaning).toBe("poco común");
    expect(
      seed.stores.get("savedWords")?.get("es:activa"),
    ).toMatchObject({ updatedAt: 7 });
    expect(seed.stores.get("knowledge")?.get("es:rara")).toMatchObject({
      known: false,
      source: "calibration",
    });
  });

  it("un fallo a mitad no deja media ronda", async () => {
    const idb = await freshIdb();
    const seed = dbFor("lecta");
    await expect(
      idb.saveCalibrationBatch(
        {
          knowledge: [
            { language: "es", lemma: "x", known: true, source: "calibration" },
          ],
          // El segundo put de la transacción falla: lo ya encolado de
          // knowledge no puede quedar confirmado.
          words: [
            { form: "boom", language: "es", fail: true } as never,
          ],
        },
        idb.captureDbScope(),
      ),
    ).rejects.toThrow("fallo simulado");

    expect(seed.stores.get("knowledge")?.size ?? 0).toBe(0);
    expect(seed.stores.get("savedWords")?.size ?? 0).toBe(0);
  });

  it("loadShelfBootstrap recupera positions, session, savedWords y activity juntos", async () => {
    const idb = await freshIdb();
    const scope = idb.captureDbScope();
    await idb.saveBookPosition(
      { bookHash: "h1", sectionIndex: 2, scrollTop: 0, updatedAt: 100 },
      scope,
    );
    await idb.saveSessionValue("readingGoal:v1", "4", scope);

    const bootstrap = await idb.loadShelfBootstrap(scope);
    expect(bootstrap.positions).toEqual([
      expect.objectContaining({ bookHash: "h1", sectionIndex: 2 }),
    ]);
    expect(bootstrap.rawGoal).toBe("4");
    expect(bootstrap.savedWords).toEqual([]);
    expect(bootstrap.intervals).toEqual([]);
  });
});

describe("accountFetch", () => {
  it("aborta con StaleScopeError antes de tocar la red", async () => {
    const idb = await freshIdb();
    const { accountFetch } = await import("./account-fetch");
    const scope = idb.captureDbScope();
    await idb.setDbUser("u1");

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(accountFetch("/api/x", {}, scope)).rejects.toBeInstanceOf(
      idb.StaleScopeError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("declara la identidad esperada con x-lecta-user-id", async () => {
    const idb = await freshIdb();
    const { accountFetch } = await import("./account-fetch");
    await idb.setDbUser("u1");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await accountFetch("/api/x", {}, idb.captureDbScope());
    const headers = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(headers.get("x-lecta-user-id")).toBe("u1");
    vi.unstubAllGlobals();
  });
});

describe("restoreBackupToDb", () => {
  it("fusiona respetando updatedAt más reciente sin borrar datos locales nuevos", async () => {
    const idb = await freshIdb();
    await idb.setDbUser("restore-test-user");

    const now = Date.now();

    // Guardar una palabra local más reciente
    await idb.saveWord({
      form: "local",
      meaning: "significado local reciente",
      language: "es",
    });

    const wordsBefore = await idb.listSavedWords();
    const localStamp = wordsBefore.find((w) => w.key === "es:local")?.updatedAt ?? now;

    const hashRestore = "a".repeat(64);
    const hashInexistente = "b".repeat(64);

    // Guardar un libro local existente con binario no vacío
    await idb.saveBook({
      hash: hashRestore,
      name: "archivo-original.epub",
      addedAt: now - 5000,
      data: new Blob(["contenido binario epub"]),
    });

    const result = await idb.restoreBackupToDb({
      words: [
        {
          key: "es:local",
          form: "local",
          meaning: "intento de pisar con respaldo viejo",
          language: "es",
          savedAt: now - 5000,
          updatedAt: localStamp - 5000, // más viejo que el local
        },
        {
          key: "es:antigua",
          form: "antigua",
          meaning: "significado nuevo de respaldo",
          language: "es",
          savedAt: now,
          updatedAt: now + 10000, // más nuevo
        },
        {
          key: "es:completamente-nueva",
          form: "completamente-nueva",
          meaning: "palabra nueva",
          language: "es",
          savedAt: now,
          updatedAt: now,
        },
      ],
      books: [
        { hash: hashRestore, name: "nuevo-libro.epub", addedAt: now },
        { hash: hashInexistente, name: "no-debe-crear-0-bytes.epub", addedAt: now },
      ],
      positions: [{ bookHash: hashRestore, sectionIndex: 2, scrollTop: 20, updatedAt: now }],
    });

    expect(result.wordsRestored).toBe(3);
    expect(result.booksRestored).toBe(1); // Solo actualiza el que ya tenía binario
    expect(result.positionsRestored).toBe(1);

    const storedBooks = await idb.listStoredBooks();
    expect(storedBooks).toHaveLength(1);
    expect(storedBooks[0].hash).toBe(hashRestore);
    expect(storedBooks[0].data.size).toBeGreaterThan(0);
    // Verificar que jamás se insertó el libro inexistente con 0 bytes
    expect(storedBooks.some((b) => b.data.size === 0)).toBe(false);

    const words = await idb.listSavedWords();
    const localWord = words.find((w) => w.key === "es:local");
    expect(localWord?.meaning).toBe("significado local reciente");

    const updatedWord = words.find((w) => w.key === "es:antigua");
    expect(updatedWord?.meaning).toBe("significado nuevo de respaldo");

    const newWord = words.find((w) => w.key === "es:completamente-nueva");
    expect(newWord).toBeDefined();
  });

  it("acepta ArrayBuffer directamente en saveBook y getStoredBook devuelve StoredBook con Blob y tamaño exacto", async () => {
    const idb = await freshIdb();
    const rawBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const arrayBuffer = rawBytes.buffer;
    const bookHash = "c".repeat(64);

    const saved = await idb.saveBook({
      hash: bookHash,
      name: "direct-buffer.epub",
      data: arrayBuffer,
      title: "Direct Buffer Book",
      author: "Test Author",
      addedAt: Date.now(),
    });

    expect(saved).toBeDefined();
    expect(saved.data instanceof Blob).toBe(true);
    expect(saved.data.size).toBe(10);

    const retrieved = await idb.getStoredBook(bookHash);
    expect(retrieved).toBeDefined();
    expect(retrieved!.data instanceof Blob).toBe(true);
    expect(retrieved!.data.size).toBe(10);

    const retrievedBytes = new Uint8Array(await retrieved!.data.arrayBuffer());
    expect(retrievedBytes).toEqual(rawBytes);
  });

  it("saveBook persiste mediaKind e imdbId de las obras de pantalla", async () => {
    const idb = await freshIdb();
    const hash = "d".repeat(64);
    await idb.saveBook({
      hash,
      name: "game-of-thrones",
      title: "Game of Thrones",
      data: new Blob([]),
      addedAt: Date.now(),
      paperOnly: true,
      mediaKind: "tv",
      imdbId: "tt0944947",
    });
    const retrieved = await idb.getStoredBook(hash);
    expect(retrieved?.mediaKind).toBe("tv");
    expect(retrieved?.imdbId).toBe("tt0944947");
  });
});
