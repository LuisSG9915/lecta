// Cruce entre cuentas: la caché de capítulos del Kindle es común por hash, así
// que nadie puede registrar un libro con un hash ajeno ni purgar lo que no es suyo.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "./app";
import type { WorkerEnv } from "./db";

vi.mock("./plan-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./plan-store")>()),
  loadUserPlan: async () => ({
    plan: "lecta_plus",
    starterCoat: null,
    expiresAt: null,
    trialEndsAt: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    degraded: false,
  }),
}));
const session = vi.hoisted(() => ({ user: { id: "atacante" } }));
vi.mock("./session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session")>()),
  getSession: async () => session,
  getSessionUser: async () => session.user,
}));

const epub = readFileSync(resolve(process.cwd(), "fixtures/minimal.epub"));
const VICTIM_HASH = "a".repeat(64);
const store = new Map<string, { body: Uint8Array; type?: string }>();
const bucket = {
  head: async (k: string) => (store.has(k) ? { key: k } : null),
  get: async (k: string) => {
    const o = store.get(k);
    return o
      ? {
          body: o.body,
          arrayBuffer: async () => o.body.slice().buffer,
          httpMetadata: { contentType: o.type },
          customMetadata: {},
        }
      : null;
  },
  put: async (k: string, v: ArrayBuffer | Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) => {
    store.set(k, { body: new Uint8Array(v as ArrayBuffer), type: opts?.httpMetadata?.contentType });
  },
  delete: async (k: string | string[]) => {
    for (const key of [k].flat()) store.delete(key);
  },
  list: async ({ prefix }: { prefix: string }) => ({
    objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: 1 })),
    truncated: false,
  }),
};
const env = { BOOKS: bucket } as unknown as WorkerEnv;
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => store.clear());

describe("aislamiento de libros entre cuentas", () => {
  it("rechaza un EPUB cuyo contenido no es el del identificador", async () => {
    const res = await app.request(
      `/api/user/books/${VICTIM_HASH}/file`,
      { method: "PUT", body: epub },
      env,
    );
    expect(res.status).toBe(400);
    expect([...store.keys()]).toEqual([]);
  });

  it("borrar un libro ajeno no purga la caché común", async () => {
    store.set(`kcache/ch/${VICTIM_HASH}/0.json`, { body: new Uint8Array([1]) });
    await app.request(`/api/books/${VICTIM_HASH}`, { method: "DELETE" }, env);
    await settle();
    expect(store.has(`kcache/ch/${VICTIM_HASH}/0.json`)).toBe(true);
  });

  it("borrar un libro propio purga la caché y sus dos copias", async () => {
    store.set(`books/atacante/${VICTIM_HASH}.epub`, { body: epub });
    store.set(`user-books/atacante/${VICTIM_HASH}.epub`, { body: epub });
    store.set(`kcache/ch/${VICTIM_HASH}/0.json`, { body: new Uint8Array([1]) });
    await app.request(`/api/books/${VICTIM_HASH}`, { method: "DELETE" }, env);
    await settle();
    expect([...store.keys()]).toEqual([]);
  });
});

describe("portadas", () => {
  const cover = `covers/atacante/${VICTIM_HASH}.jpg`;
  const get = () => app.request(`/api/books/${VICTIM_HASH}/cover`, {}, env);

  it("no sirve HTML ni SVG guardados como portada", async () => {
    for (const [type, text] of [
      ["text/html", "<script>alert(1)</script>"],
      ["image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
      ["image/jpeg", "<html>"],
    ]) {
      store.set(cover, { body: new TextEncoder().encode(text), type });
      expect((await get()).status).toBe(404);
    }
  });

  it("sirve una imagen real con el tipo de sus bytes y cabeceras cerradas", async () => {
    store.set(cover, { body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]), type: "text/html" });
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  });
});
