import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import { communityReview } from "./community-review";
import { publishedGuideHashes, resetCommunityGuidesCacheForTests } from "./community-guides";
import * as dbModule from "./db";
import * as sessionModule from "./session";
import type { WorkerEnv } from "./db";

const HASH = "a".repeat(64);
const guide = (title: string) =>
  JSON.stringify({
    version: 1,
    bookHash: HASH,
    title,
    author: "Benito Pérez Galdós",
    language: "es",
    updatedAt: 1,
    chapters: [
      { id: "c1", label: "Capítulo I", depth: 0, kind: "chapter", forms: ["casa"], capitalOnly: [] },
    ],
  });

type Stored = { text: string; etag: string; customMetadata?: Record<string, string> };

function fakeBucket(objects: Map<string, Stored>) {
  let n = 0;
  const view = (o: Stored) => ({ ...o, json: async () => JSON.parse(o.text) as unknown });
  return {
    get: async (key: string) => (objects.has(key) ? view(objects.get(key)!) : null),
    head: async (key: string) => (objects.has(key) ? view(objects.get(key)!) : null),
    put: async (key: string, text: string, opts?: { customMetadata?: Record<string, string> }) => {
      objects.set(key, { text, etag: `put-${++n}`, customMetadata: opts?.customMetadata });
    },
    delete: async (key: string) => void objects.delete(key),
    list: async ({ prefix }: { prefix: string }) => ({
      objects: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, o]) => ({ key, ...o })),
      truncated: false,
    }),
  } as unknown as R2Bucket;
}

describe("revisión de guías de Comunidad", () => {
  let objects: Map<string, Stored>;
  let env: WorkerEnv;
  const url = `/api/admin/community/${HASH}`;
  const approve = (body: unknown) =>
    communityReview.request(
      url,
      { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      env,
    );
  const login = (email: string) =>
    vi
      .spyOn(sessionModule, "getSessionUser")
      .mockResolvedValue({ id: "u", email, emailVerified: true } as never);

  beforeEach(() => {
    resetCommunityGuidesCacheForTests();
    objects = new Map([[`guides/${HASH}.json`, { text: guide("Marianela"), etag: "v1" }]]);
    env = {
      LECTA_OWNER_EMAIL: "dueno@lecta.mx",
      DATABASE_URL: "postgres://mock",
      BOOKS: fakeBucket(objects),
    } as WorkerEnv;
    vi.spyOn(dbModule, "withClient").mockImplementation(async (_env, run) =>
      run({
        query: async () => ({ rows: [{ book_id: HASH, title: "Otro título", author: "", sharers: 1 }] }),
      } as unknown as pg.Client),
    );
    login("dueno@lecta.mx");
  });
  afterEach(() => vi.restoreAllMocks());

  it("quien no es el dueño recibe 404 y no cambia nada", async () => {
    login("otra@lecta.mx");
    expect((await communityReview.request("/api/admin/community", {}, env)).status).toBe(404);
    expect((await approve({ etag: "v1", basis: "x" })).status).toBe(404);
    expect((await communityReview.request(url, { method: "DELETE" }, env)).status).toBe(404);
    expect([...objects.keys()]).toEqual([`guides/${HASH}.json`]);
  });

  it("aprobar publica lo revisado; una versión nueva queda pendiente sin cambiar lo publicado", async () => {
    const pending = (await (await communityReview.request("/api/admin/community", {}, env)).json()) as {
      items: Array<Record<string, unknown>>;
    };
    expect(pending.items[0]).toMatchObject({ title: "Marianela", pendingEtag: "v1", approved: false });
    expect((await publishedGuideHashes(env.BOOKS))?.size).toBe(0);

    expect((await approve({ etag: "v1", basis: "  " })).status).toBe(400);
    expect((await approve({ etag: "v1", basis: "Galdós murió en 1920" })).status).toBe(200);
    expect((await publishedGuideHashes(env.BOOKS))?.get(HASH)?.title).toBe("Marianela");

    objects.set(`guides/${HASH}.json`, { text: guide("Otra obra"), etag: "v2" });
    expect((await approve({ etag: "v1", basis: "x" })).status).toBe(409);
    expect((await publishedGuideHashes(env.BOOKS))?.get(HASH)?.title).toBe("Marianela");
    const again = (await (await communityReview.request("/api/admin/community", {}, env)).json()) as {
      items: Array<Record<string, unknown>>;
    };
    expect(again.items[0]).toMatchObject({ pendingEtag: "v2", approved: true });
  });

  it("retirar borra la aprobada y la pendiente", async () => {
    await approve({ etag: "v1", basis: "Dominio público" });
    expect((await communityReview.request(url, { method: "DELETE" }, env)).status).toBe(200);
    expect(objects.size).toBe(0);
    expect((await publishedGuideHashes(env.BOOKS))?.size).toBe(0);
  });
});
