// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ value: null as string | null, broken: false }));
const accountFetch = vi.hoisted(() => vi.fn(async () => new Response("{}", { status: 200 })));
vi.mock("./account-fetch", () => ({ accountFetch }));
vi.mock("./idb", () => ({
  loadSessionValue: vi.fn(async () => {
    if (store.broken) throw new Error("idb");
    return store.value;
  }),
  saveSessionValue: vi.fn(async (_key: string, value: string) => {
    store.value = value;
  }),
}));

import { aiFetch, registerAiConsentAsker, type AiAnswer } from "./ai-consent";
import type { DbScope } from "./idb";

const scope = { userId: "u1" } as DbScope;
const send = (ask?: boolean) => aiFetch("/api/ai/x", { method: "POST" }, scope, { ask });

describe("aiFetch", () => {
  let answer: AiAnswer;
  const asker = vi.fn(async () => answer);

  beforeEach(() => {
    store.value = null;
    store.broken = false;
    accountFetch.mockClear();
    asker.mockClear();
    registerAiConsentAsker(asker);
  });

  it("lo automático ni pregunta ni envía sin un sí", async () => {
    const res = await send(false);
    expect(res.status).toBe(403);
    expect(asker).not.toHaveBeenCalled();
    expect(accountFetch).not.toHaveBeenCalled();
  });

  it("dos toques a la vez preguntan una sola vez, envían y se recuerda el sí", async () => {
    answer = "yes";
    await Promise.all([send(), send()]);
    await send();
    expect(asker).toHaveBeenCalledTimes(1);
    expect(accountFetch).toHaveBeenCalledTimes(3);
  });

  it("un no se recuerda; «ahora no» vuelve a preguntar", async () => {
    answer = "later";
    await send();
    await send();
    expect(asker).toHaveBeenCalledTimes(2);
    answer = "no";
    await send();
    await send();
    expect(asker).toHaveBeenCalledTimes(3);
    expect(accountFetch).not.toHaveBeenCalled();
  });

  it("un almacén roto nunca cuenta como sí", async () => {
    store.broken = true;
    store.value = "1";
    expect((await send(false)).status).toBe(403);
  });
});
