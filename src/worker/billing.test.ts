import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { WorkerEnv } from "./db";
import { billing, expiresAtForSubscription, verifyStripeSignature } from "./billing";
import { cancelBillingForDeletion, cancelSubscriptionForDeletion } from "./stripe";

const getSessionMock = vi.hoisted(() => vi.fn());
const loadUserPlanMock = vi.hoisted(() => vi.fn());
const queryMock = vi.hoisted(() => vi.fn());
const withClientMock = vi.hoisted(() => vi.fn());

vi.mock("./session", () => ({
  getSession: (...args: unknown[]) => getSessionMock(...args),
}));
vi.mock("./plan-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./plan-store")>()),
  loadUserPlan: (...args: unknown[]) => loadUserPlanMock(...args),
}));
vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  withClient: (...args: unknown[]) => withClientMock(...args),
}));

const SECRET = "whsec_test";
const env: WorkerEnv = {
  STRIPE_SECRET_KEY: "sk_test",
  STRIPE_WEBHOOK_SECRET: SECRET,
  STRIPE_PRICE_MONTHLY_ID: "price_m",
  STRIPE_PRICE_YEARLY_ID: "price_y",
};

const app = new Hono<{ Bindings: WorkerEnv }>().route("/", billing);

const plan = (over: Record<string, unknown> = {}) => ({
  plan: "free",
  starterCoat: null,
  expiresAt: null,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  trialEndsAt: null,
  degraded: false,
  ...over,
});

