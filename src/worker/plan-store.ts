// Lectura y escritura del plan de cuenta (lecta_user_plan, migración 027).
// Los middlewares viven aparte (plan-middleware.ts) para que las pruebas
// puedan mockear `loadUserPlan` sin que la consulta pase por `withClient`.
import {
  effectivePlan,
  hasLectaPlus,
  normalizePlan,
  reverseTrialEndsAt,
  type UserPlan,
} from "../shared/plan";
import type { CompanionCoatId } from "../shared/companion-data";
import { createTtlCache } from "./ai";
import { isMissingColumnError, isMissingTableError, withClient, type WorkerEnv } from "./db";

type QueryClient = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

export type UserPlanSnapshot = {
  plan: UserPlan;
  starterCoat: string | null;
  expiresAt: number | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  /** Fin de la prueba inversa en curso (ms); null si la cuenta no está en prueba. */
  trialEndsAt: number | null;
  /** Fin de una prueba ya vencida con plan efectivo free; ausente si no aplica. */
  trialEndedAt?: number;
  /** true si la tabla aún no existe (42P01): el plan es un fail-open. */
  degraded: boolean;
};

const DEGRADED: UserPlanSnapshot = {
  plan: "founder_lifetime",
  starterCoat: null,
  expiresAt: null,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  trialEndsAt: null,
  degraded: true,
};

const FREE: UserPlanSnapshot = {
  plan: "free",
  starterCoat: null,
  expiresAt: null,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  trialEndsAt: null,
  degraded: false,
};

const TRIAL_ENDED_WINDOW_MS = 30 * 86_400_000;

const toStamp = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const toText = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/**
 * Plan efectivo de la cuenta. Sin fila → `free`. `lecta_plus` vencido más la
 * gracia → `free`. Sin tabla (42P01, worker desplegado antes que la 027) →
 * `founder_lifetime` con `degraded`. Cualquier otro error se propaga.
 * Dentro de una transacción ya abierta, `inTransaction` envuelve la lectura
 * en un SAVEPOINT: un 42P01 no debe abortar la transacción de quien llama.
 */
export async function getUserPlan(
  client: QueryClient,
  userId: string,
  opts: { inTransaction?: boolean; now?: number } = {},
): Promise<UserPlanSnapshot> {
  // Una sola consulta: la fecha de alta decide la prueba inversa cuando la
  // fila no da Lecta+ (sin fila, plan sale NULL → free).
  const sql =
    "SELECT p.plan, p.starter_coat, p.stripe_customer_id, p.stripe_subscription_id, p.plan_expires_at, " +
    '(extract(epoch from u."createdAt") * 1000)::INT8 AS user_created_at ' +
    'FROM "user" u LEFT JOIN lecta_user_plan p ON p.user_id = u.id WHERE u.id = $1';
  if (opts.inTransaction) await client.query("SAVEPOINT lecta_plan_read");
  let res: { rows?: Array<Record<string, unknown>> };
  try {
    res = (await client.query(sql, [userId])) as typeof res;
    if (opts.inTransaction) await client.query("RELEASE SAVEPOINT lecta_plan_read");
  } catch (err) {
    if (opts.inTransaction) await client.query("ROLLBACK TO SAVEPOINT lecta_plan_read");
    if (isMissingTableError(err)) return { ...DEGRADED };
    throw err;
  }
  const row = res.rows?.[0];
  if (!row) return { ...FREE };
  const now = opts.now ?? Date.now();
  const expiresAt = toStamp(row.plan_expires_at);
  let plan = effectivePlan(normalizePlan(row.plan), expiresAt, now);
  let trialEndsAt: number | null = null;
  let trialEndedAt: number | undefined;
  if (plan === "free") {
    const ends = reverseTrialEndsAt(toStamp(row.user_created_at));
    if (ends !== null && now < ends) {
      plan = "lecta_plus";
      trialEndsAt = ends;
    } else if (
      ends !== null &&
      now < ends + TRIAL_ENDED_WINDOW_MS &&
      !toText(row.stripe_subscription_id) &&
      !toText(row.stripe_customer_id)
    ) {
      // Solo quien nunca pagó y dentro de ~30 días: un ex suscriptor o una
      // cuenta de hace meses no vuelve a ver el resumen de la prueba.
      trialEndedAt = ends;
    }
  }
  return {
    plan,
    starterCoat: toText(row.starter_coat),
    expiresAt,
    stripeCustomerId: toText(row.stripe_customer_id),
    stripeSubscriptionId: toText(row.stripe_subscription_id),
    trialEndsAt,
    ...(trialEndedAt !== undefined ? { trialEndedAt } : {}),
    degraded: false,
  };
}

/**
 * Hasta cuándo cubre el pase de pago único (039). Consulta aparte para no
 * cargar `getUserPlan`, que corre en casi cada petición; null sin la columna.
 */
export async function readPassExpiresAt(client: QueryClient, userId: string): Promise<number | null> {
  try {
    const res = (await client.query(
      "SELECT pass_expires_at FROM lecta_user_plan WHERE user_id = $1",
      [userId],
    )) as { rows?: Array<{ pass_expires_at?: unknown }> };
    return toStamp(res.rows?.[0]?.pass_expires_at);
  } catch (err) {
    if (isMissingColumnError(err)) return null;
    throw err;
  }
}

