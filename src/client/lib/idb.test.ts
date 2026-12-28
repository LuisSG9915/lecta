// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mergeKnowledgeRecords, type KnowledgeRecord, type SavedWord } from "./idb";
import type { Card } from "./fsrs";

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

  clear(name: string) {
    this.storeFor(name).clear();
    return Promise.resolve();
  }

  transaction(_names: string[], _mode: string) {
    return {
      objectStore: (name: string) => ({
        get: (k: unknown) => this.get(name, k),
        put: (v: unknown, k?: unknown) => this.put(name, v, k),
        delete: (k: unknown) => this.delete(name, k),
        clear: () => this.clear(name),
      }),
      done: Promise.resolve(),
    };
  }

  close() {
    this.closed = true;
  }
}

const dbs = new Map<string, FakeDb>();
const dbFor = (name: string) => {
  let db = dbs.get(name);
  if (!db) {
    db = new FakeDb();
    dbs.set(name, db);
  }
  return db;
};

vi.mock("idb", () => ({
  openDB: (name: string) => Promise.resolve(dbFor(name)),
  deleteDB: (name: string) => {
    dbs.delete(name);
    return Promise.resolve();
  },
}));

describe("mergeKnowledgeRecords", () => {
  const baseCard1: Card = {
    due: new Date("2025-01-01"),
    stability: 2,
    difficulty: 5,
    elapsed_days: 1,
    scheduled_days: 1,
    reps: 1,
    lapses: 0,
    state: 1,
    learning_steps: 0,
    last_review: new Date("2025-01-01"),
  };

  const baseCard2: Card = {
    due: new Date("2025-01-02"),
    stability: 4,
    difficulty: 4,
    elapsed_days: 3,
    scheduled_days: 3,
    reps: 3,
    lapses: 0,
    state: 2,
    learning_steps: 0,
    last_review: new Date("2025-01-02"),
  };

  it("combina campos secundarios (contextSnippet, priority, passiveSeenCount) y card", () => {
    const anonRow: KnowledgeRecord = {
      key: "es:perenne",
      form: "perenne",
      language: "es",
      updatedAt: 2000,
      contextSnippet: "un árbol perenne en el bosque",
      priority: true,
      passiveSeenCount: 5,
    };

    const accountRow: KnowledgeRecord = {
      key: "es:perenne",
      form: "perenne",
      language: "es",
      updatedAt: 1000,
      card: baseCard1,
      passiveSeenCount: 2,
    };

    const merged = mergeKnowledgeRecords(anonRow, accountRow);

    expect(merged.contextSnippet).toBe("un árbol perenne en el bosque");
    expect(merged.priority).toBe(true);
    expect(merged.card).toEqual(baseCard1);
    expect(merged.passiveSeenCount).toBe(5);
    expect(merged.updatedAt).toBe(2000);
  });

  it("conserva la tarjeta FSRS más avanzada por reps o lastReview", () => {
    const rowLessReps: KnowledgeRecord = {
      key: "es:perenne",
      updatedAt: 3000,
      card: baseCard1, // reps: 1
    };
    const rowMoreReps: KnowledgeRecord = {
      key: "es:perenne",
      updatedAt: 1000,
      card: baseCard2, // reps: 3
    };

    const merged = mergeKnowledgeRecords(rowLessReps, rowMoreReps);
    expect(merged.card).toEqual(baseCard2);
  });

  it("una lápida borra la tarjeta y gana sobre registros anteriores", () => {
    const tombstone: KnowledgeRecord = {
      key: "es:perenne",
      updatedAt: 5000,
      deleted: true,
      card: null,
    };
    const existing: KnowledgeRecord = {
      key: "es:perenne",
      updatedAt: 2000,
      card: baseCard1,
    };

    const merged = mergeKnowledgeRecords(tombstone, existing);
    expect(merged.deleted).toBe(true);
    expect(merged.card).toBeNull();
  });
});

describe("migración anónimo -> cuenta en IDB", () => {
  beforeEach(() => {
    dbs.clear();
  });

  it("combina una fila anónima con contextSnippet y una fila de cuenta con card FSRS sin perder ninguno de los dos", async () => {
    const idb = await import("./idb");
    const now = Date.now();

    const sampleCard: Card = {
      due: new Date("2025-01-01"),
      stability: 3,
      difficulty: 4,
      elapsed_days: 2,
      scheduled_days: 2,
      reps: 2,
      lapses: 0,
      state: 2,
      learning_steps: 0,
      last_review: new Date("2025-01-01"),
    };

    // 1. Simular base anónima ("lecta"): tiene 'perenne' con contextSnippet
    const anonDb = dbFor("lecta");
    const anonWord: SavedWord = {
      key: "es:perenne",
      form: "perenne",
      language: "es",
      contextSnippet: "fragmento de contexto anónimo",
      savedAt: now - 1000,
      updatedAt: now,
      priority: true,
    };
    await anonDb.put("savedWords", anonWord);

    // 2. Simular base de cuenta ("lecta:u:u1"): ya tiene 'perenne' con card FSRS
    const accountDb = dbFor("lecta:u:u1");
    const accountWord: SavedWord = {
      key: "es:perenne",
      form: "perenne",
      language: "es",
      savedAt: now - 5000,
      updatedAt: now - 2000,
      card: sampleCard,
    };
    await accountDb.put("savedWords", accountWord);

    // 3. Iniciar sesión -> dispara migrateAnonymousToUser("u1")
    await idb.setDbUser("u1");

    // 4. Verificar resultado en la base de la cuenta ("lecta:u:u1")
    const migrated = (await accountDb.get("savedWords", "es:perenne")) as SavedWord;
    expect(migrated).toBeDefined();
    expect(migrated.contextSnippet).toBe("fragmento de contexto anónimo");
    expect(migrated.card).toEqual(sampleCard);
    expect(migrated.priority).toBe(true);
  });
});

