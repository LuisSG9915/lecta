import { afterEach, describe, expect, it, vi } from "vitest";
import { callDeepSeek, WORKERS_AI_MODEL } from "./ai";

const prompt = { system: "s", user: "u" };
const opts = { operation: "test", promptVersion: "t1", maxTokens: 50 } as unknown as Parameters<typeof callDeepSeek>[2];

afterEach(() => vi.unstubAllGlobals());

describe("callDeepSeek con Workers AI", () => {
  it("usa Workers AI primero", async () => {
    const run = vi.fn().mockResolvedValue({ choices: [{ message: { content: "{}" } }] });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await callDeepSeek({ AI: { run }, DEEPSEEK_API_KEY: "k" }, prompt, opts);
    expect(r.ok).toBe(true);
    expect(run.mock.calls[0][0]).toBe(WORKERS_AI_MODEL);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cae a DeepSeek si Workers AI falla", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await callDeepSeek({ AI: { run }, DEEPSEEK_API_KEY: "k" }, prompt, opts);
    expect(r.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