// Caché por isolate (30 s) SOLO de resultados positivos: lecta_plus o
// founder_lifetime reales. Nunca `free` ni `degraded`: así quien acaba de
// pagar jamás ve un 402 por una copia vieja (el único retraso posible es el
// inverso: una baja tarda hasta 30 s en notarse). Se invalida al escribir
// plan (Stripe), pelaje o borrar la cuenta; otros isolates caducan solos.
const planCache = createTtlCache<UserPlanSnapshot>({ maxEntries: 500, ttlMs: 30_000 });

export function invalidateUserPlan(userId: string): void {
  planCache.delete(userId);
}

export function clearUserPlanCache(): void {
  planCache.clear();
}

/**
 * Única puerta para middlewares y rutas. `undefined` si no hay cadena de
 * conexión (withClient no abre nada): quien llama responde 503.
 */
export async function loadUserPlan(
  env: WorkerEnv,
  userId: string,
): Promise<UserPlanSnapshot | undefined> {
  const hit = planCache.get(userId);
  // Una prueba inversa vencida no espera los 30 s de la caché.
  if (hit && (hit.trialEndsAt === null || hit.trialEndsAt > Date.now())) return { ...hit };
  if (hit) planCache.delete(userId);
  const snapshot = await withClient(env, (client) => getUserPlan(client, userId));
  if (snapshot && !snapshot.degraded && hasLectaPlus(snapshot.plan)) {
    planCache.set(userId, { ...snapshot });
  }
  return snapshot;
}

export type StarterCoatResult = "written" | "exists" | "unavailable";

/** Escribe el pelaje inicial una sola vez (solo si aún es NULL). */
export async function setStarterCoat(
  client: QueryClient,
  userId: string,
  coat: CompanionCoatId,
  now = Date.now(),
): Promise<StarterCoatResult> {
  try {
    const res = (await client.query(
      `INSERT INTO lecta_user_plan (user_id, plan, starter_coat, created_at, updated_at)
       VALUES ($1, 'free', $2, $3, $3)
       ON CONFLICT (user_id) DO UPDATE SET starter_coat = EXCLUDED.starter_coat,
         updated_at = EXCLUDED.updated_at
       WHERE lecta_user_plan.starter_coat IS NULL
       RETURNING starter_coat`,
      [userId, coat, now],
    )) as { rows?: unknown[] };
    invalidateUserPlan(userId);
    return (res.rows?.length ?? 0) > 0 ? "written" : "exists";
  } catch (err) {
    if (isMissingTableError(err)) return "unavailable";
    throw err;
  }
}

export type StripePlanPatch = {
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  /** Olvida la `sub_...` guardada: ya terminó y lo que queda es un pase. */
  clearSubscription?: boolean;
  planExpiresAt: number | null;
  /** `event.created` de Stripe en ms: un evento más viejo que el aplicado se ignora. */
  eventCreated?: number;
};

/**
 * Única escritura de plan desde Stripe: deja `lecta_plus` con su
 * vencimiento. Nunca rebaja a un `founder_lifetime`. El paso a `free` lo
 * decide solo `getUserPlan` con la gracia. Devuelve false si el WHERE de
 * orden descartó el evento por viejo.
 */
export async function upsertPlanFromStripe(
  client: QueryClient,
  userId: string,
  patch: StripePlanPatch,
  now = Date.now(),
): Promise<boolean> {
  const base = [
    userId,
    patch.stripeCustomerId ?? null,
    patch.stripeSubscriptionId ?? null,
    patch.planExpiresAt,
    now,
  ];
  const subSet = patch.clearSubscription
    ? "stripe_subscription_id = NULL"
    : "stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, lecta_user_plan.stripe_subscription_id)";
  const setCommon = `
       plan = CASE WHEN lecta_user_plan.plan = 'founder_lifetime'
                   THEN lecta_user_plan.plan ELSE 'lecta_plus' END,
       stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, lecta_user_plan.stripe_customer_id),
       ${subSet},
       plan_expires_at = EXCLUDED.plan_expires_at,
       updated_at = EXCLUDED.updated_at`;
  let applied = true;
  const legacy = () =>
    client.query(
      `INSERT INTO lecta_user_plan
       (user_id, plan, stripe_customer_id, stripe_subscription_id, plan_expires_at, created_at, updated_at)
     VALUES ($1, 'lecta_plus', $2, $3, $4, $5, $5)
     ON CONFLICT (user_id) DO UPDATE SET${setCommon}`,
      base,
    );
  if (patch.eventCreated === undefined) {
    await legacy();
  } else {
    // Savepoint: un 42703 (034 sin aplicar) no debe envenenar la transacción.
    await client.query("SAVEPOINT stripe_order");
    try {
      const res = (await client.query(
        `INSERT INTO lecta_user_plan
       (user_id, plan, stripe_customer_id, stripe_subscription_id, plan_expires_at, created_at, updated_at, stripe_event_created)
     VALUES ($1, 'lecta_plus', $2, $3, $4, $5, $5, $6)
     ON CONFLICT (user_id) DO UPDATE SET${setCommon},
       stripe_event_created = EXCLUDED.stripe_event_created
     WHERE lecta_user_plan.stripe_event_created IS NULL
        OR lecta_user_plan.stripe_event_created <= EXCLUDED.stripe_event_created
     RETURNING user_id`,
        [...base, patch.eventCreated],
      )) as { rows?: unknown[] };
      // Sin fila devuelta, el WHERE descartó el evento por viejo.
      applied = (res.rows?.length ?? 0) > 0;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      await client.query("ROLLBACK TO SAVEPOINT stripe_order");
      await legacy();
    }
  }
  invalidateUserPlan(userId);
  return applied;
}
