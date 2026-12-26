// API REST de Stripe sin SDK (docs/designs/2026-11-12-planes-y-landing.md).
// Módulo sin dependencias de sesión: lo usan billing.ts y auth.ts (borrado de
// cuenta) sin crear un ciclo auth → billing → session → auth.
import type { WorkerEnv } from "./db";
import { loadUserPlan } from "./plan-store";

export const STRIPE_API = "https://api.stripe.com/v1";
export const STRIPE_VERSION = "2025-03-31.basil";

// ---------- Llamadas a la API REST de Stripe ----------

export async function stripeRequest(
  env: WorkerEnv,
  method: "GET" | "POST" | "DELETE",
  path: string,
  form?: Record<string, string>,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${STRIPE_API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${env.STRIPE_SECRET_KEY ?? ""}`,
      "stripe-version": STRIPE_VERSION,
      ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, body };
}

export type StripeSubscription = {
  id?: string;
  customer?: string;
  status?: string;
  ended_at?: number | null;
  metadata?: Record<string, string>;
  items?: {
    data?: Array<{
      current_period_start?: number;
      current_period_end?: number;
      price?: { recurring?: { interval?: string } };
    }>;
  };
};

/** Aún puede cobrarse o reactivarse. `incomplete` no: su primer pago falló y caduca sola. */
const LIVE_STATUSES = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);

/**
 * Suscripciones vivas de una cuenta. La fila del plan solo recuerda una, y dos
 * Checkout abiertos a la vez crean dos clientes de Stripe distintos: además del
 * listado del cliente (inmediato) busca por `metadata.user_id`, que Stripe
 * indexa en cerca de un minuto. Lanza si Stripe no puede responder.
 */
export async function listLiveSubscriptions(
  env: WorkerEnv,
  userId: string,
  customerId: string | null,
): Promise<StripeSubscription[]> {
  const found = new Map<string, StripeSubscription>();
  const collect = (body: Record<string, unknown>, mine: (sub: StripeSubscription) => boolean) => {
    for (const sub of (body.data ?? []) as StripeSubscription[]) {
      if (sub.id && LIVE_STATUSES.has(sub.status ?? "") && mine(sub)) found.set(sub.id, sub);
    }
  };
  if (customerId) {
    const query = new URLSearchParams({ customer: customerId, limit: "100" });
    const listed = await stripeRequest(env, "GET", `/subscriptions?${query}`);
    const code = (listed.body.error as { code?: string } | undefined)?.code;
    if (!listed.ok && code !== "resource_missing") throw new Error("Stripe no respondió");
    collect(listed.body, () => true);
  }
  if (/^[\w-]+$/.test(userId)) {
    const query = new URLSearchParams({ query: `metadata["user_id"]:"${userId}"`, limit: "100" });
    const searched = await stripeRequest(env, "GET", `/subscriptions/search?${query}`);
    if (!searched.ok) {
      // Un rechazo fijo (clave sin permiso, búsqueda no disponible) no debe
      // bloquear para siempre las compras ni el borrado de la cuenta.
      if (searched.status === 429 || searched.status >= 500) throw new Error("Stripe no respondió");
      console.error("Stripe rechazó la búsqueda de suscripciones:", searched.status);
    }
    // La búsqueda ignora mayúsculas y el id de usuario no.
    collect(searched.body, (sub) => sub.metadata?.user_id === userId);
  }
  return [...found.values()];
}

/**
 * Cancela la suscripción al borrar la cuenta. Cuenta como éxito si Stripe ya
 * no la tiene (404 / resource_missing) o si ya estaba cancelada; lanza ante
 * cualquier otro error para abortar el borrado.
 */
export async function cancelSubscriptionForDeletion(
  env: WorkerEnv,
  subscriptionId: string,
): Promise<void> {
  const result = await stripeRequest(env, "DELETE", `/subscriptions/${subscriptionId}`);
  if (result.ok) return;
  const error = (result.body.error ?? {}) as { code?: string; message?: string };
  const alreadyGone =
    result.status === 404 ||
    error.code === "resource_missing" ||
    /canceled/i.test(error.message ?? "");
  if (alreadyGone) return;
  throw new Error("No se pudo cancelar tu suscripción. Inténtalo de nuevo antes de eliminar la cuenta.");
}

/**
 * Antes de borrar la cuenta: cancela en Stripe todas sus suscripciones. Un
 * periodo vencido no significa que haya terminado: con el cobro fallido
 * (`past_due`) sigue viva y Stripe reintenta, así que siempre se le pregunta.
 * Lanza (y aborta el borrado) solo ante un error real de Stripe.
 */
export async function cancelBillingForDeletion(
  env: WorkerEnv,
  userId: string,
): Promise<void> {
  const plan = await loadUserPlan(env, userId);
  if (!plan?.stripeSubscriptionId && !plan?.stripeCustomerId) return;
  if (plan.stripeSubscriptionId) {
    await cancelSubscriptionForDeletion(env, plan.stripeSubscriptionId);
  }
  const live = await listLiveSubscriptions(env, userId, plan.stripeCustomerId).catch(() => {
    throw new Error("No se pudo revisar tus suscripciones. Inténtalo de nuevo antes de eliminar la cuenta.");
  });
  for (const sub of live) {
    if (sub.id && sub.id !== plan.stripeSubscriptionId) await cancelSubscriptionForDeletion(env, sub.id);
  }
}