describe("Herbario multicontexto: appendWordContext, saveWord y mergeKnowledgeRecords", () => {
  beforeEach(() => {
    dbs.clear();
  });

  it("appendWordContext agrega citas distintas hasta 4, deduplica y no muta card", async () => {
    const { appendWordContext, MAX_WORD_CONTEXTS } = await import("./idb");
    const card = { reps: 2, stability: 4.5 } as unknown as Card;
    const base: SavedWord = {
      key: "es:perenne",
      form: "perenne",
      language: "es",
      context: "Un recuerdo perenne en la memoria.",
      bookHash: "b1",
      bookTitle: "Libro 1",
      card,
      savedAt: 100,
    };

    // Duplicado de context principal (insensible a mayúsculas/espacios/comillas) -> no-op
    const dupPrimary = appendWordContext(base, {
      text: "  «un recuerdo   perenne en la memoria.»  ",
      bookHash: "b2",
      seenAt: 200,
    });
    expect(dupPrimary).toBe(base);

    // Vacío -> no-op
    expect(appendWordContext(base, { text: "   ", seenAt: 200 })).toBe(base);

    // Añade 5 citas distintas -> conserva máximo 4, deduplicando repetidas y sin tocar card
    let cur = base;
    for (let i = 1; i <= 5; i++) {
      cur = appendWordContext(cur, {
        text: `Cita real número ${i} con perenne.`,
        bookHash: `b${i + 1}`,
        bookTitle: `Libro ${i + 1}`,
        seenAt: 1000 + i,
      });
    }
    expect(cur.contexts).toHaveLength(MAX_WORD_CONTEXTS);
    expect(cur.contexts?.map((c) => c.bookHash)).toEqual(["b3", "b4", "b5", "b6"]);
    expect(cur.card).toBe(card);
    expect(cur.context).toBe(base.context);

    // Duplicado de una cita ya en contexts -> no-op
    const dupExtra = appendWordContext(cur, {
      text: "Cita real número 5 con perenne.",
      bookHash: "b9",
      seenAt: 9999,
    });
    expect(dupExtra).toBe(cur);
  });

  it("saveWord preserva contexts y userSentence existentes al volver a guardar", async () => {
    const idb = await import("./idb");
    await idb.setDbUser(null);
    await idb.saveWord({
      form: "brisa",
      language: "es",
      context: "Sopló la brisa nocturna.",
      bookHash: "b1",
      bookTitle: "Libro 1",
      contexts: [{ text: "Otra brisa de verano.", bookHash: "b2", bookTitle: "Libro 2", seenAt: 50 }],
      userSentence: "La brisa refrescó el patio.",
    });

    const updated = await idb.saveWord({
      form: "brisa",
      language: "es",
      context: "Una brisa fresca bajaba del monte.",
      bookHash: "b3",
      bookTitle: "Libro 3",
    });

    expect(updated.userSentence).toBe("La brisa refrescó el patio.");
    expect(updated.context).toBe("Una brisa fresca bajaba del monte.");
    expect(updated.contexts?.map((c) => c.text)).toContain("Otra brisa de verano.");
    expect(updated.contexts?.map((c) => c.text)).toContain("Sopló la brisa nocturna.");
  });

  it("mergeKnowledgeRecords conserva contexts locales y userSentence aunque el remoto sea más reciente", () => {
    const local: KnowledgeRecord = {
      key: "es:brisa",
      updatedAt: 1000,
      context: "Sopló la brisa.",
      contexts: [{ text: "La brisa del puerto.", bookHash: "b2", seenAt: 900 }],
      userSentence: "Sentí la brisa en la ventana.",
    };
    const remote: KnowledgeRecord = {
      key: "es:brisa",
      updatedAt: 2000,
      context: "Sopló la brisa.",
    };
    const merged = mergeKnowledgeRecords(remote, local);
    const contexts = merged.contexts as SavedWord["contexts"];
    expect(merged.userSentence).toBe("Sentí la brisa en la ventana.");
    expect(contexts).toHaveLength(1);
    expect(contexts?.[0].text).toBe("La brisa del puerto.");
  });
});

describe("saveBook y el último libro leído", () => {
  beforeEach(() => {
    dbs.clear();
  });

  it("guardar una descarga no la convierte en el último libro abierto", async () => {
    const idb = await import("./idb");
    await idb.setDbUser("u-latest");
    const data = new Blob(["x"]);
    await idb.saveBook({ hash: "leido", name: "a.epub", addedAt: 1, data });
    await idb.saveBook({ hash: "bajado", name: "b.epub", addedAt: 2, data }, undefined, {
      opened: false,
    });
    expect(await idb.loadLatestBookHash()).toBe("leido");
  });
});