async function sign(body: string, t = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${t},v1=${hex}`;
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Stripe simulado: el listado de suscripciones del cliente y, para lo demás, `rest`. */
const mockStripe = (rest: unknown, subscriptions: Array<{ id: string; status: string }> = [], listStatus = 200) =>
  vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      String(input).includes("/subscriptions?")
        ? jsonResponse({ data: subscriptions }, listStatus)
        : jsonResponse(rest),
    );

beforeEach(() => {
  getSessionMock.mockReset();
  loadUserPlanMock.mockReset();
  queryMock.mockReset();
  withClientMock.mockReset();
  withClientMock.mockImplementation(async (_env, run) => run({ query: queryMock }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("verifyStripeSignature", () => {
  it("acepta una firma válida, también entre varios v1", async () => {
    const body = '{"id":"evt_1"}';
    const header = await sign(body);
    expect(await verifyStripeSignature(body, header, SECRET)).toBe(true);
    expect(await verifyStripeSignature(body, `v1=deadbeef,${header}`, SECRET)).toBe(true);
  });

  it("rechaza firma inválida, vencida o ausente", async () => {
    const body = '{"id":"evt_1"}';
    expect(await verifyStripeSignature(body, await sign("otro"), SECRET)).toBe(false);
    const old = await sign(body, Math.floor(Date.now() / 1000) - 600);
    expect(await verifyStripeSignature(body, old, SECRET)).toBe(false);
    expect(await verifyStripeSignature(body, null, SECRET)).toBe(false);
  });
});

describe("expiresAtForSubscription", () => {
  const now = 1_000_000_000_000;
  it("activa y en prueba toman el fin del periodo del item", () => {
    for (const status of ["active", "trialing"]) {
      expect(
        expiresAtForSubscription({ status, items: { data: [{ current_period_end: 50 }] } }, "x", now),
      ).toBe(50_000);
    }
  });
  it("past_due vence al inicio del periodo impago (fin del último pagado)", () => {
    expect(
      expiresAtForSubscription(
        { status: "past_due", items: { data: [{ current_period_start: 40, current_period_end: 50 }] } },
        "x",
        now,
      ),
    ).toBe(40_000);
    expect(
      expiresAtForSubscription({ status: "past_due", items: { data: [{ current_period_end: 50 }] } }, "x", now),
    ).toBeUndefined();
  });
  it("unpaid usa ended_at o vence fuera de gracia sin regalar 3 días más", () => {
    expect(expiresAtForSubscription({ status: "unpaid", ended_at: 7 }, "x", now)).toBe(7000);
    const expired = expiresAtForSubscription({ status: "unpaid" }, "x", now) as number;
    expect(expired).toBeLessThan(now - 3 * 86_400_000);
  });
  it("cancelada, expirada y pausada toman ended_at (o ahora)", () => {
    expect(expiresAtForSubscription({ status: "canceled", ended_at: 7 }, "x", now)).toBe(7000);
    expect(expiresAtForSubscription({ status: "incomplete_expired" }, "x", now)).toBe(now);
    expect(expiresAtForSubscription({ status: "paused" }, "x", now)).toBe(now);
    expect(
      expiresAtForSubscription({ status: "active", ended_at: 9 }, "customer.subscription.deleted", now),
    ).toBe(9000);
  });
  it("incomplete no escribe nada", () => {
    expect(expiresAtForSubscription({ status: "incomplete" }, "x", now)).toBeUndefined();
  });
});

describe("POST /api/billing/checkout", () => {
  const checkout = (body: unknown) =>
    app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      env,
    );

  it("sin sesión responde 401", async () => {
    getSessionMock.mockResolvedValue(null);
    expect((await checkout({ period: "yearly" })).status).toBe(401);
  });

  it("orden de respuestas: 400 → 503 → 409", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    expect((await checkout({ period: "weekly" })).status).toBe(400);
    loadUserPlanMock.mockResolvedValue(undefined);
    expect((await checkout({ period: "yearly" })).status).toBe(503);
    loadUserPlanMock.mockResolvedValue(plan({ plan: "founder_lifetime", degraded: true }));
    expect((await checkout({ period: "yearly" })).status).toBe(503);
    loadUserPlanMock.mockResolvedValue(plan({ plan: "founder_lifetime" }));
    expect((await checkout({ period: "yearly" })).status).toBe(409);
  });

  it("free recibe la URL de Checkout; el cliente solo manda el periodo", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    loadUserPlanMock.mockResolvedValue(plan({ stripeCustomerId: "cus_9" }));
    const fetchMock = mockStripe({ url: "https://checkout.stripe.com/x" });
    const res = await checkout({ period: "yearly" });
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.com/x" });
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
    const form = new URLSearchParams(String(init.body));
    expect(form.get("line_items[0][price]")).toBe("price_y");
    expect(form.get("adaptive_pricing[enabled]")).toBe("true");
    expect(form.get("client_reference_id")).toBe("u1");
    expect(form.get("subscription_data[metadata][user_id]")).toBe("u1");
    expect(form.get("customer")).toBe("cus_9");
    // Ya fue cliente: sin prueba.
    expect(form.has("subscription_data[trial_period_days]")).toBe(false);
    expect(form.get("success_url")).toBe("http://localhost/?carne=gracias");
    expect(form.get("cancel_url")).toBe("http://localhost/?carne=cancelado");
    expect((init.headers as Record<string, string>)["stripe-version"]).toBe("2025-03-31.basil");
  });

  it("oferta de bienvenida 72h: aplica STRIPE_COUPON_TRIAL_END_ID solo en yearly vigente y nunca acepta coupon del cliente", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    const now = Date.now();
    const envWithCoupon: WorkerEnv = { ...env, STRIPE_COUPON_TRIAL_END_ID: "coupon_399" };

    // 1. Dentro de 72h + yearly → envía discounts[0][coupon]
    loadUserPlanMock.mockResolvedValue(plan({ plan: "free", trialEndedAt: now - 12 * 3_600_000 }));
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ url: "https://checkout.stripe.com/welcome" }));
    const yearlyRes = await app.request(
      "/api/billing/checkout",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ period: "yearly", coupon: "hacker_free" }),
      },
      envWithCoupon,
    );
    expect(yearlyRes.status).toBe(200);
    const yearlyForm = new URLSearchParams(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(yearlyForm.get("discounts[0][coupon]")).toBe("coupon_399");

    // 2. Dentro de 72h + monthly → NO envía coupon
    await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "monthly" }) },
      envWithCoupon,
    );
    const monthlyForm = new URLSearchParams(String((fetchMock.mock.calls[1][1] as RequestInit).body));
    expect(monthlyForm.has("discounts[0][coupon]")).toBe(false);

    // 3. Pasadas 72h + yearly → NO envía coupon aunque el cliente mande uno
    loadUserPlanMock.mockResolvedValue(plan({ plan: "free", trialEndedAt: now - 73 * 3_600_000 }));
    await app.request(
      "/api/billing/checkout",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ period: "yearly", coupon: "coupon_399" }),
      },
      envWithCoupon,
    );
    const expiredForm = new URLSearchParams(String((fetchMock.mock.calls[2][1] as RequestInit).body));
    expect(expiredForm.has("discounts[0][coupon]")).toBe(false);

    // 4. Sin env STRIPE_COUPON_TRIAL_END_ID → NO envía coupon
    loadUserPlanMock.mockResolvedValue(plan({ plan: "free", trialEndedAt: now - 12 * 3_600_000 }));
    await checkout({ period: "yearly", coupon: "coupon_399" });
    const noEnvForm = new URLSearchParams(String((fetchMock.mock.calls[3][1] as RequestInit).body));
    expect(noEnvForm.has("discounts[0][coupon]")).toBe(false);
  });
});

describe("embudo: app:checkout-start", () => {
  const landingWrites = () =>
    queryMock.mock.calls
      .filter((call) => String(call[0]).includes("lecta_landing_daily"))
      .map((call) => (call[1] as unknown[]).slice(1));

  it("registra el periodo y la fuente trial/free tras crear el Checkout (anónimo y por cuenta)", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    loadUserPlanMock.mockResolvedValue(plan({ plan: "lecta_plus", trialEndsAt: Date.now() + 1000 }));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ url: "https://checkout.stripe.com/x" }));
    const res = await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "monthly" }) },
      env,
    );
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(landingWrites()).toEqual([["app:checkout-start:monthly", "trial"]]));
    const planWrites = queryMock.mock.calls
      .filter((call) => String(call[0]).includes("lecta_plan_events"))
      .map((call) => call[1] as unknown[]);
    await vi.waitFor(() => expect(planWrites).toEqual([["u1", expect.any(String), "app:checkout-start:monthly"]]));
  });

  it("un fallo al escribir el evento no rompe la respuesta", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    loadUserPlanMock.mockResolvedValue(plan());
    withClientMock.mockRejectedValue(new Error("db caída"));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ url: "https://checkout.stripe.com/x" }));
    const res = await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "yearly" }) },
      env,
    );
    expect(res.status).toBe(200);
  });
});

describe("prueba inversa (sin prueba de Stripe)", () => {
  it("durante la prueba se puede pagar y el checkout no lleva trial_period_days", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    loadUserPlanMock.mockResolvedValue(plan({ plan: "lecta_plus", trialEndsAt: Date.now() + 86_400_000 }));
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ url: "https://checkout.stripe.com/x" }));
    await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "monthly" }) },
      env,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const form = new URLSearchParams(String(init.body));
    expect(form.has("subscription_data[trial_period_days]")).toBe(false);
    expect(form.has("customer")).toBe(false);
  });

  it("con >48 h de prueba el checkout lleva trial_end; con menos no", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    const bodyFor = async (trialEndsAt: number) => {
      loadUserPlanMock.mockResolvedValue(plan({ plan: "lecta_plus", trialEndsAt }));
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(jsonResponse({ url: "https://checkout.stripe.com/x" }));
      await app.request(
        "/api/billing/checkout",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "yearly" }) },
        env,
      );
      const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
      fetchMock.mockRestore();
      return new URLSearchParams(String(init.body));
    };
    const far = Date.now() + 5 * 86_400_000;
    expect((await bodyFor(far)).get("subscription_data[trial_end]")).toBe(String(Math.floor(far / 1000)));
    expect((await bodyFor(Date.now() + 36 * 3_600_000)).has("subscription_data[trial_end]")).toBe(false);
  });

  it("el portal conserva /?carne=1 como return_url", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    loadUserPlanMock.mockResolvedValue(plan({ stripeCustomerId: "cus_1" }));
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ url: "https://billing.stripe.com/p" }));
    await app.request("/api/billing/portal", { method: "POST" }, env);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URLSearchParams(String(init.body)).get("return_url")).toBe("http://localhost/?carne=1");
  });
});

describe("POST /api/billing/portal", () => {
  it("sin cliente de Stripe responde 404", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    loadUserPlanMock.mockResolvedValue(plan());
    const res = await app.request("/api/billing/portal", { method: "POST" }, env);
    expect(res.status).toBe(404);
  });
});

describe("POST /api/billing/webhook", () => {
  const deliver = async (event: unknown) => {
    const body = JSON.stringify(event);
    // Los eventos subscription.* releen la suscripción: por defecto Stripe
    // devuelve lo mismo que trae el evento.
    const ev = event as { type?: string; data?: { object?: unknown } };
    if (ev.type?.startsWith("customer.subscription.") && !vi.isMockFunction(globalThis.fetch)) {
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(ev.data?.object));
    }
    return app.request(
      "/api/billing/webhook",
      { method: "POST", headers: { "stripe-signature": await sign(body) }, body },
      env,
    );
  };
  const subEvent = (type: string, sub: Record<string, unknown>) => ({
    id: "evt_sub",
    type,
    data: { object: { id: "sub_1", customer: "cus_1", ...sub } },
  });
  const sqlCalls = () => queryMock.mock.calls.map((call) => String(call[0]));

  it("firma inválida responde 400 sin tocar la base", async () => {
    const res = await app.request(
      "/api/billing/webhook",
      { method: "POST", headers: { "stripe-signature": "t=1,v1=00" }, body: "{}" },
      env,
    );
    expect(res.status).toBe(400);
    expect(withClientMock).not.toHaveBeenCalled();
  });

  it("evento repetido: responde 200 sin aplicar cambios", async () => {
    queryMock.mockImplementation(async () => ({ rows: [] }));
    const res = await deliver(
      subEvent("customer.subscription.updated", { status: "active", metadata: { user_id: "u1" } }),
    );
    expect(res.status).toBe(200);
    expect(sqlCalls().some((sql) => sql.includes("INSERT INTO lecta_user_plan"))).toBe(false);
  });

  it("resuelve por metadata.user_id y escribe el vencimiento del item en active", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "evt_sub" }] };
      if (sql.includes('FROM "user"')) return { rows: [{ "?column?": 1 }] };
      return { rows: [] };
    });
    const res = await deliver(
      subEvent("customer.subscription.updated", {
        status: "active",
        metadata: { user_id: "u1" },
        items: { data: [{ current_period_end: 100 }] },
      }),
    );
    expect(res.status).toBe(200);
    const upsert = queryMock.mock.calls.find((call) => String(call[0]).includes("INSERT INTO lecta_user_plan"));
    expect(upsert?.[1]).toEqual(["u1", "cus_1", "sub_1", 100_000, expect.any(Number)]);
    expect(sqlCalls()).toContain("COMMIT");
  });

  it("renovación con active y luego past_due: el vencimiento vuelve al inicio del periodo impago", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "evt" }] };
      if (sql.includes('FROM "user"')) return { rows: [{ "?column?": 1 }] };
      return { rows: [] };
    });
    const items = { data: [{ current_period_start: 900, current_period_end: 999 }] };
    // El GET de la suscripción devuelve el estado vigente en cada entrega.
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "sub_1", customer: "cus_1", status: "active", metadata: { user_id: "u1" }, items }),
    );
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "sub_1", customer: "cus_1", status: "past_due", metadata: { user_id: "u1" }, items }),
    );
    await deliver({
      ...subEvent("customer.subscription.updated", { status: "active", metadata: { user_id: "u1" }, items }),
      id: "evt_renew",
    });
    await deliver({
      ...subEvent("customer.subscription.updated", { status: "past_due", metadata: { user_id: "u1" }, items }),
      id: "evt_fail",
    });
    const upserts = queryMock.mock.calls
      .filter((call) => String(call[0]).includes("INSERT INTO lecta_user_plan"))
      .map((call) => (call[1] as unknown[])[3]);
    expect(upserts).toEqual([999_000, 900_000]);
    fetchMock.mockRestore();
  });

  it("past_due sin inicio de periodo registra el evento sin tocar plan_expires_at", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "evt_past" }] };
      if (sql.includes('FROM "user"')) return { rows: [{ "?column?": 1 }] };
      return { rows: [] };
    });
    const pastRes = await deliver({
      ...subEvent("customer.subscription.updated", {
        status: "past_due",
        metadata: { user_id: "u1" },
        items: { data: [{ current_period_end: 999 }] },
      }),
      id: "evt_past",
    });
    expect(pastRes.status).toBe(200);
    expect(sqlCalls().some((sql) => sql.includes("INSERT INTO lecta_user_plan"))).toBe(false);
  });

  it("evento en desorden sin cuenta: ROLLBACK y 500 para que Stripe reintente", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "evt_sub" }] };
      return { rows: [] };
    });
    const res = await deliver(subEvent("customer.subscription.created", { status: "active" }));
    expect(res.status).toBe(500);
    expect(sqlCalls()).toContain("ROLLBACK");
  });

  it("baja de una cuenta ya borrada: 200, no hay nada que reintentar", async () => {
    queryMock.mockImplementation(async (sql: string) => ({
      rows: sql.includes("lecta_stripe_events") ? [{ event_id: "evt_sub" }] : [],
    }));
    const res = await deliver(
      subEvent("customer.subscription.deleted", { status: "canceled", ended_at: 5, metadata: { user_id: "u1" } }),
    );
    expect(res.status).toBe(200);
    expect(sqlCalls()).toContain("ROLLBACK");
  });

  it("checkout.session.completed resuelve por client_reference_id y pide la suscripción", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "evt_co" }] };
      if (sql.includes('FROM "user"')) return { rows: [{}] };
      return { rows: [] };
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ id: "sub_2", customer: "cus_2", status: "active", items: { data: [{ current_period_end: 9 }] } }),
    );
    const res = await deliver({
      id: "evt_co",
      type: "checkout.session.completed",
      data: { object: { status: "complete", subscription: "sub_2", customer: "cus_2", client_reference_id: "u2" } },
    });
    expect(res.status).toBe(200);
    const upsert = queryMock.mock.calls.find((call) => String(call[0]).includes("INSERT INTO lecta_user_plan"));
    expect(upsert?.[1]).toEqual(["u2", "cus_2", "sub_2", 9000, expect.any(Number)]);
  });

  it("checkout-complete se registra una vez con la compra y no con subscription.updated activa", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "e" }] };
      if (sql.includes('FROM "user"')) return { rows: [{}] };
      return { rows: [] };
    });
    loadUserPlanMock.mockResolvedValue(plan({ plan: "lecta_plus", trialEndsAt: Date.now() + 1000 }));
    const sub = {
      id: "sub_2",
      customer: "cus_2",
      status: "active",
      items: { data: [{ current_period_end: 9, price: { recurring: { interval: "year" } } }] },
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(sub));
    const landing = () =>
      queryMock.mock.calls
        .filter((call) => String(call[0]).includes("lecta_landing_daily"))
        .map((call) => (call[1] as unknown[]).slice(1));
    await deliver({
      id: "evt_co",
      type: "checkout.session.completed",
      data: { object: { status: "complete", subscription: "sub_2", customer: "cus_2", client_reference_id: "u2" } },
    });
    await vi.waitFor(() => expect(landing()).toEqual([["app:checkout-complete:yearly", "trial"]]));
    const planEvents = () =>
      queryMock.mock.calls
        .filter((call) => String(call[0]).includes("lecta_plan_events"))
        .map((call) => call[1] as unknown[]);
    await vi.waitFor(() =>
      expect(planEvents()).toEqual([["u2", expect.any(String), "app:checkout-complete:yearly"]]),
    );
    // Renovación: subscription.updated activa, sin evento nuevo.
    await deliver(subEvent("customer.subscription.updated", { ...sub, metadata: { user_id: "u2" } }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(landing()).toHaveLength(1);
  });

  it("mismo segundo en desorden: el estado vigente de Stripe manda (cancelada gana a updated activa)", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "e" }] };
      if (sql.includes('FROM "user"')) return { rows: [{}] };
      return { rows: [{ user_id: "u1" }] };
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ id: "sub_1", customer: "cus_1", status: "canceled", ended_at: 50, metadata: { user_id: "u1" } }),
    );
    const res = await deliver({
      ...subEvent("customer.subscription.updated", {
        status: "active",
        metadata: { user_id: "u1" },
        items: { data: [{ current_period_end: 9_999 }] },
      }),
      created: 100,
    });
    expect(res.status).toBe(200);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/subscriptions/sub_1");
    const upsert = queryMock.mock.calls.find((call) => String(call[0]).includes("INSERT INTO lecta_user_plan"));
    expect(upsert?.[1]?.[3]).toBe(50_000);
  });

  it("checkout-complete no se cuenta si el WHERE de orden descarta el evento", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "e" }] };
      if (sql.includes('FROM "user"')) return { rows: [{}] };
      return { rows: [] }; // upsert sin RETURNING: descartado
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        id: "sub_2",
        customer: "cus_2",
        status: "active",
        items: { data: [{ current_period_end: 9, price: { recurring: { interval: "year" } } }] },
      }),
    );
    await deliver({
      id: "evt_co",
      type: "checkout.session.completed",
      created: 5,
      data: { object: { status: "complete", subscription: "sub_2", customer: "cus_2", client_reference_id: "u2" } },
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(queryMock.mock.calls.some((call) => String(call[0]).includes("lecta_landing_daily"))).toBe(false);
  });

  it("incomplete registra el evento sin escribir el plan", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "evt_sub" }] };
      if (sql.includes('FROM "user"')) return { rows: [{}] };
      return { rows: [] };
    });
    const res = await deliver(
      subEvent("customer.subscription.created", { status: "incomplete", metadata: { user_id: "u1" } }),
    );
    expect(res.status).toBe(200);
    expect(sqlCalls().some((sql) => sql.includes("INSERT INTO lecta_user_plan"))).toBe(false);
  });

  it("sin tabla (42P01): ROLLBACK y 503", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("lecta_stripe_events")) {
        throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
      }
      return { rows: [] };
    });
    const res = await deliver(
      subEvent("customer.subscription.updated", { status: "active", metadata: { user_id: "u1" } }),
    );
    expect(res.status).toBe(503);
  });

  it("tipos no manejados se aceptan sin tocar la base", async () => {
    const res = await deliver({ id: "evt_x", type: "invoice.paid", data: { object: {} } });
    expect(res.status).toBe(200);
    expect(withClientMock).not.toHaveBeenCalled();
  });
});

describe("cancelación al borrar la cuenta", () => {
  it("sin suscripción no llama a Stripe", async () => {
    loadUserPlanMock.mockResolvedValue(plan());
    const fetchMock = vi.spyOn(globalThis, "fetch");
    await cancelBillingForDeletion(env, "u1");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancela también con el periodo vencido: el cobro fallido deja la suscripción viva", async () => {
    loadUserPlanMock.mockResolvedValue(plan({ stripeSubscriptionId: "sub_1", expiresAt: 5 }));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ status: "canceled" }));
    await cancelBillingForDeletion(env, "u1");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
  });

  it("exsuscriptor vencido en la prueba inversa: pregunta a Stripe y acepta que ya no exista", async () => {
    loadUserPlanMock.mockResolvedValue(
      plan({ plan: "lecta_plus", trialEndsAt: 99, stripeSubscriptionId: "sub_1", expiresAt: 5 }),
    );
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ error: { code: "resource_missing" } }, 404));
    await expect(cancelBillingForDeletion(env, "u1")).resolves.toBeUndefined();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  });

  it("cancela todas las suscripciones vivas de la cuenta y ninguna ajena", async () => {
    loadUserPlanMock.mockResolvedValue(plan({ stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1" }));
    const sub = (id: string, status: string, user_id: string) => ({ id, status, metadata: { user_id } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/subscriptions/search?")) {
        return jsonResponse({
          data: [sub("sub_2", "active", "u1"), sub("sub_x", "active", "U1"), sub("sub_3", "canceled", "u1")],
        });
      }
      if (url.includes("/subscriptions?")) return jsonResponse({ data: [sub("sub_1", "past_due", "u1")] });
      return jsonResponse({ status: "canceled" });
    });
    await cancelBillingForDeletion(env, "u1");
    const deleted = fetchMock.mock.calls
      .filter(([, init]) => init?.method === "DELETE")
      .map(([url]) => String(url).split("/").at(-1));
    expect(deleted).toEqual(["sub_1", "sub_2"]);
  });

  it("si Stripe no puede listar las suscripciones, el borrado se aborta", async () => {
    loadUserPlanMock.mockResolvedValue(plan({ stripeCustomerId: "cus_1" }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({}, 500));
    await expect(cancelBillingForDeletion(env, "u1")).rejects.toThrow();
  });

  it("cancela una suscripción vigente", async () => {
    loadUserPlanMock.mockResolvedValue(plan({ plan: "lecta_plus", stripeSubscriptionId: "sub_1" }));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ status: "canceled" }));
    await cancelBillingForDeletion(env, "u1");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.stripe.com/v1/subscriptions/sub_1");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
  });

  it("404 / resource_missing y ya cancelada cuentan como éxito", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ error: { code: "resource_missing" } }, 404))
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: "This subscription is already canceled." } }, 400),
      );
    await expect(cancelSubscriptionForDeletion(env, "sub_1")).resolves.toBeUndefined();
    await expect(cancelSubscriptionForDeletion(env, "sub_1")).resolves.toBeUndefined();
  });

  it("otro error aborta el borrado", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: { code: "api_error" } }, 500));
    await expect(cancelSubscriptionForDeletion(env, "sub_1")).rejects.toThrow();
  });
});

describe("Pase anual único (pass_yearly: Tarjeta / SPEI / OXXO)", () => {
  const passEnv: WorkerEnv = { ...env, STRIPE_PRICE_PASS_YEARLY_ID: "price_pass_549" };

  it("checkout pass_yearly exige env, usa mode=payment y omite trial_end/cupón", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    loadUserPlanMock.mockResolvedValue(
      plan({ plan: "free", trialEndedAt: Date.now() - 3600_000, stripeCustomerId: "cus_7" }),
    );

    // Sin STRIPE_PRICE_PASS_YEARLY_ID → 503
    const missing = await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "pass_yearly" }) },
      env,
    );
    expect(missing.status).toBe(503);

    const fetchMock = mockStripe({ url: "https://checkout.stripe.com/pass" });
    const okRes = await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "pass_yearly" }) },
      { ...passEnv, STRIPE_COUPON_TRIAL_END_ID: "coupon_399" },
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ url: "https://checkout.stripe.com/pass" });

    const form = new URLSearchParams(String((fetchMock.mock.calls.at(-1)?.[1] as RequestInit).body));
    expect(form.get("mode")).toBe("payment");
    expect(form.get("line_items[0][price]")).toBe("price_pass_549");
    expect(form.get("adaptive_pricing[enabled]")).toBe("true");
    expect(form.get("client_reference_id")).toBe("u1");
    expect(form.get("metadata[kind]")).toBe("pass_yearly");
    expect(form.get("payment_intent_data[metadata][user_id]")).toBe("u1");
    expect(form.has("subscription_data[trial_end]")).toBe(false);
    expect(form.has("discounts[0][coupon]")).toBe(false);
  });

  it("webhook payment_status=unpaid (OXXO/SPEI pendiente) NO activa el plan ni quema event_id", async () => {
    const body = JSON.stringify({
      id: "evt_oxxo_wait",
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          payment_status: "unpaid",
          client_reference_id: "u1",
          metadata: { user_id: "u1", kind: "pass_yearly" },
        },
      },
    });
    const res = await app.request(
      "/api/billing/webhook",
      { method: "POST", headers: { "stripe-signature": await sign(body) }, body },
      passEnv,
    );
    expect(res.status).toBe(200);
    expect(withClientMock).not.toHaveBeenCalled();
  });

  it("webhook payment_status=paid y async_payment_succeeded activan lecta_plus por 365 días sin suscripción", async () => {
    let storedExpiry: number | null = null;
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE")) {
        return { rows: storedExpiry ? [{ stripe_subscription_id: null, plan_expires_at: String(storedExpiry) }] : [] };
      }
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "evt_pass" }] };
      if (sql.includes('FROM "user"')) return { rows: [{ "?column?": 1 }] };
      if (sql.includes("INSERT INTO lecta_user_plan")) return { rows: [{ user_id: "u1" }] };
      return { rows: [] };
    });
    const now = Date.now();
    storedExpiry = now + 10 * 86_400_000;
    loadUserPlanMock.mockResolvedValue(plan({ plan: "free" }));

    // 1. Pago inmediato (tarjeta)
    const paidBody = JSON.stringify({
      id: "evt_pass_paid",
      type: "checkout.session.completed",
      created: Math.floor(now / 1000),
      data: {
        object: {
          mode: "payment",
          payment_status: "paid",
          customer: "cus_pass",
          client_reference_id: "u1",
          metadata: { user_id: "u1", kind: "pass_yearly" },
        },
      },
    });
    const paidRes = await app.request(
      "/api/billing/webhook",
      { method: "POST", headers: { "stripe-signature": await sign(paidBody) }, body: paidBody },
      passEnv,
    );
    expect(paidRes.status).toBe(200);

    const firstUpsert = queryMock.mock.calls.find((call) => String(call[0]).includes("INSERT INTO lecta_user_plan"));
    expect(firstUpsert?.[1]?.[0]).toBe("u1");
    expect(firstUpsert?.[1]?.[1]).toBe("cus_pass");
    expect(firstUpsert?.[1]?.[2]).toBeNull();
    const expectedMin = now + 375 * 86_400_000;
    expect(Number(firstUpsert?.[1]?.[3])).toBeGreaterThanOrEqual(expectedMin - 5000);
    await vi.waitFor(() =>
      expect(
        queryMock.mock.calls.some(
          (c) => String(c[0]).includes("lecta_plan_events") && c[1]?.[2] === "app:checkout-complete:pass_yearly",
        ),
      ).toBe(true),
    );

    // 2. Pago diferido confirmado (OXXO/SPEI)
    queryMock.mockClear();
    storedExpiry = null;
    loadUserPlanMock.mockResolvedValue(plan({ plan: "free", expiresAt: null }));
    const asyncBody = JSON.stringify({
      id: "evt_pass_async",
      type: "checkout.session.async_payment_succeeded",
      created: Math.floor(now / 1000) + 60,
      data: {
        object: {
          mode: "payment",
          payment_status: "paid",
          customer: "cus_oxxo",
          client_reference_id: "u2",
          metadata: { user_id: "u2", kind: "pass_yearly" },
        },
      },
    });
    const asyncRes = await app.request(
      "/api/billing/webhook",
      { method: "POST", headers: { "stripe-signature": await sign(asyncBody) }, body: asyncBody },
      passEnv,
    );
    expect(asyncRes.status).toBe(200);
    const asyncUpsert = queryMock.mock.calls.find((call) => String(call[0]).includes("INSERT INTO lecta_user_plan"));
    expect(asyncUpsert?.[1]?.[0]).toBe("u2");
    expect(asyncUpsert?.[1]?.[2]).toBeNull();
    expect(Number(asyncUpsert?.[1]?.[3])).toBeGreaterThanOrEqual(now + 365 * 86_400_000 - 5000);
  });

  it("permite extender un Pase anual activo (sin suscripción) pero rechaza con 409 a suscriptor o fundador", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    const passEnv: WorkerEnv = { ...env, STRIPE_PRICE_PASS_YEARLY_ID: "price_pass" };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ url: "https://checkout.stripe.com/extend" }));

    // Titular de pase anual (sin stripeSubscriptionId): puede extender con 200
    loadUserPlanMock.mockResolvedValueOnce(
      plan({ plan: "lecta_plus", expiresAt: Date.now() + 90 * 86_400_000, stripeSubscriptionId: null }),
    );
    const okRes = await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "pass_yearly" }) },
      passEnv,
    );
    expect(okRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Suscriptor recurrente: 409
    loadUserPlanMock.mockResolvedValueOnce(
      plan({ plan: "lecta_plus", expiresAt: Date.now() + 90 * 86_400_000, stripeSubscriptionId: "sub_1" }),
    );
    const subRes = await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "pass_yearly" }) },
      passEnv,
    );
    expect(subRes.status).toBe(409);

    // Fundador vitalicio: 409
    loadUserPlanMock.mockResolvedValueOnce(plan({ plan: "founder_lifetime" }));
    const founderRes = await app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period: "pass_yearly" }) },
      passEnv,
    );
    expect(founderRes.status).toBe(409);
  });
});

describe("suscripción vieja y compra nueva", () => {
  const DAY = 86_400_000;
  const now = Date.now();
  const sec = (ms: number) => Math.floor(ms / 1000);
  type Row = { id: string | null; expiresAt: number | null; pass?: number | null };
  let row: Row;
  let hasPassColumn = true;

  beforeEach(() => {
    loadUserPlanMock.mockImplementation(async () =>
      plan({ plan: "free", stripeCustomerId: "cus_1", stripeSubscriptionId: row.id, expiresAt: row.expiresAt }),
    );
    // Fila en memoria: aplica el upsert como la base (incluido el orden de eventos).
    let applied: number | null = 5_000_000_000_000;
    hasPassColumn = true;
    queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("lecta_stripe_events")) return { rows: [{ event_id: "e" }] };
      if (sql.includes('FROM "user"')) return { rows: [{}] };
      if (sql.includes("pass_expires_at") && !hasPassColumn) {
        throw Object.assign(new Error("column does not exist"), { code: "42703" });
      }
      if (sql.startsWith("UPDATE lecta_user_plan SET pass_expires_at")) {
        row = { ...row, pass: params[1] as number };
        return { rows: [] };
      }
      if (sql.includes("FOR UPDATE")) {
        return {
          rows: [
            {
              stripe_subscription_id: row.id,
              plan_expires_at: row.expiresAt === null ? null : String(row.expiresAt),
              ...(sql.includes("pass_expires_at") && row.pass ? { pass_expires_at: String(row.pass) } : {}),
            },
          ],
        };
      }
      if (sql.includes("INSERT INTO lecta_user_plan")) {
        const created = params[5] as number | undefined;
        if (created !== undefined) {
          if (applied !== null && applied > created) return { rows: [] };
          applied = created;
        }
        row = {
          ...row,
          id: sql.includes("stripe_subscription_id = NULL") ? null : ((params[2] as string | null) ?? row.id),
          expiresAt: params[3] as number,
        };
        return { rows: [{ user_id: "u1" }] };
      }
      return { rows: [] };
    });
  });

  const post = async (event: unknown) => {
    const body = JSON.stringify(event);
    return app.request(
      "/api/billing/webhook",
      { method: "POST", headers: { "stripe-signature": await sign(body) }, body },
      env,
    );
  };
  const subBody = (id: string, status: string, start: number, end: number, endedAt?: number) => ({
    id,
    customer: "cus_1",
    status,
    metadata: { user_id: "u1" },
    ...(endedAt ? { ended_at: sec(endedAt) } : {}),
    items: { data: [{ current_period_start: sec(start), current_period_end: sec(end) }] },
  });
  /** Aviso de Stripe sobre una suscripción; sin `created` no interviene el orden. */
  const subscriptionEvent = async (sub: ReturnType<typeof subBody>, type = "updated") => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(sub));
    expect((await post({ id: "e", type: `customer.subscription.${type}`, data: { object: sub } })).status).toBe(200);
  };
  const payPass = (over: Record<string, unknown> = {}) =>
    post({
      id: "e_pass",
      type: "checkout.session.async_payment_succeeded",
      created: 1000,
      data: {
        object: {
          mode: "payment",
          payment_status: "paid",
          customer: null,
          client_reference_id: "u1",
          metadata: { user_id: "u1", kind: "pass_yearly" },
        },
      },
      ...over,
    });

  it("con el pase pagado, ni el cobro fallido ni la baja de la suscripción vieja quitan el año", async () => {
    const year = now + 365 * DAY;
    row = { id: null, expiresAt: year };
    await subscriptionEvent(subBody("sub_old", "past_due", now - 10 * DAY, now + 20 * DAY));
    expect(row.expiresAt).toBe(year);
    await subscriptionEvent(subBody("sub_old", "canceled", now - 10 * DAY, now + 20 * DAY, now), "deleted");
    expect(row).toMatchObject({ id: null, expiresAt: year, pass: year });
  });

  it("con una suscripción nueva, la baja de la vieja no la toca", async () => {
    row = { id: "sub_new", expiresAt: now + 30 * DAY };
    await subscriptionEvent(subBody("sub_old", "canceled", now - 10 * DAY, now + 355 * DAY, now), "deleted");
    await subscriptionEvent(subBody("sub_old", "past_due", now - 10 * DAY, now + 355 * DAY));
    expect(row).toEqual({ id: "sub_new", expiresAt: now + 30 * DAY });
  });

  it("la suscripción nueva reemplaza a la vieja aunque su aviso traiga un sello anterior", async () => {
    row = { id: "sub_old", expiresAt: now - 20 * DAY };
    const sub = subBody("sub_new", "active", now, now + 365 * DAY);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(sub));
    await post({ id: "e", type: "customer.subscription.created", created: 1000, data: { object: sub } });
    expect(row).toEqual({ id: "sub_new", expiresAt: sec(now + 365 * DAY) * 1000 });
  });

  it("OXXO pagado con una suscripción viva: suma el año y conserva la suscripción", async () => {
    const end = sec(now + 30 * DAY) * 1000;
    row = { id: "sub_live", expiresAt: end };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse(subBody("sub_live", "active", now, end)),
    );
    expect((await payPass()).status).toBe(200);
    const year = end + 365 * DAY;
    expect(row).toMatchObject({ id: "sub_live", expiresAt: year, pass: year });
    // Ni su renovación ni su cobro fallido acortan lo pagado con el pase…
    await subscriptionEvent(subBody("sub_live", "active", end, end + 30 * DAY));
    await subscriptionEvent(subBody("sub_live", "past_due", end, end + 30 * DAY));
    expect(row).toMatchObject({ id: "sub_live", expiresAt: year, pass: year });
    // …y al darse de baja queda solo el pase.
    await subscriptionEvent(subBody("sub_live", "canceled", end, end + 30 * DAY, end), "deleted");
    expect(row).toMatchObject({ id: null, expiresAt: year, pass: year });
  });

  it("pase con la suscripción ya cancelada: suelta su id; si Stripe falla, reintenta", async () => {
    row = { id: "sub_dead", expiresAt: now - 40 * DAY };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({}, 500));
    expect((await payPass()).status).toBe(502);
    expect(row.id).toBe("sub_dead");
    fetchMock.mockImplementation(async () => jsonResponse(subBody("sub_dead", "canceled", 1, 2, 2)));
    expect((await payPass()).status).toBe(200);
    expect(row.id).toBeNull();
    expect(row.expiresAt).toBeGreaterThanOrEqual(now + 365 * DAY);
  });

  it("la suscripción vigente sí baja con su cobro fallido y con su cancelación", async () => {
    const start = sec(now - DAY) * 1000;
    row = { id: "sub_1", expiresAt: sec(now + 29 * DAY) * 1000 };
    await subscriptionEvent(subBody("sub_1", "past_due", start, now + 29 * DAY));
    expect(row).toEqual({ id: "sub_1", expiresAt: start });
    row = { id: "sub_1", expiresAt: sec(now + 29 * DAY) * 1000 };
    await subscriptionEvent(subBody("sub_1", "canceled", start, now + 29 * DAY, now), "deleted");
    expect(row.expiresAt).toBe(sec(now) * 1000);
  });

  it("la renovación anual fallida no borra el pase aunque los periodos coincidan", async () => {
    const end = sec(now + 5 * DAY) * 1000;
    row = { id: "sub_y", expiresAt: end };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse(subBody("sub_y", "trialing", now, end)),
    );
    await payPass();
    const year = end + 365 * DAY;
    // Año bisiesto: el periodo de la suscripción termina incluso después.
    await subscriptionEvent(subBody("sub_y", "active", end, end + 366 * DAY));
    expect(row.expiresAt).toBe(end + 366 * DAY);
    await subscriptionEvent(subBody("sub_y", "past_due", end, end + 366 * DAY));
    expect(row).toMatchObject({ id: "sub_y", expiresAt: year });
    await subscriptionEvent(subBody("sub_y", "canceled", end, end + 366 * DAY, end + DAY), "deleted");
    expect(row).toMatchObject({ id: null, expiresAt: year });
  });

  it.each([true, false])(
    "una suscripción que termina después del pase lo devuelve al cancelarse (columna: %s)",
    async (column) => {
      hasPassColumn = column;
      const year = sec(now + 364 * DAY) * 1000;
      row = { id: null, expiresAt: year };
      await subscriptionEvent(subBody("sub_y", "active", now, now + 365 * DAY));
      expect(row.id).toBe("sub_y");
      await subscriptionEvent(subBody("sub_y", "canceled", now, now + 365 * DAY, now), "deleted");
      if (column) expect(row).toMatchObject({ id: null, expiresAt: year });
    },
  );

  it("cambiar de anual a mensual sí acorta cuando no hay pase", async () => {
    row = { id: "sub_1", expiresAt: now + 300 * DAY };
    await subscriptionEvent(subBody("sub_1", "active", now, now + 30 * DAY));
    expect(row.expiresAt).toBe(sec(now + 30 * DAY) * 1000);
  });

  it("la baja tras los reintentos no regala días", async () => {
    const paid = sec(now - 21 * DAY) * 1000;
    row = { id: "sub_1", expiresAt: paid };
    await subscriptionEvent(subBody("sub_1", "canceled", paid, now + 9 * DAY, now), "deleted");
    expect(row).toMatchObject({ id: "sub_1", expiresAt: paid });
  });

  it("al terminar la guardada pasa a la otra suscripción viva de la misma cuenta", async () => {
    row = { id: "sub_a", expiresAt: now + 365 * DAY };
    const ended = subBody("sub_a", "canceled", now, now + 365 * DAY, now);
    const other = { ...subBody("sub_b", "active", now, now + 30 * DAY), customer: "cus_2" };
    // La búsqueda de Stripe no distingue mayúsculas: "U1" es otra persona.
    const stranger = { ...subBody("sub_x", "active", now, now + 900 * DAY), metadata: { user_id: "U1" } };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      jsonResponse(
        String(input).includes("/subscriptions/search?")
          ? { data: [stranger, other] }
          : String(input).includes("/subscriptions?")
            ? { data: [] }
            : ended,
      ),
    );
    await post({ id: "e", type: "customer.subscription.deleted", data: { object: ended } });
    expect(row).toMatchObject({ id: "sub_b", expiresAt: sec(now + 30 * DAY) * 1000 });
    const upsert = queryMock.mock.calls.find((call) => String(call[0]).includes("INSERT INTO lecta_user_plan"));
    expect(upsert?.[1]?.[1]).toBe("cus_2");
  });

  it("si Stripe falla al buscar otras suscripciones, el aviso se reintenta", async () => {
    row = { id: "sub_a", expiresAt: now + 365 * DAY };
    const ended = subBody("sub_a", "canceled", now, now + 365 * DAY, now);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).includes("/subscriptions/search?") ? jsonResponse({}, 500) : jsonResponse(ended),
    );
    const res = await post({ id: "e", type: "customer.subscription.deleted", data: { object: ended } });
    expect(res.status).toBe(502);
    expect(row.id).toBe("sub_a");
  });

  const buy = (period: string) =>
    app.request(
      "/api/billing/checkout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ period }) },
      { ...env, STRIPE_PRICE_PASS_YEARLY_ID: "price_pass" },
    );

  it.each(["active", "trialing", "past_due", "unpaid", "paused"])(
    "no vende otra vez con una suscripción %s en Stripe",
    async (status) => {
      row = { id: null, expiresAt: null };
      getSessionMock.mockResolvedValue({ user: { id: "u1" } });
      const fetchMock = mockStripe({ url: "https://checkout.stripe.com/x" }, [{ id: "sub_old", status }]);
      for (const period of ["pass_yearly", "yearly"]) {
        const res = await buy(period);
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ code: "SUBSCRIPTION_ALIVE" });
      }
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/checkout/sessions"))).toBe(false);
    },
  );

  it("vende si no queda ninguna viva y no vende si Stripe no puede confirmarlo", async () => {
    row = { id: "sub_old", expiresAt: 5 };
    getSessionMock.mockResolvedValue({ user: { id: "u1" } });
    mockStripe({ url: "https://checkout.stripe.com/x" }, [{ id: "sub_i", status: "incomplete" }]);
    expect((await buy("yearly")).status).toBe(200);
    vi.restoreAllMocks();
    const failing = mockStripe({ url: "https://checkout.stripe.com/x" }, [], 500);
    expect((await buy("yearly")).status).toBe(502);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
