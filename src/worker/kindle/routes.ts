// Rutas del portal Kindle y dispositivos E-ink para Lecta.
// Servidas íntegramente con HTML/CSS ligero generado en el Cloudflare Worker.

import { Hono, type Context } from "hono";
import { getCookie, setSignedCookie } from "hono/cookie";
import { getConnectionString, isMissingColumnError, withClient, type WorkerEnv } from "../db";
import { getSession } from "../session";
import { loadUserPlan } from "../plan-store";
import {
  LECTA_PLUS_ERROR,
  LECTA_PLUS_REQUIRED,
  createRequireKindlePlan,
} from "../plan-middleware";
import { hasLectaPlus } from "../../shared/plan";
import { createScopedAuth, closePoolSafe } from "../auth";
import { checkAuthRateLimit, isCrossSiteForm } from "../auth-rate-limit";
import { findEntries, findEntriesForForms } from "../lexicon";
import { createEmptyCard, fsrs, generatorParameters, Rating, type Card } from "ts-fsrs";
import { cardDueTomorrow, FSRS_STEPS } from "../../shared/first-review";

// Retención del ritmo «Equilibrado» (RETENTION_BY_HORIZON.standard del cliente).
const KINDLE_REQUEST_RETENTION = 0.9;
// Glosario del artefacto kcache: prioriza palabras raras/frontera (zipf < 4.2 o sin zipf)
// con glosa recortada y tope acotado para preservar el presupuesto de bytes en R2.
const KINDLE_GLOSS_MAX_CHARS = 90;
const KINDLE_GLOSS_MAX_ZIPF = 4.2;
export const KINDLE_GLOSS_MAX_ENTRIES = 250;
// Lemas del usuario que se miden en el catálogo para estimar θ (antesala).
const KINDLE_THETA_SAMPLE = 300;
// Lote de formas por llamada a findEntriesForForms (que corta a 2000 internamente).
// Debe ser <= ese tope: en capítulos densos, pasar todo de una vez dejaría fuera
// las palabras frecuentes más allá de la posición 2000 (revisión 2026-11-17).
const KINDLE_GLOSS_BATCH_SIZE = 500;
import {
  estimateThetaFromD1Knowledge,
  kindleThetaRecords,
  extractChapterPrepCandidates,
  extractPageWords,
  extractCompactContextSentence,
  formatChapterHtmlForMode,
  getEpubChapter,
  getEpubResource,
  normalizeKindleLanguage,
  paginateChapter,
  parseEpub,
  selectKindleChapterPrimingWords,
  stripHtml,
  applyHighlights,
  wrapWordsWithLinks,
  type ChapterResult,
  type KindleMargin,
  type KindleUserLexicalState,
} from "./epub-reader";
import { ENGLISH_CORE_LEXICON } from "../../shared/english-core-lexicon";
import { calibrationBankZipf } from "../../shared/calibration-bank";
import { isHashLikeIdentifier, humanizeFilename } from "../../shared/epub-meta";
import {
  KINDLE_CSS,
  KINDLE_CSS_PATH,
  escapeHtml,
  renderHomeView,
  renderKindleChapterPrimingView,
  renderKindleLinkView,
  renderKindlePlanRequiredView,
  renderKindleTocView,
  renderLoginView,
  renderReaderView,
  renderLookupView,
  renderPracticeView,
  renderKindleSettingsView,
  type KindleBookItem,
  type KindleUser,
  type InlineLookupResult,
} from "./views";
import {
  KINDLE_FONT_FAMILIES,
  kindlePreviewSampleHtml,
  hasKindleTheme,
  normalizeKindlePrefs,
  prefsFromRow,
  type KindlePrefs,
} from "../../shared/kindle-prefs";
import {
  getCachedChapter,
  getCachedResource,
  putCachedChapter,
  putCachedResource,
  type CachedChapter,
} from "./cache";
import { createTimer, type KindleTimer } from "./timing";

/** Reutiliza la sesión ya resuelta por requireKindlePlan / requireLectaPlus
 * para evitar instanciar pg.Pool + Kysely + Better Auth dos veces por request. */
async function resolveKindleSession(c: Context<{ Bindings: WorkerEnv }>) {
  const cached = (c.get as (k: string) => unknown)("session") as
    | Awaited<ReturnType<typeof getSession>>
    | undefined;
  return cached ?? (await getSession(c));
}

const VALID_KINDLE_FONT_FAMILIES = new Set<string>(KINDLE_FONT_FAMILIES);

export interface KindleCodeRecord {
  code: string;
  status: "pending" | "linked" | "consumed";
  userId: string | null;
  sessionToken: string | null;
  createdAt: number;
  expiresAt: number;
  redirectUrl?: string;
  userToken?: string | null;
}

export type KindleLinkRecord = KindleCodeRecord;

// Respaldo en memoria para tests unitarios y dev sin conexión pg configurada
export const memoryCodeStore = new Map<string, KindleCodeRecord>();

const SAFE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Sin I/1/O/0 para evitar confusión en tinta electrónica
const CODE_TTL_SECONDS = 600; // 10 minutos
const STATUS_LIMIT_PER_MINUTE = 20;

// Solo permite volver a rutas internas del portal: cualquier URL
// absoluta, «//host» o barra invertida cae a la biblioteca.
export function safeKindleReturn(raw: unknown, fallback = "/k"): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 512) return fallback;
  if (!(s.startsWith("/k") || s.startsWith("/kindle"))) return fallback;
  if (s.includes("//") || s.includes("\\")) return fallback;
  return s;
}

function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// La opción correcta depende del usuario: quien responde no la puede
// adivinar por posición, y el POST la recalcula en el servidor.
export function correctKeyFor(userId: string, word: string, qIndex: number): "A" | "B" | "C" {
  return (["A", "B", "C"] as const)[fnv1a32(`${userId}:${word}:${qIndex}`) % 3];
}

// Réplica en SQL de isReviewDueWord (src/client/lib/fsrs.ts): introducida
// (reps > 0 o presented_at) y vencida (card->>'due' <= ahora).
// Marcadores: $1 = user_id, $2 = ISO 8601 de «ahora».
export const KINDLE_DUE_SQL =
  "deleted = false AND " +
  "(COALESCE(card->>'reps','0') <> '0' OR COALESCE(presented_at,0) > 0) AND " +
  "(card IS NULL OR card->>'due' <= $2)";

// Al volver a guardar, la tarjeta «vence mañana» solo entra si la palabra
// nunca se vio; una ya presentada o repasada conserva la suya.
const KINDLE_FIRST_CARD_SQL =
  "CASE WHEN excluded.card IS NOT NULL AND lecta_user_words.presented_at IS NULL " +
  "AND COALESCE(lecta_user_words.card->>'reps','0') = '0' " +
  "THEN excluded.card ELSE lecta_user_words.card END";

// ── Preferencias de lectura por cuenta (K2) ───────────────────────────────

/** Lee lecta_kindle_prefs; si la tabla aún no existe (migración pendiente)
 * o falla la consulta, devuelve los defaults — la lectura nunca se cae.
 * `persisted` distingue una fila real de los defaults: solo una fila real
 * debe ganarle a las cookies del dispositivo. */
export async function loadKindlePrefs(
  env: WorkerEnv,
  userId: string,
): Promise<{ prefs: KindlePrefs; persisted: boolean; themePersisted: boolean }> {
  const base = "font_family, font_size, line_height, margin, align, approach, layout";
  const read = (client: Parameters<Parameters<typeof withClient>[1]>[0], cols: string) =>
    client
      .query<Record<string, unknown>>(
        `SELECT ${cols} FROM lecta_kindle_prefs WHERE user_id = $1`,
        [userId],
      )
      .then((res): Record<string, unknown> | null => res.rows[0] ?? null);
  const result = await withClient(env, async (client) => {
    try {
      return { row: await read(client, `${base}, theme`), themeColumn: true };
    } catch (err) {
      // Sin la migración 037 la columna no existe: se lee lo demás.
      if (!isMissingColumnError(err)) return { row: null, themeColumn: false };
      return {
        row: await read(client, base).catch((): null => null),
        themeColumn: false,
      };
    }
  });
  const row = result?.row ?? null;
  return {
    prefs: prefsFromRow(row),
    persisted: row != null,
    // Solo una fila con la columna le gana a la cookie del dispositivo.
    themePersisted: row != null && result?.themeColumn === true,
  };
}

/** Fondo invertido para pantallas sin `/k/read` (estantería, diccionario,
 * práctica): lee la fila de la cuenta (una consulta por clave primaria). */
async function kindleInvertedFor(
  c: Context<{ Bindings: WorkerEnv }>,
  userId: string | null | undefined,
): Promise<boolean> {
  const { prefs, themePersisted } = userId
    ? await loadKindlePrefs(c.env, userId)
    : { prefs: normalizeKindlePrefs({}), themePersisted: false };
  return resolveKindleInverted({
    rawInvert: c.req.query("invert"),
    prefs,
    themePersisted,
    cookieHeader: c.req.header("cookie"),
  });
}

/** Fondo invertido: parámetro explícito > cuenta (si la fila trae la
 * columna) > cookie del dispositivo > claro. */
export function resolveKindleInverted(opts: {
  rawInvert?: string | null | undefined;
  prefs: KindlePrefs;
  themePersisted: boolean;
  cookieHeader?: string | null | undefined;
}): boolean {
  if (opts.rawInvert === "1") return true;
  if (opts.rawInvert === "0") return false;
  if (opts.themePersisted) return opts.prefs.theme === "inverted";
  return (opts.cookieHeader ?? "").includes("lecta_k_invert=1");
}

/** UPSERT en lecta_kindle_prefs. Devuelve false si la tabla no existe o la
 * escritura falla, para que el caller responda 503 en vez de crashear. */
async function persistKindlePrefs(
  env: WorkerEnv,
  userId: string,
  prefs: KindlePrefs,
  opts: { themeProvided: boolean } = { themeProvided: true },
): Promise<boolean> {
  const now = Date.now();
  const common = [
    userId,
    prefs.fontFamily,
    prefs.fontSize,
    prefs.lineHeight,
    prefs.margin,
    prefs.align,
    prefs.approach,
    prefs.layout,
    now,
  ];
  const ok = await withClient(env, async (client) => {
    try {
      // Un cliente que no manda `theme` no pisa el fondo guardado.
      await client.query(
        `INSERT INTO lecta_kindle_prefs
           (user_id, font_family, font_size, line_height, margin, align, approach, layout, updated_at, synced_at, theme)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10)
         ON CONFLICT (user_id) DO UPDATE SET
           font_family = excluded.font_family,
           font_size = excluded.font_size,
           line_height = excluded.line_height,
           margin = excluded.margin,
           align = excluded.align,
           approach = excluded.approach,
           layout = excluded.layout,
           updated_at = excluded.updated_at,
           synced_at = excluded.synced_at,
           theme = CASE WHEN $11 THEN excluded.theme ELSE lecta_kindle_prefs.theme END`,
        [...common, prefs.theme, opts.themeProvided],
      );
      return true;
    } catch (err) {
      if (!isMissingColumnError(err)) return false;
      // Sin la migración 037: se guardan los otros ajustes y el fondo se queda en la cookie.
      return client
        .query(
          `INSERT INTO lecta_kindle_prefs
             (user_id, font_family, font_size, line_height, margin, align, approach, layout, updated_at, synced_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
           ON CONFLICT (user_id) DO UPDATE SET
             font_family = excluded.font_family,
             font_size = excluded.font_size,
             line_height = excluded.line_height,
             margin = excluded.margin,
             align = excluded.align,
             approach = excluded.approach,
             layout = excluded.layout,
             updated_at = excluded.updated_at,
             synced_at = excluded.synced_at`,
          common,
        )
        .then(() => true)
        .catch(() => false);
    }
  });
  return ok === true;
}

/** API JSON para el panel «Tu Kindle» del celular (K8). */
export async function handleKindlePrefsApiGet(c: Context<{ Bindings: WorkerEnv }>) {
  const session = await resolveKindleSession(c);
  if (!session?.user?.id) {
    return c.json({ error: "Inicia sesión para ver tus ajustes de Kindle." }, 401);
  }
  const { prefs, persisted } = await loadKindlePrefs(c.env, session.user.id);
  return c.json({ prefs, persisted });
}

export async function handleKindlePrefsApiPut(c: Context<{ Bindings: WorkerEnv }>) {
  const session = await resolveKindleSession(c);
  if (!session?.user?.id) {
    return c.json({ error: "Inicia sesión para guardar tus ajustes de Kindle." }, 401);
  }
  const body = (await c.req.json().catch(() => null)) as { prefs?: unknown } | null;
  const prefs = normalizeKindlePrefs(body?.prefs ?? body);
  const ok = await persistKindlePrefs(c.env, session.user.id, prefs, {
    themeProvided: hasKindleTheme(body?.prefs ?? body),
  });
  if (!ok) {
    return c.json(
      { error: "El servicio de ajustes no está disponible todavía. Intenta de nuevo en unos minutos." },
      503,
    );
  }
  return c.json({ ok: true, prefs });
}

/** /k/ajustes — formulario server-rendered, funciona sin JavaScript.
 * Las rutas se registran más abajo, junto al resto del portal. */
async function kindleSettingsGet(c: Context<{ Bindings: WorkerEnv }>) {
  const session = await resolveKindleSession(c);
  if (!session?.user?.id) {
    return c.redirect("/k/login?returnTo=" + encodeURIComponent("/k/ajustes"));
  }
  const user: KindleUser = {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
  };
  const { prefs, themePersisted } = await loadKindlePrefs(c.env, session.user.id);
  const returnTo = safeKindleReturn(c.req.query("returnTo"), "/k/ajustes");
  const inverted = resolveKindleInverted({
    prefs,
    themePersisted,
    cookieHeader: c.req.header("cookie"),
  });
  return c.html(
    renderKindleSettingsView({
      user,
      prefs: { ...prefs, theme: inverted ? "inverted" : "normal" },
      inverted,
      returnTo,
      saved: c.req.query("saved") === "1",
      error: null,
    }),
  );
}

async function kindleSettingsPost(c: Context<{ Bindings: WorkerEnv }>) {
  const session = await resolveKindleSession(c);
  if (!session?.user?.id) {
    return c.redirect("/k/login?returnTo=" + encodeURIComponent("/k/ajustes"), 303);
  }
  const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
  const prefs = normalizeKindlePrefs({
    fontFamily: form["fontFamily"],
    fontSize: form["fontSize"],
    lineHeight: form["lineHeight"],
    margin: form["margin"],
    align: form["align"],
    approach: form["approach"],
    layout: form["layout"],
    theme: form["theme"],
  });
  const returnTo = safeKindleReturn(form["returnTo"], "/k/ajustes");
  const ok = await persistKindlePrefs(c.env, session.user.id, prefs, {
    themeProvided: hasKindleTheme({ theme: form["theme"] }),
  });
  if (!ok) {
    return c.html(
      renderKindleSettingsView({
        prefs,
        returnTo,
        inverted: prefs.theme === "inverted",
        saved: false,
        error: "No pudimos guardar los ajustes ahora. Intenta de nuevo en unos minutos.",
      }),
      503,
    );
  }
  // Reflejar layout y margen en las cookies del dispositivo para los enlaces.
  c.header(
    "Set-Cookie",
    `lecta_k_layout=${prefs.layout}; Path=/; Max-Age=31536000; SameSite=Lax`,
    { append: true },
  );
  c.header(
    "Set-Cookie",
    `lecta_k_margin=${prefs.margin}; Path=/; Max-Age=31536000; SameSite=Lax`,
    { append: true },
  );
  if (hasKindleTheme({ theme: form["theme"] })) {
    c.header(
      "Set-Cookie",
      `lecta_k_invert=${prefs.theme === "inverted" ? "1" : "0"}; Path=/; Max-Age=31536000; SameSite=Lax`,
      { append: true },
    );
  }
  const target = `${returnTo}${returnTo.includes("?") ? "&" : "?"}saved=1`;
  return c.redirect(target, 303);
}

// Recursos del EPUB que el navegador E-ink puede recibir. Nada de HTML,
// XHTML ni SVG: un recurso activo same-origin en /k sería XSS.
export const SAFE_EPUB_ASSET_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "font/woff2",
  "font/woff",
  "font/ttf",
  "font/otf",
]);

/** Sin scripts por defecto: las vistas que llevan uno piden su nonce. */
export const KINDLE_HTML_CSP =
  "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'none'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** Variante embebible solo desde el mismo origen. El portal /k entero la usa
 * porque la vista previa (/k/preview + panel «Tu Kindle») navega entre sus
 * páginas dentro del iframe; 'none' rompería cada enlace interno con
 * «rechazó la conexión». 'self' sigue bloqueando el clickjacking externo. */
export const KINDLE_HTML_CSP_FRAMED = KINDLE_HTML_CSP.replace(
  "frame-ancestors 'none'",
  "frame-ancestors 'self'",
);

const scriptNonces = new WeakMap<Request, string>();

/** Nonce de la petición para el <script> de la vista. La cabecera lo lee después. */
function kindleScriptNonce(request: Request): string {
  let nonce = scriptNonces.get(request);
  if (!nonce) {
    nonce = crypto.randomUUID().replace(/-/g, "");
    scriptNonces.set(request, nonce);
  }
  return nonce;
}

export function kindleHtmlCspFor(path: string, request?: Request): string {
  const base = path.startsWith("/k") ? KINDLE_HTML_CSP_FRAMED : KINDLE_HTML_CSP;
  const nonce = request && scriptNonces.get(request);
  // Con nonce, un navegador actual ignora 'unsafe-inline'; queda para los
  // Kindle viejos, que no entienden nonces y perderían los scripts propios.
  return nonce
    ? base.replace("script-src 'none'", `script-src 'nonce-${nonce}' 'unsafe-inline'`)
    : base;
}

// Límite por IP y por isolate para la consulta de estado: el código es
// corto y el endpoint entrega una sesión, así que no puede ser un oráculo
// sin freno. No sustituye a la expiración del código, la acompaña.
const statusBuckets = new Map<string, { minute: number; count: number }>();

export function allowKindleStatus(ip: string, now = Date.now()): boolean {
  const minute = Math.floor(now / 60_000);
  let bucket = statusBuckets.get(ip);
  if (!bucket) {
    if (statusBuckets.size >= 5_000) statusBuckets.clear();
    bucket = { minute, count: 0 };
  }
  if (bucket.minute !== minute) {
    bucket.minute = minute;
    bucket.count = 0;
  }
  bucket.count += 1;
  statusBuckets.set(ip, bucket);
  return bucket.count <= STATUS_LIMIT_PER_MINUTE;
}

/** Solo para pruebas: deja el limitador como recién arrancado. */
export function resetKindleStatusLimiter(): void {
  statusBuckets.clear();
}

const VALID_MARGINS = new Set<KindleMargin>(["sm", "md", "lg"]);

export function normalizeMargin(value?: string | null): KindleMargin {
  if (value && VALID_MARGINS.has(value as KindleMargin)) {
    return value as KindleMargin;
  }
  return "md";
}

export function generateFourCharKindleCode(): string {
  let code = "";
  const randomBytes = new Uint8Array(4);
  crypto.getRandomValues(randomBytes);
  for (let i = 0; i < 4; i++) {
    code += SAFE_CHARS[randomBytes[i] % SAFE_CHARS.length];
  }
  return code;
}

export function cleanExpiredKindleCodes() {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [code, rec] of memoryCodeStore.entries()) {
    if (rec.expiresAt < nowSec) {
      memoryCodeStore.delete(code);
    }
  }
}

export async function createKindleLinkCode(
  customCode?: string,
  env?: WorkerEnv,
): Promise<KindleCodeRecord> {
  const nowSec = Math.floor(Date.now() / 1000);
  const code = (customCode ?? generateFourCharKindleCode()).toUpperCase();
  const record: KindleCodeRecord = {
    code,
    status: "pending",
    userId: null,
    sessionToken: null,
    userToken: null,
    createdAt: nowSec,
    expiresAt: nowSec + CODE_TTL_SECONDS,
  };

  if (memoryCodeStore.size >= 500) {
    cleanExpiredKindleCodes();
    while (memoryCodeStore.size >= 500) {
      const oldest = memoryCodeStore.keys().next().value;
      if (oldest === undefined) break;
      memoryCodeStore.delete(oldest);
    }
  }
  memoryCodeStore.set(code, record);

  if (env && getConnectionString(env)) {
    try {
      await withClient(env, async (client) => {
        await client.query("DELETE FROM kindle_link_codes WHERE expires_at < $1", [nowSec]);
        await client.query(
          `INSERT INTO kindle_link_codes (code, status, user_id, session_token, created_at, expires_at)
           VALUES ($1, 'pending', NULL, NULL, $2, $3)
           ON CONFLICT(code) DO UPDATE SET status = 'pending', user_id = NULL, session_token = NULL, created_at = excluded.created_at, expires_at = excluded.expires_at`,
          [code, nowSec, record.expiresAt],
        );
      });
    } catch {
      // Fallback a memoria
    }
  }


  return record;
}

export async function linkKindleCodeFromMobile(params: {
  code: string;
  userId: string;
  sessionToken: string;
  redirectUrl?: string;
  env?: WorkerEnv;
}): Promise<{ ok: boolean; error?: string; redirectUrl?: string }> {
  const cleanCode = params.code.trim().toUpperCase();
  const nowSec = Math.floor(Date.now() / 1000);

  if (!/^[A-Z0-9]{4}$/.test(cleanCode)) {
    return { ok: false, error: "El código debe tener 4 caracteres." };
  }

  // 1. Intentar actualizar en Postgres si está disponible
  if (params.env && getConnectionString(params.env)) {
    try {
      const res = await withClient(params.env, async (client) => {
        const queryRes = await client.query(
          `SELECT code, status, expires_at FROM kindle_link_codes WHERE code = $1 LIMIT 1`,
          [cleanCode],
        );
        const row = queryRes.rows[0];
        if (!row) return null;
        if ((row.expires_at != null && Number(row.expires_at) < nowSec) || (row.status && row.status !== "pending")) {
          return { error: "Código expirado o ya utilizado." };
        }
        await client.query(
          `UPDATE kindle_link_codes
           SET status = 'linked', user_id = $1, session_token = $2
           WHERE code = $3`,
          [params.userId, params.sessionToken, cleanCode],
        );
        return { ok: true };
      });

      if (res?.error) {
        return { ok: false, error: res.error };
      }
      if (res?.ok) {
        const mem = memoryCodeStore.get(cleanCode);
        if (mem) {
          mem.status = "linked";
          mem.userId = params.userId;
          mem.sessionToken = params.sessionToken;
          mem.userToken = params.sessionToken;
          if (params.redirectUrl) mem.redirectUrl = params.redirectUrl;
        } else {
          memoryCodeStore.set(cleanCode, {
            code: cleanCode,
            status: "linked",
            userId: params.userId,
            sessionToken: params.sessionToken,
            userToken: params.sessionToken,
            createdAt: nowSec,
            expiresAt: nowSec + CODE_TTL_SECONDS,
            redirectUrl: params.redirectUrl,
          });
        }
        return { ok: true, redirectUrl: params.redirectUrl };
      }
    } catch {
      // Fallback a memoria
    }
  }

  // 2. Fallback en memoria (tests unitarios o dev local sin migración corrida)
  const memRecord = memoryCodeStore.get(cleanCode);
  if (!memRecord || (memRecord.expiresAt && memRecord.expiresAt < nowSec) || memRecord.status !== "pending") {
    return { ok: false, error: "Código inválido o expirado." };
  }

  memRecord.status = "linked";
  memRecord.userId = params.userId;
  memRecord.sessionToken = params.sessionToken;
  memRecord.userToken = params.sessionToken;
  if (params.redirectUrl) memRecord.redirectUrl = params.redirectUrl;
  return { ok: true, redirectUrl: params.redirectUrl };
}

export async function consumeLinkedKindleCode(
  code?: string,
  env?: WorkerEnv,
): Promise<{ status: "pending" | "linked" | "expired" | "not_found"; sessionToken?: string; userId?: string; redirectUrl?: string }> {
  const cleanCode = (code || "").trim().toUpperCase();
  const nowSec = Math.floor(Date.now() / 1000);

  type ConsumeOutcome =
    | { row: { session_token: string | null; user_id: string | null } }
    | { expired: true }
    | { gone: true }
    | { pending: true }
    | { missing: true };

  const takeMemory = (): { status: "pending" | "linked" | "expired" | "not_found"; sessionToken?: string; userId?: string; redirectUrl?: string } => {
    const mem = memoryCodeStore.get(cleanCode);
    if (!mem) return { status: "not_found" };
    if (mem.expiresAt && mem.expiresAt < nowSec) {
      memoryCodeStore.delete(cleanCode);
      return { status: "expired" };
    }
    if (mem.status === "linked" && (mem.sessionToken || mem.userToken)) {
      const sessionToken = (mem.sessionToken || mem.userToken) as string;
      memoryCodeStore.delete(cleanCode);
      return {
        status: "linked",
        sessionToken,
        userId: mem.userId ?? undefined,
        redirectUrl: mem.redirectUrl,
      };
    }
    if (mem.status !== "pending") {
      memoryCodeStore.delete(cleanCode);
      return { status: "not_found" };
    }
    return { status: "pending" };
  };

  // 1. Postgres: DELETE ... RETURNING consume el código exactamente una
  // vez. Si el código no vive en Postgres, se sigue con la memoria.
  if (env && getConnectionString(env)) {
    try {
      const outcome = await withClient<ConsumeOutcome>(env, async (client) => {
        const consumed = await client.query<{
          session_token: string | null;
          user_id: string | null;
        }>(
          `DELETE FROM kindle_link_codes
           WHERE code = $1 AND status = 'linked' AND expires_at >= $2
           RETURNING session_token, user_id`,
          [cleanCode, nowSec],
        );
        if (consumed.rows[0]) return { row: consumed.rows[0] };
        const state = await client.query<{
          status: string;
          expires_at: number | string | null;
        }>(
          `SELECT status, expires_at FROM kindle_link_codes WHERE code = $1 LIMIT 1`,
          [cleanCode],
        );
        const row = state.rows[0];
        if (!row) return { missing: true };
        if (row.expires_at != null && Number(row.expires_at) < nowSec) {
          await client.query(
            `DELETE FROM kindle_link_codes WHERE code = $1`,
            [cleanCode],
          );
          return { expired: true };
        }
        if (row.status !== "pending") {
          await client.query(
            `DELETE FROM kindle_link_codes WHERE code = $1`,
            [cleanCode],
          );
          return { gone: true };
        }
        return { pending: true };
      });

      if (outcome && "row" in outcome) {
        const record = outcome.row;
        if (!record.session_token) return { status: "not_found" };
        const mem = memoryCodeStore.get(cleanCode);
        memoryCodeStore.delete(cleanCode);
        return {
          status: "linked",
          sessionToken: record.session_token,
          userId: record.user_id ?? undefined,
          redirectUrl: mem?.redirectUrl,
        };
      }
      if (outcome && "expired" in outcome) {
        memoryCodeStore.delete(cleanCode);
        return { status: "expired" };
      }
      if (outcome && "gone" in outcome) {
        memoryCodeStore.delete(cleanCode);
        return { status: "not_found" };
      }
      if (outcome && "pending" in outcome) return { status: "pending" };
    } catch {
      // Fallback a memoria
    }
  }

  return takeMemory();
}

export async function handleKindleLinkPage(c: Context<{ Bindings: WorkerEnv }>) {
  cleanExpiredKindleCodes();
  const session = await resolveKindleSession(c);
  if (session?.user) {
    return c.redirect("/k");
  }

  const queryCode = (c.req.query("code") || "").trim().toUpperCase();
  let code = "";
  if (queryCode && /^[A-Z0-9]{4}$/.test(queryCode)) {
    const mem = memoryCodeStore.get(queryCode);
    const nowSec = Math.floor(Date.now() / 1000);
    if (mem && mem.status === "pending" && mem.expiresAt > nowSec) {
      code = queryCode;
    } else if (c.env && getConnectionString(c.env)) {
      try {
        const row = await withClient(c.env, async (client) => {
          const res = await client.query(
            `SELECT code, status, expires_at FROM kindle_link_codes WHERE code = $1 AND status = 'pending' LIMIT 1`,
            [queryCode],
          );
          return res.rows[0];
        });
        if (row && (row.expires_at == null || Number(row.expires_at) > nowSec)) {
          code = queryCode;
        }
      } catch {
        /* ignore */
      }
    }
  }

  if (!code) {
    const record = await createKindleLinkCode(undefined, c.env);
    code = record.code;
  }

  return c.html(
    renderKindleLinkView({
      nonce: kindleScriptNonce(c.req.raw),
      code,
      user: null,
      expired: c.req.query("error") === "expired",
      pending: c.req.query("pending") === "1",
    }),
  );
}

export async function handleKindleLinkAction(c: Context<{ Bindings: WorkerEnv }>) {
  cleanExpiredKindleCodes();
  const ip =
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local";
  if (!allowKindleStatus(`link:${ip}`)) {
    return c.json({ error: "Demasiados intentos. Espera un minuto y vuelve a probar." }, 429);
  }
  const body = await c.req.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";

  const session = await resolveKindleSession(c);
  const userId = session?.user?.id;
  // Vincular un Kindle es de Lecta+: hace falta la cuenta resuelta (un
  // userId vacío ya no se acepta) y su plan.
  if (!userId) {
    return c.json(
      { error: "Vuelve a iniciar sesión en este dispositivo y repite el código." },
      401,
    );
  }
  // Nunca aceptar un token arbitrario enviado en el body: usar el token de la sesión autenticada
  // (con respaldo de la cookie propia de Better Auth si el adapter no devuelve session.token).
  let userSessionToken = session?.session?.token?.trim() || "";
  if (!userSessionToken) {
    const cookieHeader = c.req.header("cookie") || "";
    const match = cookieHeader.match(/(?:better-auth\.session_token|__Secure-better-auth\.session_token)=([^;]+)/);
    if (match) {
      try {
        const rawCookieVal = decodeURIComponent(match[1]);
        userSessionToken = rawCookieVal.includes(".") ? rawCookieVal.split(".")[0] : rawCookieVal;
      } catch {
        /* cookie con % malformado: cae a 401 */
      }
    }
  }
  if (!userSessionToken) {
    return c.json(
      { error: "Vuelve a iniciar sesión en este dispositivo y repite el código." },
      401,
    );
  }

  // Redirigir a la página exacta del libro actual si el usuario tiene posición previa
  let redirectUrl = "/k";
  const plan = await loadUserPlan(c.env, userId).catch(() => undefined);
  if (!plan) {
    return c.json({ error: "Servicio temporalmente no disponible" }, 503);
  }
  if (!hasLectaPlus(plan.plan)) {
    return c.json({ error: LECTA_PLUS_ERROR, code: LECTA_PLUS_REQUIRED }, 402);
  }
  if (userId) {
    try {
      const pos = await withClient(c.env, (client) =>
        client.query(
          `SELECT book_hash AS "bookHash", section_index AS "sectionIndex"
           FROM lecta_user_positions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1`,
          [userId],
        ).then((res) => res.rows[0]),
      );
      if (pos?.bookHash) {
        const sec = pos.sectionIndex != null ? Number(pos.sectionIndex) : 0;
        redirectUrl = `/k/read/${encodeURIComponent(pos.bookHash)}?section=${sec}`;
      }
    } catch {
      /* ignore */
    }
  }

  const result = await linkKindleCodeFromMobile({
    code,
    userId: userId || "",
    sessionToken: userSessionToken,
    redirectUrl,
    env: c.env,
  });

  if (!result.ok) {
    return c.json({ error: result.error || "Código inválido o expirado" }, 400);
  }

  return c.json({ success: true, redirectUrl });
}

export async function handleKindleStatus(c: Context<{ Bindings: WorkerEnv }>) {
  cleanExpiredKindleCodes();
  const code = (c.req.query("code") || "").trim().toUpperCase();
  if (!code) {
    return c.json({ error: "Código no proporcionado" }, 400);
  }

  const ip =
    c.req.header("cf-connecting-ip") ??
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local";
  if (!allowKindleStatus(ip)) {
    return c.json(
      { error: "Demasiadas consultas de código. Espera un minuto." },
      429,
    );
  }
  if (!c.env.BETTER_AUTH_SECRET) {
    return c.json({ error: "La vinculación no está configurada." }, 503);
  }

  const result = await consumeLinkedKindleCode(code, c.env);

  const isHtml =
    c.req.query("redirect") === "1" ||
    (c.req.header("accept") || "").includes("text/html");

  if (result.status === "not_found") {
    if (isHtml) {
      return c.redirect("/kindle");
    }
    return c.json({ error: "Código no encontrado" }, 404);
  }

  if (result.status === "expired") {
    if (isHtml) {
      return c.redirect("/kindle?error=expired");
    }
    return c.json({ error: "Código expirado", status: "expired" }, 400);
  }

  if (result.status === "linked" && result.sessionToken) {
    // Better Auth valida la cookie firmada (HMAC-SHA256), no el token
    // en crudo. En HTTPS la cookie debe llevar el prefijo __Secure-.
    const isSecure = new URL(c.req.url).protocol === "https:";
    const cookieName = isSecure
      ? "__Secure-better-auth.session_token"
      : "better-auth.session_token";
    await setSignedCookie(c, cookieName, result.sessionToken, c.env.BETTER_AUTH_SECRET, {
      httpOnly: true,
      secure: isSecure,
      sameSite: "Lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });

    let redirectUrl = result.redirectUrl || "/k";

    // Si aún no apunta a un libro específico y tenemos userId,
    // buscamos en lecta_user_positions (005_user_positions.sql)
    if ((!result.redirectUrl || redirectUrl === "/k") && result.userId) {
      try {
        const pos = await withClient(c.env, (client) =>
          client.query(
            `SELECT book_hash AS "bookHash", section_index AS "sectionIndex"
             FROM lecta_user_positions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1`,
            [result.userId],
          ).then((res) => res.rows[0]),
        );
        if (pos?.bookHash) {
          const sec = pos.sectionIndex != null ? Number(pos.sectionIndex) : 0;
          redirectUrl = `/k/read/${encodeURIComponent(pos.bookHash)}?section=${sec}`;
        }
      } catch {
        /* ignore */
      }
    }

    if (isHtml) {
      return c.redirect(redirectUrl);
    }
    return c.json({ linked: true, redirectUrl });
  }

  if (isHtml) {
    return c.redirect(`/kindle?code=${encodeURIComponent(code)}&pending=1`);
  }

  return c.json({ linked: false, status: result.status });
}

/**
 * POST /kindle/priming/action y POST /k/priming/action
 * Maneja acciones sin requerir JS complejo en navegadores E-Ink:
 * - action = 'known': Marca palabra como conocida en user_knowledge y sube theta
 * - action = 'save': Guarda palabra en user_knowledge ('learning') y agenda en user_reviews (FSRS)
 * - action = 'mute_book': Desactiva pre-lectura para este libro
 * - action = 'disable_all': Desactiva pre-lectura globalmente
 */
export async function handleKindlePrimingAction(c: Context<{ Bindings: WorkerEnv }>) {
  if (isCrossSiteForm(c.req.raw)) {
    return c.text("Solicitud rechazada por origen cruzado.", 403);
  }
  const formData = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
  const action = String(formData["action"] || "");
  const bookId = String(formData["bookId"] || "");
  const chapterIndex = Number(formData["chapter"] ?? formData["section"] ?? 0);
  const lemma = String(formData["lemma"] || "").trim().toLowerCase();
  const surfaceForm = String(formData["form"] || formData["surfaceForm"] || lemma).trim().toLowerCase() || lemma;
  const pos = typeof formData["pos"] === "string" && formData["pos"].trim() ? formData["pos"].trim() : null;
  const meaning = typeof formData["meaning"] === "string" && formData["meaning"].trim()
    ? formData["meaning"].trim()
    : typeof formData["gloss"] === "string" && formData["gloss"].trim()
      ? formData["gloss"].trim()
      : null;
  const context = typeof formData["context"] === "string" && formData["context"].trim()
    ? formData["context"].trim().slice(0, 280)
    : null;
  const lang = normalizeKindleLanguage(String(formData["lang"] || "es"));
  const returnUrl = safeKindleReturn(
    formData["returnUrl"],
    `/k/read/${encodeURIComponent(bookId)}?section=${chapterIndex}`,
  );

  const session = await resolveKindleSession(c).catch(() => null);
  const userId = session?.user?.id;
  const now = Date.now();

  if (userId) {
    if (action === "known" && lemma) {
      if (getConnectionString(c.env)) {
        await withClient(c.env, (client) =>
          client.query(
            `INSERT INTO lecta_user_knowledge
               (user_id, language, lemma, known, source, updated_at, deleted, synced_at)
             VALUES ($1, $2, $3, true, 'preparation', $4, false, $4)
             ON CONFLICT (user_id, language, lemma) DO UPDATE SET
               known = true,
               source = 'preparation',
               updated_at = excluded.updated_at,
               synced_at = excluded.synced_at,
               deleted = false`,
            [userId, lang, lemma, now],
          ),
        ).catch(() => {});
      }
    } else if (action === "save" && lemma) {
      if (getConnectionString(c.env)) {
        await withClient(c.env, async (client) => {
          await client.query(
            `INSERT INTO lecta_user_knowledge
               (user_id, language, lemma, known, source, updated_at, deleted, synced_at)
             VALUES ($1, $2, $3, false, 'preparation', $4, false, $4)
             ON CONFLICT (user_id, language, lemma) DO UPDATE SET
               known = false,
               source = 'preparation',
               updated_at = excluded.updated_at,
               synced_at = excluded.synced_at,
               deleted = false`,
            [userId, lang, lemma, now],
          ).catch(() => {});
          await client.query(
            `INSERT INTO lecta_user_words
               (user_id, language, form, lemma, pos, meaning, context, book_hash, saved_at, updated_at, presented_at, card, deleted, synced_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $9, $10::JSONB, false, $9)
             ON CONFLICT (user_id, language, form) DO UPDATE SET
               lemma = COALESCE(excluded.lemma, lecta_user_words.lemma),
               pos = COALESCE(excluded.pos, lecta_user_words.pos),
               meaning = COALESCE(excluded.meaning, lecta_user_words.meaning),
               context = COALESCE(excluded.context, lecta_user_words.context),
               book_hash = COALESCE(excluded.book_hash, lecta_user_words.book_hash),
               presented_at = COALESCE(lecta_user_words.presented_at, excluded.presented_at),
               card = ${KINDLE_FIRST_CARD_SQL},
               updated_at = excluded.updated_at,
               synced_at = excluded.synced_at,
               deleted = false`,
            [userId, lang, surfaceForm, lemma, pos, meaning, context, bookId || null, now, JSON.stringify(cardDueTomorrow(now))],
          ).catch(() => {});
        }).catch(() => {});
      }
    }
  }

  if (action === "mute_book" && bookId) {
    c.header(
      "Set-Cookie",
      `lecta_k_mute_${encodeURIComponent(bookId)}=1; Path=/; Max-Age=31536000; SameSite=Lax`,
      { append: true },
    );
    const sep = returnUrl.includes("?") ? "&" : "?";
    const target = returnUrl.includes("primed=1") ? returnUrl : `${returnUrl}${sep}primed=1`;
    return c.redirect(target, 303);
  }

  if (action === "disable_all") {
    c.header(
      "Set-Cookie",
      `lecta_k_priming_off=1; Path=/; Max-Age=31536000; SameSite=Lax`,
      { append: true },
    );
    const sep = returnUrl.includes("?") ? "&" : "?";
    const target = returnUrl.includes("primed=1") ? returnUrl : `${returnUrl}${sep}primed=1`;
    return c.redirect(target, 303);
  }

  if (action === "enable_all") {
    c.header(
      "Set-Cookie",
      `lecta_k_priming_off=0; Path=/; Max-Age=0; SameSite=Lax`,
      { append: true },
    );
    return c.redirect(returnUrl, 303);
  }

  return c.redirect(returnUrl, 303);
}

export const kindleRoutes = new Hono<{ Bindings: WorkerEnv }>();

// Middleware registrado antes de las rutas: anti-caché, CSP restrictiva
// y nosniff en todas las vistas HTML del Kindle, más protección CSRF en POST.
kindleRoutes.use("*", async (c, next) => {
  if (c.req.method === "POST" && isCrossSiteForm(c.req.raw)) {
    return c.text("Solicitud rechazada por origen cruzado.", 403);
  }
  await next();
  const contentType = c.res.headers.get("content-type");
  if (contentType?.includes("text/html")) {
    c.res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    c.res.headers.set("Pragma", "no-cache");
    c.res.headers.set("Expires", "0");
    c.res.headers.set("Content-Security-Policy", kindleHtmlCspFor(c.req.path, c.req.raw));
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    c.res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
});

// Hoja de estilos cacheable inmutable (/k/kindle.css?v=<hash>): ahorra ~26 KB en cada paso de página
kindleRoutes.get("/kindle.css", (c) => {
  return c.body(KINDLE_CSS, 200, {
    "Content-Type": "text/css; charset=utf-8",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
});

// Lecta+ (docs/designs/2026-11-12-planes-y-landing.md): el portal pide plan.
// Sin sesión deja pasar (los handlers redirigen); vinculación y login exentos.
export const requireKindlePlan = createRequireKindlePlan(renderKindlePlanRequiredView);
kindleRoutes.use("*", requireKindlePlan);

kindleRoutes.get("/kindle", handleKindleLinkPage);
kindleRoutes.get("/link", handleKindleLinkPage);
kindleRoutes.get("/verify", handleKindleStatus);
kindleRoutes.get("/api/kindle/status", handleKindleStatus);
kindleRoutes.post("/api/kindle/link", handleKindleLinkAction);
kindleRoutes.post("/priming/action", handleKindlePrimingAction);
kindleRoutes.post("/kindle/priming/action", handleKindlePrimingAction);
kindleRoutes.get("/ajustes", kindleSettingsGet);
kindleRoutes.post("/ajustes", kindleSettingsPost);

// K8 — Vista previa del Kindle para configurar desde el celular.
// /k/preview = marco tipo dispositivo con iframe escalado; /k/preview/page =
// la MISMA página real del lector (mismos HTML, CSS y paginación), con las
// preferencias de la cuenta y overrides por query para previsualizar cambios.
// El pasaje de muestra se comparte con la vista previa local del panel
// «Tu Kindle» (src/shared/kindle-prefs.ts → KINDLE_PREVIEW_SAMPLE).
const KINDLE_PREVIEW_SAMPLE = kindlePreviewSampleHtml();

kindleRoutes.get("/preview", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    return c.redirect("/kindle");
  }
  const search = new URL(c.req.url).search;
  return c.html(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Vista previa de tu Kindle — Lecta</title>
  <style>
    * { box-sizing: border-box; }
    body { margin:0; background:#f4f4f4; color:#111; font-family: Georgia, "Bookerly", serif; display:flex; flex-direction:column; align-items:center; padding:18px 12px; }
    h1 { font-size:1.15rem; margin:0 0 14px; font-weight:bold; }
    .kframe { width:100%; max-width:336px; border:8px solid #111; border-radius:12px; background:#fff; overflow:hidden; box-shadow:none; }
    .kframe iframe { display:block; width:620px; height:830px; border:0; transform:scale(0.5); transform-origin:0 0; }
    .kframe-height { height:419px; }
    .note { max-width:360px; font-size:0.85rem; color:#555; text-align:center; line-height:1.4; margin:14px 0 0; }
    .note a { color:#111; }
  </style>
</head>
<body>
  <h1>Vista previa de tu Kindle</h1>
  <div class="kframe"><div class="kframe-height"><iframe src="/k/preview/page${escapeHtml(search)}" title="Vista previa del lector Kindle" sandbox="allow-same-origin allow-popups"></iframe></div></div>
  <p class="note">Tamaño aproximado de un Kindle Paperwhite. Los cambios de ajustes se ven aquí igual que en tu dispositivo.</p>
  <p class="note"><a href="/k">Ir a mi biblioteca de Kindle →</a></p>
</body>
</html>`);
});

kindleRoutes.get("/preview/page", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    return c.text("Inicia sesión para ver la vista previa.", 401);
  }
  const user = {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
  };

  const { prefs, themePersisted } = await loadKindlePrefs(c.env, user.id);
  // El panel del celular manda invert=1|0 con el valor aún sin guardar.
  const inverted = resolveKindleInverted({
    rawInvert: c.req.query("invert"),
    prefs,
    themePersisted,
    cookieHeader: c.req.header("cookie"),
  });
  // Overrides por query: el panel del celular recarga este iframe con la
  // combinación elegida ANTES de guardarla en la cuenta.
  const vp = normalizeKindlePrefs({
    fontFamily: c.req.query("font") ?? prefs.fontFamily,
    fontSize: c.req.query("size") ?? prefs.fontSize,
    lineHeight: c.req.query("lh") ?? prefs.lineHeight,
    margin: c.req.query("margin") ?? prefs.margin,
    align: c.req.query("align") ?? prefs.align,
    approach: c.req.query("mode") ?? prefs.approach,
    layout: c.req.query("layout") ?? prefs.layout,
  });
  const mode = vp.approach as "clean" | "paragraphs" | "lexicon" | "anchors";
  const size = vp.fontSize as "sm" | "md" | "lg" | "xl" | "xxl";
  const margin = vp.margin as KindleMargin;
  const layout = vp.layout as "paged" | "scroll";

  // Contenido: el primer libro del usuario, o el pasaje de muestra si no tiene.
  // La navegación DENTRO del marco funciona (K8 fix): acepta section/page/toc
  // y los enlaces /k/read se reescriben a esta misma ruta de preview.
  // El parámetro book viaja dentro del regex de reescritura y del HTML:
  // solo un sha256 en hex, nada de metacaracteres de regex ni de HTML.
  const bookQuery = c.req.query("book") || "";
  let bookHash = KINDLE_BOOK_HASH.test(bookQuery) ? bookQuery : "";
  const requestedSection = Math.max(
    0,
    Number.parseInt(c.req.query("section") ?? "0", 10) || 0,
  );
  let chapter: ChapterResult | CachedChapter | null = null;
  if (!bookHash) {
    bookHash = (await firstKindleBookHash(c.env, user.id)) ?? "";
  }
  if (bookHash) {
    const loaded = await loadKindleChapterForRead(c, user.id, bookHash, requestedSection);
    // Un libro pedido por ?book= que no es de la cuenta no cae a la muestra:
    // 404, igual que /k/read.
    if (loaded.notFound && bookHash === bookQuery) {
      return c.text("Libro no encontrado", 404);
    }
    chapter = loaded.chapter;
    // Sección fuera de rango → volver a la primera
    if (!chapter && requestedSection > 0) {
      chapter = (await loadKindleChapterForRead(c, user.id, bookHash, 0)).chapter;
    }
  }
  const contentHtml = chapter?.contentHtml ?? KINDLE_PREVIEW_SAMPLE;
  const bookTitle = chapter?.bookTitle ?? "Texto de muestra";
  const bookAuthor = chapter?.bookAuthor ?? "Lecta";
  const chapterTitle = chapter?.chapterTitle ?? "Vista previa";
  const sectionIndex = chapter?.sectionIndex ?? 0;
  const totalSections = chapter?.totalSections ?? 1;
  const bookLang = normalizeKindleLanguage(chapter?.language);
  const displayHash = bookHash || "muestra";
  const renderQuerySuffix = `&mode=${encodeURIComponent(mode)}&size=${encodeURIComponent(size)}&layout=${layout}&margin=${margin}&font=${encodeURIComponent(vp.fontFamily)}&invert=${inverted ? "1" : "0"}`;

  // Reescribe los enlaces internos del HTML renderizado para que la
  // navegación siga dentro de la vista previa (con los mismos overrides), y
  // los enlaces de salida (/k, /k/ajustes) abran la página real en pestaña
  // nueva en vez de cargarse dentro del marco.
  const previewOverrides: Record<string, string> = {
    book: bookHash,
    font: vp.fontFamily,
    lh: vp.lineHeight,
    align: vp.align,
    invert: inverted ? "1" : "0",
  };
  const previewExtra = `&font=${encodeURIComponent(vp.fontFamily)}&lh=${encodeURIComponent(vp.lineHeight)}&align=${encodeURIComponent(vp.align)}&invert=${inverted ? "1" : "0"}`;
  const hashRe = displayHash.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mergePreviewQs = (rawQs: string, htmlEscape = false): string => {
    const incoming = new URLSearchParams(rawQs.replace(/&amp;/g, "&"));
    const merged = new URLSearchParams();
    merged.set("book", bookHash);
    for (const [k, v] of incoming.entries()) {
      if (k !== "book" && !merged.has(k)) merged.set(k, v);
    }
    for (const [k, v] of Object.entries(previewOverrides)) {
      if (k !== "book" && !merged.has(k)) merged.set(k, v);
    }
    const qs = merged.toString();
    return htmlEscape ? qs.replace(/&/g, "&amp;") : qs;
  };
  const toPreviewLinks = (html: string): string =>
    html
      .replace(
        new RegExp(`href="/k/read/${hashRe}\\?([^"]*)"`, "g"),
        (_m, qs: string) => `href="/k/preview/page?${mergePreviewQs(qs, true)}"`,
      )
      .split(`href="/k/read/${displayHash}"`)
      .join(`href="/k/preview/page?book=${encodeURIComponent(bookHash)}${previewExtra}"`)
      .split('href="/k"')
      .join('target="_blank" href="/k"')
      .split('href="/k/ajustes')
      .join('target="_blank" href="/k/ajustes');

  // Índice real dentro del marco (?toc=1), igual que en el lector (K6)
  if (c.req.query("toc") === "1") {
    return c.html(
      toPreviewLinks(
        renderKindleTocView({
          user,
          inverted,
          bookHash: displayHash,
          bookTitle,
          bookAuthor,
          toc: chapter?.toc ?? [],
          currentSection: sectionIndex,
          querySuffix: renderQuerySuffix,
          backUrl: `/k/preview/page?${mergePreviewQs(`section=${sectionIndex}&page=0${renderQuerySuffix}`)}`,
          language: bookLang,
        }),
      ),
    );
  }

  const viewport = parseKindleViewportCookie(getCookie(c, "lecta_k_vp"));
  const pages = paginateChapter(contentHtml, {
    size,
    margin,
    lineHeight: vp.lineHeight,
    fontFamily: vp.fontFamily,
    layout,
    mode,
    viewport: viewport ?? undefined,
  });
  const pageIndex = Math.min(
    Math.max(0, Number.parseInt(c.req.query("page") ?? "0", 10) || 0),
    Math.max(0, pages.length - 1),
  );
  const pageHtml = wrapWordsWithLinks(
    pages[pageIndex] ?? "<p>Sin contenido.</p>",
    new Set(),
    { anchors: mode === "anchors" },
  );

  return c.html(
    toPreviewLinks(
      renderReaderView({
        nonce: kindleScriptNonce(c.req.raw),
        user,
        inverted,
        bookHash: displayHash,
        bookTitle,
        bookAuthor,
        chapterTitle,
        contentHtml: pageHtml,
        sectionIndex,
        totalSections,
        pageIndex,
        totalPages: Math.max(1, pages.length),
        savedNotice: "Vista previa — así se verá tu lectura en el Kindle.",
        lookupResult: null,
        mode,
        size,
        margin,
        fontFamily: vp.fontFamily,
        lineHeight: vp.lineHeight,
        align: vp.align,
        primingUrl: null,
        layout,
        language: bookLang,
        externalCssUrl: KINDLE_CSS_PATH,
        tocUrl:
          chapter?.toc && chapter.toc.length > 0
            ? `/k/preview/page?${mergePreviewQs(`section=${sectionIndex}&toc=1${renderQuerySuffix}`)}`
            : null,
      }),
    ),
  );
});

// 1. Estantería principal
kindleRoutes.get("/", async (c) => {
  const session = await resolveKindleSession(c);
  const user: KindleUser | null = session?.user
    ? { id: session.user.id, email: session.user.email, name: session.user.name }
    : null;

  if (!user) {
    // K7: sin sesión el código de vinculación se muestra directo (1 toque)
    return c.redirect("/kindle");
  }
  if (!c.env.BOOKS) {
    return c.html(renderHomeView({ user, books: [], inverted: await kindleInvertedFor(c, user.id) }));
  }

  // Listar libros del usuario en R2
  // `include` hace falta para leer title/author/sections; sin él cada visita
  // reescribía un EPUB en R2 (ver /api/books).
  const listed = await c.env.BOOKS.list({
    prefix: `books/${user.id}/`,
    include: ["customMetadata"],
  }).catch(() => null);
  const objects = listed?.objects ?? [];

  // Posiciones guardadas (con sello de sincronía para el orden por recencia)
  // + palabras que esperan repaso hoy — una sola ronda a la base
  const [positionRows, dueRows] =
    (await withClient(c.env, (client) =>
      Promise.all([
        client
          .query(
            `SELECT book_hash AS "bookHash", section_index AS "sectionIndex", progress,
                    synced_at AS "syncedAt"
             FROM lecta_user_positions WHERE user_id = $1`,
            [user.id],
          )
          .then((res) => res.rows)
          .catch(() => []),
        client
          .query<{ n: number }>(
            // Misma condición que /k/practice: si no, el aviso anunciaba repasos que la
            // práctica no ofrece (palabras sin presentar o sin significado).
            `SELECT COUNT(*)::int AS n FROM lecta_user_words
             WHERE user_id = $1 AND meaning IS NOT NULL AND ${KINDLE_DUE_SQL}`,
            [user.id, new Date().toISOString()],
          )
          .then((res) => res.rows)
          .catch(() => []),
      ]),
    )) ?? [[], []];

  const positionMap = new Map<
    string,
    { sectionIndex: number; progress: number; syncedAt: string | null }
  >();
  if (Array.isArray(positionRows)) {
    for (const row of positionRows) {
      positionMap.set(row.bookHash, {
        sectionIndex: Number(row.sectionIndex) || 0,
        progress: row.progress != null ? Number(row.progress) : 0,
        syncedAt: row.syncedAt != null ? String(row.syncedAt) : null,
      });
    }
  }
  const dueCount = Number(dueRows?.[0]?.n) || 0;

  let liveHydrationCount = 0;
  const MAX_LIVE_HYDRATIONS_PER_REQ = 1;
  const MAX_HYDRATION_EPUB_BYTES = 15 * 1024 * 1024;

  const books: KindleBookItem[] = await Promise.all(
    objects.map(async (obj) => {
      const hash = obj.key.split("/").pop()?.replace(/\.epub$/, "") ?? "";
      let title = obj.customMetadata?.title || "";
      let author = obj.customMetadata?.author || "";
      let sections = Number(obj.customMetadata?.sections) || 0;

      const canHydrate =
        (!title || !author || !sections) &&
        liveHydrationCount < MAX_LIVE_HYDRATIONS_PER_REQ &&
        (obj.size == null || obj.size <= MAX_HYDRATION_EPUB_BYTES);

      if (canHydrate) {
        liveHydrationCount += 1;
        try {
          const r2Obj = await c.env.BOOKS!.get(obj.key);
          if (r2Obj) {
            const data = new Uint8Array(await r2Obj.arrayBuffer());
            const parsed = await parseEpub(data);
            if (parsed) {
              title = title || parsed.title;
              author = author || parsed.author;
              sections = sections || parsed.spine.length;

              // Actualiza los metadatos en R2 para que las siguientes peticiones sean inmediatas
              const saveMetaPromise = c.env.BOOKS!.put(obj.key, data, {
                httpMetadata: { contentType: "application/epub+zip" },
                customMetadata: {
                  name: obj.customMetadata?.name || `${title}.epub`,
                  title,
                  author,
                  sections: String(sections),
                },
              }).catch(() => null);

              try {
                c.executionCtx.waitUntil(saveMetaPromise);
              } catch {
                void saveMetaPromise;
              }
            }
          }
        } catch {
          // Ignorar fallos de lectura
        }
      }

      if (!title || isHashLikeIdentifier(title)) {
        title = humanizeFilename(obj.customMetadata?.name) || (author && author !== "Autor desconocido" ? `Libro de ${author}` : "Libro sin título");
      }
      if (!author) {
        author = "Autor desconocido";
      }

      const pos = positionMap.get(hash);

      return {
        hash,
        title,
        author,
        sections,
        currentSection: pos ? pos.sectionIndex : null,
        progressPercent: pos ? pos.progress : null,
      };
    }),
  );

  let userBookList: Array<{ id: string; title: string; author: string }> = [];
  if (getConnectionString(c.env)) {
    const rows = await withClient(c.env, async (client) => {
      const res = await client.query<{ id: string; title: string; author: string }>(
        `SELECT book_id AS id, title, author FROM user_books WHERE user_id = $1 ORDER BY updated_at DESC`,
        [user.id],
      );
      return res.rows;
    });
    if (rows) userBookList = rows;
  }

  if (userBookList.length > 0) {
    const knownHashes = new Set(books.map((b) => b.hash));
    for (const d1 of userBookList) {
      if (!knownHashes.has(d1.id)) {
        const pos = positionMap.get(d1.id);
        const resolvedTitle = (!d1.title || isHashLikeIdentifier(d1.title))
          ? (d1.author && d1.author !== "Autor desconocido" ? `Libro de ${d1.author}` : "Libro sin título")
          : d1.title;
        books.push({
          hash: d1.id,
          title: resolvedTitle,
          author: d1.author || "Autor desconocido",
          sections: 1,
          currentSection: pos ? pos.sectionIndex : null,
          progressPercent: pos ? pos.progress : null,
        });
      }
    }
  }

  // K7: orden — libros con posición reciente primero (por synced_at desc),
  // el resto alfabético. El primero con posición es el «Seguir leyendo».
  const recency = (b: KindleBookItem) =>
    positionMap.get(b.hash)?.syncedAt ?? "";
  books.sort((a, b) => {
    const ra = recency(a);
    const rb = recency(b);
    if (ra !== rb) return rb.localeCompare(ra);
    return a.title.localeCompare(b.title, "es");
  });

  const heroBook =
    books.find((b) => b.progressPercent != null && recency(b)) ?? null;
  const gridBooks = heroBook ? books.filter((b) => b !== heroBook) : books;

  // Biblioteca paginada: 10 por página vía ?pag=N (e-ink no hace scroll feliz)
  const pageSize = 10;
  const requestedPage = Number(c.req.query("pag")) || 1;
  const totalPages = Math.max(1, Math.ceil(gridBooks.length / pageSize));
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  const pageBooks = gridBooks.slice((page - 1) * pageSize, page * pageSize);

  const inverted = await kindleInvertedFor(c, user.id);
  return c.html(
    renderHomeView({
      user,
      inverted,
      books: pageBooks,
      heroBook,
      dueCount,
      page,
      totalPages,
    }),
  );
});

// 2. Iniciar sesión - Formulario
kindleRoutes.get("/login", async (c) => {
  const session = await resolveKindleSession(c);
  if (session?.user) {
    return c.redirect("/k");
  }
  const returnTo = safeKindleReturn(c.req.query("returnTo"));
  const email = c.req.query("email") || "";
  return c.html(renderLoginView({ user: null, email, returnTo }));
});

// 2. Iniciar sesión - Procesar credenciales con Better Auth
kindleRoutes.post("/login", async (c) => {
  // Login CSRF: un formulario de otro sitio no puede meter a nadie en una
  // cuenta ajena (el origin de la petición interna de abajo es nuestro).
  if (isCrossSiteForm(c.req.raw)) {
    return c.html(renderLoginView({ user: null, error: "Solicitud no válida." }), 403);
  }
  if (!(await checkAuthRateLimit(c.env, c.req.raw, "klogin"))) {
    c.header("Retry-After", "60");
    return c.html(
      renderLoginView({
        user: null,
        error: "Demasiados intentos. Espera un minuto y vuelve a probar.",
      }),
      429,
    );
  }
  const body = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const returnTo = safeKindleReturn(body.returnTo);

  if (!email || !password) {
    return c.html(
      renderLoginView({
        user: null,
        error: "Introduce tu correo y contraseña.",
        email,
        returnTo,
      }),
      400,
    );
  }

  if (!getConnectionString(c.env)) {
    return c.html(
      renderLoginView({
        user: null,
        error: "El servicio de autenticación no está disponible.",
        email,
        returnTo,
      }),
      503,
    );
  }

  const baseURL = c.env.BETTER_AUTH_URL ?? new URL(c.req.url).origin;
  const authReq = new Request(new URL("/api/auth/sign-in/email", baseURL), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: new URL(baseURL).origin,
    },
    body: JSON.stringify({ email, password }),
  });

  let authRes: Response;
  const { auth: loginAuth, closePool: closeLoginPool } = createScopedAuth(c.env, baseURL);
  try {
    authRes = await loginAuth.handler(authReq);
  } catch {
    return c.html(
      renderLoginView({
        user: null,
        error: "Error al comunicarse con el servidor de acceso.",
        email,
        returnTo,
      }),
      500,
    );
  } finally {
    await closePoolSafe(closeLoginPool, c);
  }

  if (authRes.status === 403) {
    // Cuenta sin verificar: Better Auth ya reenvió el enlace (sendOnSignIn).
    return c.html(
      renderLoginView({
        user: null,
        error: "Confirma tu correo: te enviamos un enlace. Ábrelo en tu celular y vuelve a entrar.",
        email,
        returnTo,
      }),
      403,
    );
  }

  if (!authRes.ok) {
    return c.html(
      renderLoginView({
        user: null,
        error: "Correo electrónico o contraseña incorrectos.",
        email,
        returnTo,
      }),
      401,
    );
  }

  // Extraer las cookies establecidas por Better Auth y redirigir
  const headers = new Headers();
  const rawCookies = authRes.headers.getSetCookie
    ? authRes.headers.getSetCookie()
    : [authRes.headers.get("set-cookie")].filter((x): x is string => Boolean(x));

  for (const cookie of rawCookies) {
    headers.append("Set-Cookie", cookie);
  }
  headers.set("Location", returnTo);

  return new Response(null, { status: 302, headers });
});

// 3. Cerrar sesión (POST con verificación CSRF; borra cookies HTTP y __Secure- HTTPS)
kindleRoutes.post("/logout", async (c) => {
  if (isCrossSiteForm(c.req.raw)) {
    return c.text("Solicitud rechazada por origen cruzado.", 403);
  }

  const baseURL = c.env.BETTER_AUTH_URL ?? new URL(c.req.url).origin;
  const authHeaders = new Headers(c.req.raw.headers);
  authHeaders.set("origin", new URL(baseURL).origin);

  const authReq = new Request(new URL("/api/auth/sign-out", baseURL), {
    method: "POST",
    headers: authHeaders,
  });

  const { auth: logoutAuth, closePool: closeLogoutPool } = createScopedAuth(c.env, baseURL);
  let authRes: Response | null;
  try {
    authRes = await logoutAuth.handler(authReq).catch(() => null);
  } finally {
    await closePoolSafe(closeLogoutPool, c);
  }
  const headers = new Headers();

  if (authRes) {
    const rawCookies = authRes.headers.getSetCookie
      ? authRes.headers.getSetCookie()
      : [authRes.headers.get("set-cookie")].filter((x): x is string => Boolean(x));
    for (const cookie of rawCookies) {
      headers.append("Set-Cookie", cookie);
    }
  }

  // Eliminar explícitamente ambas variantes de cookie (HTTP local y __Secure- en HTTPS)
  headers.append(
    "Set-Cookie",
    "better-auth.session_token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax",
  );
  headers.append(
    "Set-Cookie",
    "__Secure-better-auth.session_token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax; Secure",
  );
  headers.set("Location", "/k");

  return new Response(null, { status: 303, headers });
});

// Función de carga de binario EPUB para /k: solo libros del usuario
/** EPUB máximo servible por /read (K4): por encima, el ZIP entero en
 * memoria + el parseo por página no son viables ni en cacheado. */
export const KINDLE_MAX_EPUB_BYTES = 40 * 1024 * 1024;

type EpubObjectLike = { arrayBuffer(): Promise<ArrayBuffer>; size?: number };

/** Id de libro en /k/read: sha256 del archivo en hex (igual que HASH_PATTERN
 * de app.ts). Nada de slugs: no hay camino a catalog/ desde el portal. */
const KINDLE_BOOK_HASH = /^[a-f0-9]{64}$/;

/** ¿El libro es del usuario de la sesión /k? Corre ANTES de leer kcache/:
 * ese caché es compartido por hash y los hashes de Comunidad son públicos
 * (GET /api/books/community), así que sin esta guardia otra cuenta leería
 * capítulos e imágenes de un libro ajeno. Primero R2 (head, sin cuerpo) y
 * luego user_books, en el mismo orden de candidatos que el cargador. Las
 * filas paper_only (guías adjuntadas desde Comunidad con el hash del
 * donante) no cuentan: hace falta paper_only = false y el objeto EPUB. */
export async function kindleUserOwnsBook(
  env: WorkerEnv,
  userId: string,
  bookId: string,
): Promise<boolean> {
  if (!KINDLE_BOOK_HASH.test(bookId)) return false;
  const bucket = env.BOOKS;
  if (bucket) {
    for (const key of [
      `books/${userId}/${bookId}.epub`,
      `user-books/${userId}/${bookId}.epub`,
    ]) {
      if (await bucket.head(key).catch(() => null)) return true;
    }
  }
  if (!getConnectionString(env)) return false;
  const row = await withClient(env, async (client) => {
    const res = await client.query<{ r2_key: string | null }>(
      `SELECT r2_key FROM user_books
       WHERE user_id = $1 AND book_id = $2 AND paper_only = false LIMIT 1`,
      [userId, bookId],
    );
    return res.rows[0];
  }).catch(() => null);
  if (!row?.r2_key || !bucket) return false;
  return Boolean(await bucket.head(row.r2_key).catch(() => null));
}

/** Devuelve el objeto R2 del EPUB del usuario sin consumir el body:
 * permite revisar .size antes de descargar. */
export async function loadEpubObjectForKindle(
  env: WorkerEnv,
  userId: string | null,
  bookId: string,
): Promise<EpubObjectLike | null> {
  const bucket = env.BOOKS;
  if (!bucket) return null;

  // Solo libros propios del usuario vinculado en /k
  if (!userId || !KINDLE_BOOK_HASH.test(bookId)) return null;
  if (getConnectionString(env)) {
    const userBook = await withClient(env, async (client) => {
      const res = await client.query<{ r2_key: string }>(
        `SELECT r2_key FROM user_books WHERE user_id = $1 AND book_id = $2 AND paper_only = false`,
        [userId, bookId],
      );
      return res.rows[0];
    });
    if (userBook?.r2_key) {
      const userObj = await bucket.get(userBook.r2_key);
      if (userObj) return userObj;
    }
  }

  const userBookObj = await bucket.get(`user-books/${userId}/${bookId}.epub`);
  if (userBookObj) return userBookObj;

  const legacyObj = await bucket.get(`books/${userId}/${bookId}.epub`);
  if (legacyObj) return legacyObj;

  return null;
}

/** Cookie lecta_k_vp="WxH": viewport real reportado por el lector (K5).
 * Formato estricto y límites para no dejar escalar a valores absurdos. */
export function parseKindleViewportCookie(
  raw: string | undefined,
): { w: number; h: number } | null {
  if (!raw) return null;
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(raw.trim());
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (w < 240 || h < 240 || w > 4096 || h > 4096) return null;
  return { w, h };
}

/** Primer libro del usuario para la vista previa (K8): user_books en la
 * base o el primer objeto books/{uid}/ del bucket. null si no tiene ninguno. */
async function firstKindleBookHash(
  env: WorkerEnv,
  userId: string,
): Promise<string | null> {
  if (getConnectionString(env)) {
    const row = await withClient(env, async (client) => {
      const res = await client.query<{ book_id: string }>(
        `SELECT book_id FROM user_books WHERE user_id = $1 AND paper_only = false ORDER BY updated_at DESC LIMIT 1`,
        [userId],
      );
      return res.rows[0];
    }).catch(() => null);
    if (row?.book_id) return row.book_id;
  }
  const bucket = env.BOOKS;
  if (bucket) {
    const listed = await bucket
      .list({ prefix: `books/${userId}/`, limit: 1 })
      .catch(() => null);
    const key = listed?.objects?.[0]?.key;
    if (key) {
      return key.split("/").pop()?.replace(/\.epub$/, "") || null;
    }
  }
  return null;
}

export async function loadEpubBufferForKindle(
  env: WorkerEnv,
  userId: string | null,
  bookId: string,
): Promise<ArrayBuffer | null> {
  const obj = await loadEpubObjectForKindle(env, userId, bookId);
  return obj ? obj.arrayBuffer() : null;
}

/** Capítulo cacheado o recién parseado (K4), compartido por /read y
 * /preview/page (K8). null: parseo imposible; "notFound"/"tooBig" para
 * que el llamador elija su página de error. */
async function loadKindleChapterForRead(
  c: Context<{ Bindings: WorkerEnv }>,
  userId: string,
  hash: string,
  sectionIndex: number,
  timer?: KindleTimer,
): Promise<{
  chapter: ChapterResult | CachedChapter | null;
  notFound?: boolean;
  tooBig?: boolean;
}> {
  if (!(await kindleUserOwnsBook(c.env, userId, hash))) {
    return { chapter: null, notFound: true };
  }
  const bucket = c.env.BOOKS;
  const cached = await getCachedChapter(bucket, hash, sectionIndex);
  if (cached) {
    timer?.mark("r2");
    return { chapter: cached };
  }

  const epubObj = await loadEpubObjectForKindle(c.env, userId, hash);
  if (!epubObj) return { chapter: null, notFound: true };
  if ((epubObj.size ?? 0) > KINDLE_MAX_EPUB_BYTES) {
    return { chapter: null, tooBig: true };
  }
  const data = new Uint8Array(await epubObj.arrayBuffer());
  timer?.mark("r2");
  const chapter = await getEpubChapter(data, sectionIndex, hash);
  timer?.mark("parse");
  if (chapter) {
    // Glosario del capítulo: formas candidatas → findEntriesForForms (una
    // sola conexión pg para todos los lotes). Dato de catálogo compartido, cacheable.
    const bookLang = chapter.language || "es";
    const candidates = extractChapterPrepCandidates(chapter.contentHtml, bookLang);
    const glossary: Record<string, import("./cache").KindleGlossaryEntry> = {};
    let glossaryDbFailed = false;
    if (candidates.length > 0 && getConnectionString(c.env)) {
      const entriesMap: Record<string, import("../lexicon").LexiconEntryView[]> = {};
      try {
        await withClient(
          c.env,
          async (client) => {
            for (let i = 0; i < candidates.length; i += KINDLE_GLOSS_BATCH_SIZE) {
              const batch = candidates.slice(i, i + KINDLE_GLOSS_BATCH_SIZE);
              const part = await findEntriesForForms(client, bookLang, batch);
              Object.assign(entriesMap, part);
            }
          },
          true,
        );
      } catch {
        // DB caída/timeout: no envenenar la caché con un glosario vacío
        // permanente (el artefacto R2 no tiene TTL). Marcamos el fallo para
        // servir el capítulo sin cachear y reintentar en la próxima petición.
        glossaryDbFailed = true;
      }
      if (!glossaryDbFailed) {
        const glossCandidates: Array<{
          formKey: string;
          zipf: number | null;
          entry: import("./cache").KindleGlossaryEntry;
        }> = [];
        for (const [form, entries] of Object.entries(entriesMap)) {
          if (!Array.isArray(entries) || entries.length === 0) continue;
          // Prioridad a palabras raras/frontera (zipf < 4.2 o sin zipf con definición):
          // son las que el lector realmente consulta en Kindle. Si la ficha principal
          // con definición es cotidiana (zipf >= 4.2), se omite del artefacto R2.
          const entry = entries.find((e) => Boolean(e.senses?.[0]?.definition?.trim()));
          if (!entry) continue;
          if (entry.zipf != null && entry.zipf >= KINDLE_GLOSS_MAX_ZIPF) continue;
          let gloss = entry.senses[0].definition.trim();
          if (gloss.length > KINDLE_GLOSS_MAX_CHARS) {
            gloss = gloss.slice(0, KINDLE_GLOSS_MAX_CHARS).trimEnd() + "…";
          }
          glossCandidates.push({
            formKey: form.toLowerCase(),
            zipf: entry.zipf ?? null,
            entry: {
              lemma: (entry.lemma || form).toLowerCase(),
              pos: entry.pos ?? null,
              gloss,
              ipa: entry.ipa ?? null,
            },
          });
        }
        // Más raras primero (menor zipf ascendente; sin zipf al final del rango raro)
        // dentro de un tope acotado de entradas para preservar el presupuesto R2.
        glossCandidates.sort((a, b) => {
          const za = a.zipf ?? KINDLE_GLOSS_MAX_ZIPF;
          const zb = b.zipf ?? KINDLE_GLOSS_MAX_ZIPF;
          return za - zb || a.formKey.localeCompare(b.formKey);
        });
        for (const item of glossCandidates.slice(0, KINDLE_GLOSS_MAX_ENTRIES)) {
          glossary[item.formKey] = item.entry;
        }
      }
    }
    if (glossaryDbFailed) {
      // Sin caché: la próxima petición vuelve a parsear y reintenta el glosario.
      return { chapter };
    }
    const cachedChapter = { ...chapter, glossary };
    const cacheWrite = putCachedChapter(bucket, hash, cachedChapter);
    try {
      c.executionCtx.waitUntil(cacheWrite);
    } catch {
      await cacheWrite;
    }
    return { chapter: cachedChapter };
  }
  return { chapter };
}

// 4. Lector de capítulos
kindleRoutes.get("/read/:hash", async (c) => {
  const timer = createTimer();
  const html = (body: string, status?: 200 | 400 | 404 | 500 | 503) => {
    timer.mark("render");
    c.header("Server-Timing", timer.header());
    return c.html(body, status);
  };
  const session = await resolveKindleSession(c);
  timer.mark("session");
  const hash = c.req.param("hash");

  if (!session?.user) {
    const reqUrl = new URL(c.req.url);
    return c.redirect(`/k/login?returnTo=${encodeURIComponent(reqUrl.pathname + reqUrl.search)}`);
  }

  if (!c.env.BOOKS) {
    return html("<h1>Error</h1><p>El almacenamiento no está configurado.</p>", 503);
  }

  const user = { id: session.user.id, email: session.user.email, name: session.user.name };
  const requestedSection = c.req.query("section") ?? c.req.query("chapter");
  const requestedPage = c.req.query("page");
  const savedWord = c.req.query("savedWord");
  const markedKnown = c.req.query("markedKnown");
  const lookupWord = c.req.query("lookup")?.trim() || "";
  const wantsPriming = c.req.query("priming") === "1" || c.req.query("prep") === "1";
  const rawMode = c.req.query("mode");
  const rawSize = c.req.query("size");
  const rawLayout = c.req.query("layout");
  const rawMargin = c.req.query("margin");
  const rawFont = c.req.query("font");
  const rawInvert = c.req.query("invert");

  // Preferencias de la cuenta + posición guardada en una sola ronda paralela
  const needsPosition = requestedSection === undefined || requestedPage === undefined;
  const [{ prefs, persisted: prefsPersisted, themePersisted }, lastPos] = await Promise.all([
    loadKindlePrefs(c.env, user.id),
    needsPosition
      ? withClient(c.env, (client) =>
          client
            .query<{ sectionIndex: number; ratio: number | null; anchor: string | null }>(
              `SELECT section_index AS "sectionIndex", ratio, anchor FROM lecta_user_positions
               WHERE user_id = $1 AND book_hash = $2`,
              [user.id, hash],
            )
            .then((res) => res.rows[0] ?? null)
            .catch(() => null),
        )
      : Promise.resolve(null),
  ]);
  timer.mark("db");

  // Precedencia: parámetro explícito > fila de la cuenta > cookie > default.
  // Sin fila guardada la cookie del dispositivo conserva su efecto previo.
  const cookieMargin = getCookie(c, "lecta_k_margin");
  const margin = normalizeMargin(rawMargin ?? (prefsPersisted ? prefs.margin : cookieMargin));

  if (rawMargin && VALID_MARGINS.has(rawMargin as KindleMargin)) {
    c.header(
      "Set-Cookie",
      `lecta_k_margin=${margin}; Path=/; Max-Age=31536000; SameSite=Lax`,
      { append: true },
    );
  }

  const VALID_MODES = new Set(["clean", "paragraphs", "lexicon", "anchors"]);
  const mode = (rawMode && VALID_MODES.has(rawMode)
    ? rawMode
    : prefsPersisted ? prefs.approach : "clean") as
    "clean" | "paragraphs" | "lexicon" | "anchors";
  const VALID_SIZES = new Set(["sm", "md", "lg", "xl", "xxl"]);
  const size = (rawSize && VALID_SIZES.has(rawSize)
    ? rawSize
    : prefsPersisted ? prefs.fontSize : "md") as
    "sm" | "md" | "lg" | "xl" | "xxl";
  const fontFamily = (rawFont && VALID_KINDLE_FONT_FAMILIES.has(rawFont)
    ? rawFont
    : prefsPersisted ? prefs.fontFamily : "literata");
  const cookieHeader = c.req.header("cookie") || "";
  const cookieLayout = cookieHeader.includes("lecta_k_layout=scroll") ? "scroll" : "paged";
  const inverted = resolveKindleInverted({ rawInvert, prefs, themePersisted, cookieHeader });
  if (rawInvert === "1" || rawInvert === "0") {
    c.header("Set-Cookie", `lecta_k_invert=${inverted ? "1" : "0"}; Path=/; Max-Age=31536000; SameSite=Lax`, { append: true });
  }
  const layout: "paged" | "scroll" = rawLayout === "scroll" || rawLayout === "paged"
    ? rawLayout
    : (prefsPersisted ? prefs.layout : cookieLayout);
  const querySuffix = `${rawMode ? `&mode=${encodeURIComponent(rawMode)}` : ""}${rawSize ? `&size=${encodeURIComponent(rawSize)}` : ""}${layout !== "paged" ? `&layout=${layout}` : ""}&margin=${margin}${rawFont ? `&font=${encodeURIComponent(rawFont)}` : ""}${rawInvert === "1" || rawInvert === "0" ? `&invert=${rawInvert}` : ""}`;
  const renderQuerySuffix = `&mode=${encodeURIComponent(mode)}&size=${encodeURIComponent(size)}&layout=${layout}&margin=${margin}&font=${encodeURIComponent(fontFamily)}&invert=${inverted ? "1" : "0"}`;

  if (requestedSection === undefined) {
    const targetSection = lastPos ? Number(lastPos.sectionIndex) || 0 : 0;
    return c.redirect(`/k/read/${encodeURIComponent(hash)}?section=${targetSection}${querySuffix}`);
  }

  const sectionIndex = Math.max(0, parseInt(requestedSection, 10) || 0);

  // Capítulo desde caché R2/memoria (K4); en miss se descarga el EPUB,
  // se parsea y se guarda el artefacto derivado del contenido.
  const loaded = await loadKindleChapterForRead(c, user.id, hash, sectionIndex, timer);
  if (loaded.notFound) {
    return html(
      `<h1>Libro no encontrado</h1><p>No se encontró este libro en tu cuenta.</p><p><a href="/k">Volver a la biblioteca</a></p>`,
      404,
    );
  }
  if (loaded.tooBig) {
    return html(
      `<h1>Libro demasiado grande</h1><p>Este archivo supera el límite para lectura en el dispositivo (40 MB). Ábrelo en la app de tu celular o navegador.</p><p><a href="/k">Volver a la biblioteca</a></p>`,
      400,
    );
  }
  const chapter = loaded.chapter;
  if (!chapter) {
    return html(
      `<h1>Error de lectura</h1><p>No se pudo procesar el contenido de este libro.</p><p><a href="/k">Volver a la biblioteca</a></p>`,
      500,
    );
  }

  const bookLang = normalizeKindleLanguage(chapter.language);

  // K6 — Vista de índice del libro (TOC real del EPUB, mismo request del lector)
  if (c.req.query("toc") === "1") {
    const requestUrl = new URL(c.req.url);
    return html(
      renderKindleTocView({
        user,
        inverted,
        bookHash: hash,
        bookTitle: chapter.bookTitle,
        bookAuthor: chapter.bookAuthor,
        toc: chapter.toc ?? [],
        currentSection: chapter.sectionIndex,
        querySuffix: renderQuerySuffix,
        backUrl: `${requestUrl.pathname}${requestUrl.search
          .replace(/([?&])toc=1&?/, "$1")
          .replace(/[?&]$/, "")}`,
        language: bookLang,
      }),
    );
  }

  // Resaltados sincronizados + palabras del Cuaderno en una sola conexión pg (Promise.all)
  const readerDbData = getConnectionString(c.env)
    ? await withClient(c.env, async (client) => {
        const [annRows, legacyRows, savedRows] = await Promise.all([
          client
            .query<{ text: string }>(
              `SELECT text FROM lecta_user_annotations
               WHERE user_id = $1 AND book_hash = $2 AND section_index = $3
                 AND kind = 'passage' AND deleted = false AND text IS NOT NULL`,
              [user.id, hash, sectionIndex],
            )
            .then((res) => res.rows.map((r) => r.text))
            .catch(() => [] as string[]),
          client
            .query<{ text: string }>(
              `SELECT text FROM lecta_user_highlights
               WHERE user_id = $1 AND book_hash = $2 AND section_index = $3 AND deleted = false`,
              [user.id, hash, sectionIndex],
            )
            .then((res) => res.rows.map((r) => r.text))
            .catch(() => [] as string[]),
          client
            .query<{
              form: string;
              lemma?: string | null;
              pos?: string | null;
              meaning?: string | null;
            }>(
              `SELECT LOWER(form) AS form, lemma, pos, meaning FROM lecta_user_words
               WHERE user_id = $1 AND language = $2 AND deleted = false`,
              [user.id, bookLang],
            )
            .then((res) => res.rows)
            .catch(
              () =>
                [] as {
                  form: string;
                  lemma?: string | null;
                  pos?: string | null;
                  meaning?: string | null;
                }[],
            ),
        ]);
        return {
          highlights: [...new Set([...annRows, ...legacyRows])],
          savedWords: savedRows,
        };
      })
    : null;
  timer.mark("db");
  const highlightRows = readerDbData?.highlights ?? [];
  const highlightedHtml = applyHighlights(chapter.contentHtml, highlightRows);

  // Paginación del capítulo en pantallas discretas (Zero-Scroll en modo paged)
  const viewport = parseKindleViewportCookie(getCookie(c, "lecta_k_vp"));
  const pages = paginateChapter(highlightedHtml, {
    size,
    margin,
    lineHeight: prefs.lineHeight,
    fontFamily: fontFamily as import("./epub-reader").KindleFontFamily,
    layout,
    mode,
    viewport: viewport ?? undefined,
  });
  timer.mark("paginate");
  const totalPages = Math.max(1, pages.length);

  let pageIndex = 0;
  if (requestedPage === "last") {
    pageIndex = Math.max(0, totalPages - 1);
  } else if (requestedPage !== undefined && requestedPage !== "") {
    const parsed = Number.parseInt(requestedPage, 10);
    pageIndex = Number.isFinite(parsed) ? Math.min(Math.max(0, parsed), totalPages - 1) : 0;
  } else if (lastPos && Number(lastPos.sectionIndex) === sectionIndex) {
    const normalizedAnchor =
      typeof lastPos.anchor === "string"
        ? lastPos.anchor.replace(/\s+/g, " ").trim().slice(0, 40).toLowerCase()
        : "";
    const anchorPageIdx =
      normalizedAnchor.length >= 8
        ? pages.findIndex((p) =>
            stripHtml(p).replace(/\s+/g, " ").toLowerCase().includes(normalizedAnchor),
          )
        : -1;
    if (anchorPageIdx >= 0) {
      pageIndex = anchorPageIdx;
    } else if (lastPos.ratio != null) {
      const clampedRatio = Math.min(1, Math.max(0, Number(lastPos.ratio) || 0));
      pageIndex = Math.min(
        totalPages - 1,
        Math.max(0, Math.round(clampedRatio * Math.max(0, totalPages - 1))),
      );
    }
  }

  // Llegada desde una nota o referencia interna (rewriteInternalLinks): es una
  // consulta de paso, no un avance de lectura.
  const fromLink = c.req.query("from") === "link";

  // Antesala de pre-lectura adaptativa opcional bajo demanda (?priming=1, o alias ?prep=1):
  // nunca intercepta pageIndex === 0 de forma automática.
  if (wantsPriming && !lookupWord && !savedWord && !markedKnown) {
    const cleanText = stripHtml(chapter.contentHtml);

    // 1. Cargar historial del usuario para estimar theta y lemas conocidos
    const pgKnowledge =
      (getConnectionString(c.env)
        ? await withClient(c.env, (client) =>
            client
              .query<{ lemma: string; known: boolean }>(
                `SELECT LOWER(lemma) AS lemma, known FROM lecta_user_knowledge
                 WHERE user_id = $1 AND language = $2 AND deleted = false`,
                [user.id, bookLang],
              )
              .then((res) => res.rows)
              .catch(() => []),
          )
        : []) ?? [];
    timer.mark("db");

    const knownLemmas = new Set<string>();
    const learningRetrievability = new Map<string, number>();
    for (const row of pgKnowledge) {
      if (row.known) knownLemmas.add(row.lemma);
      else learningRetrievability.set(row.lemma, 0.5);
    }

    // Dificultad por palabra para θ: zipf del catálogo de una muestra acotada
    // (RU del cluster compartido). Sin catálogo, θ cae a la proporción.
    const zipfByLemma = new Map<string, number>();
    if (pgKnowledge.length > 0 && getConnectionString(c.env)) {
      const sample = pgKnowledge.slice(0, KINDLE_THETA_SAMPLE).map((row) => row.lemma);
      const entries = (await withClient(
        c.env,
        (client) => findEntriesForForms(client, bookLang, sample),
        true,
      ).catch(() => ({}))) as Record<string, import("../lexicon").LexiconEntryView[]>;
      for (const [form, list] of Object.entries(entries)) {
        const zipf = Array.isArray(list) ? list[0]?.zipf : null;
        if (typeof zipf === "number" && Number.isFinite(zipf)) zipfByLemma.set(form, zipf);
      }
    }
    const knowledgeRecords = kindleThetaRecords(pgKnowledge, zipfByLemma);

    const theta = estimateThetaFromD1Knowledge(knowledgeRecords, bookLang);
    const userState: KindleUserLexicalState = {
      theta,
      knownLemmas,
      learningRetrievability,
    };

    // 2. Construir catálogo léxico relevante para este capítulo
    const lexiconCatalog = new Map<string, { beta: number; gloss: string; pos?: string; zipf?: number | null }>();

    if (bookLang === "en") {
      for (const [w, item] of Object.entries(ENGLISH_CORE_LEXICON)) {
        // El núcleo es vocabulario frecuente: sin zipf la compuerta < 4.0
        // lo dejaba pasar a la antesala. Sin medición del banco cuenta
        // como frecuente (4.0) y se descarta; el catálogo lo sobrescribe si
        // tiene zipf propio.
        const zipf = calibrationBankZipf(w, "en") ?? 4.0;
        lexiconCatalog.set(w, {
          beta: Math.max(-2.0, Math.min(3.5, 4.0 - zipf)),
          gloss: item.translation ? `${item.translation}: ${item.definition}` : item.definition,
          pos: item.pos,
          zipf,
        });
      }
    }

    const candidateForms = extractChapterPrepCandidates(chapter.contentHtml, bookLang);
    const filtered = candidateForms.filter((f) => !knownLemmas.has(f)).slice(0, 100);
    if (filtered.length > 0 && getConnectionString(c.env)) {
      const entriesMap: Record<string, import("../lexicon").LexiconEntryView[]> =
        (await withClient(c.env, (client) =>
          findEntriesForForms(client, bookLang, filtered),
          true,
        ).catch(() => ({}))) as Record<string, import("../lexicon").LexiconEntryView[]>;

      for (const [form, entries] of Object.entries(entriesMap)) {
        if (Array.isArray(entries) && entries.length > 0) {
          const entry = entries[0];
          const gloss = entry.senses?.[0]?.definition?.trim();
          if (gloss) {
            const lemma = (entry.lemma || form).toLowerCase();
            lexiconCatalog.set(lemma, {
              beta: entry.zipf != null ? Math.max(-2.0, Math.min(3.5, 4.0 - entry.zipf)) : 0.6,
              gloss,
              pos: entry.pos || undefined,
              zipf: entry.zipf ?? null,
            });
          }
        }
      }
    }
    timer.mark("db");

    // 3. Seleccionar palabras óptimas según Rasch + ZPD
    const primingWords = selectKindleChapterPrimingWords(
      cleanText,
      bookLang,
      userState,
      lexiconCatalog,
      { maxWords: 5, isForeignLang: bookLang !== "es" },
    );

    if (primingWords.length > 0) {
      let savedNotice: string | null = null;
      if (savedWord) {
        savedNotice = `Palabra «${savedWord}» guardada en tu Cuaderno.`;
      } else if (markedKnown) {
        savedNotice = `Palabra «${markedKnown}» marcada como conocida.`;
      }

      const readUrl = `/k/read/${encodeURIComponent(hash)}?section=${chapter.sectionIndex}&page=${pageIndex}&primed=1${renderQuerySuffix}`;
      return html(
        renderKindleChapterPrimingView({
          nonce: kindleScriptNonce(c.req.raw),
          user,
          inverted,
          bookId: hash,
          bookHash: hash,
          bookTitle: chapter.bookTitle,
          bookAuthor: chapter.bookAuthor,
          chapterTitle: chapter.chapterTitle,
          chapterIndex: chapter.sectionIndex,
          sectionIndex: chapter.sectionIndex,
          totalSections: chapter.totalSections,
          bookLang,
          lang: bookLang,
          isForeignLang: bookLang !== "es",
          words: primingWords,
          readUrl,
          currentUrl: `${new URL(c.req.url).pathname}${new URL(c.req.url).search}`,
          savedNotice,
        }),
      );
    }
  }

  const rawPageHtml = pages[pageIndex] || "<p>Sin contenido.</p>";

  // Palabras del Cuaderno del usuario en este idioma (ya cargadas en readerDbData)
  const savedWordsRows = readerDbData?.savedWords ?? [];

  const savedWordsSet = new Set<string>();
  const savedWordsByForm = new Map<
    string,
    { lemma: string; pos: string | null; gloss: string }
  >();
  if (Array.isArray(savedWordsRows)) {
    for (const row of savedWordsRows) {
      if (!row.form) continue;
      const formKey = row.form.toLowerCase();
      savedWordsSet.add(formKey);
      const meaning = typeof row.meaning === "string" ? row.meaning.trim() : "";
      if (meaning) {
        const entry = {
          lemma: (row.lemma || formKey).toLowerCase(),
          pos: row.pos ?? null,
          gloss: meaning,
        };
        savedWordsByForm.set(formKey, entry);
        if (entry.lemma && !savedWordsByForm.has(entry.lemma)) {
          savedWordsByForm.set(entry.lemma, entry);
        }
      }
    }
  }

  // Formatear texto según modo y enlazar palabras con spans inertes.
  // «Anclas de lectura» usa formato limpio + prefijos en negrita.
  const formattedHtml = formatChapterHtmlForMode(
    rawPageHtml,
    mode === "anchors" ? "clean" : mode,
  );
  const interactivePageHtml = wrapWordsWithLinks(
    formattedHtml,
    savedWordsSet,
    { anchors: mode === "anchors" },
  );

  // Tarjetas de diccionario embebidas (sin recarga): palabras guardadas del usuario
  // y palabras raras/frontera del glosario del capítulo presentes en la página actual.
  // Ocultas por defecto; se muestran con :target vía JS (location.hash) o fallback ?lookup=.
  const chapterGlossary =
    ((loaded.chapter as { glossary?: Record<string, { lemma: string; pos: string | null; gloss: string; ipa?: string | null }> })?.glossary) || {};
  const cleanPageUrlForDict = `/k/read/${encodeURIComponent(hash)}?section=${chapter.sectionIndex}&page=${pageIndex}${renderQuerySuffix}`;
  const pageTextForDict = stripHtml(rawPageHtml);
  let dictCardsHtml = "";
  const seenDictWords = new Set<string>();
  for (const w of extractPageWords(rawPageHtml, bookLang)) {
    const key = w.toLowerCase();
    if (seenDictWords.has(key)) continue;
    const saved = savedWordsByForm.get(key);
    const glossEntry = chapterGlossary[key];
    const g = saved
      ? {
          lemma: saved.lemma || glossEntry?.lemma || key,
          pos: saved.pos ?? glossEntry?.pos ?? null,
          gloss: saved.gloss,
          ipa: glossEntry?.ipa ?? null,
        }
      : glossEntry;
    if (!g) continue;
    seenDictWords.add(key);
    const isSavedInNotebook = savedWordsSet.has(key);
    // Misma oración episódica que el fallback ?lookup= (alimenta el cloze).
    const dictContextSentence = extractCompactContextSentence(pageTextForDict, key) || "";
    const saveForm = isSavedInNotebook
      ? `<div class="inline-lookup-pos" style="margin-top:6px;">En tu Cuaderno</div>`
      : user && g.gloss
        ? `
      <form method="POST" action="/k/vocab/add" style="margin-top:6px;" data-dict-save="1">
        <input type="hidden" name="form" value="${escapeHtml(key)}" />
        <input type="hidden" name="lemma" value="${escapeHtml(g.lemma || key)}" />
        <input type="hidden" name="pos" value="${escapeHtml(g.pos || "")}" />
        <input type="hidden" name="meaning" value="${escapeHtml(g.gloss)}" />
        <input type="hidden" name="context" value="${escapeHtml(dictContextSentence)}" />
        <input type="hidden" name="bookHash" value="${escapeHtml(hash)}" />
        <input type="hidden" name="language" value="${escapeHtml(bookLang)}" />
        <input type="hidden" name="returnTo" value="${escapeHtml(cleanPageUrlForDict)}" />
        <button type="submit" class="btn btn-sm btn-primary" style="padding:6px 12px; font-size:0.85rem; min-height:44px;">+ Guardar en mi Cuaderno</button>
      </form>`
        : "";
    dictCardsHtml += `
      <div class="dict-card" id="dict-${escapeHtml(key)}" role="dialog" aria-label="Definición de ${escapeHtml(key)}">
        <div class="inline-lookup-header">
          <div>
            <span class="inline-lookup-word">${escapeHtml(key)}</span>
            ${g.pos ? `<span class="inline-lookup-pos">(${escapeHtml(g.pos)})</span>` : ""}
            ${g.ipa ? `<span class="inline-lookup-pos">${escapeHtml(g.ipa)}</span>` : ""}
          </div>
          <a href="${escapeHtml(cleanPageUrlForDict)}" class="inline-lookup-close">Cerrar</a>
        </div>
        <div class="inline-lookup-def">${escapeHtml(g.gloss)}</div>
        ${saveForm}
      </div>`;
  }

  // Consulta de definición en línea si se pulsó una palabra
  let lookupResult: InlineLookupResult | null = null;
  if (lookupWord) {
    const contextSentence = extractCompactContextSentence(stripHtml(rawPageHtml), lookupWord) || null;
    try {
      const entries = await withClient(c.env, (client) =>
        findEntries(client, bookLang, lookupWord.toLowerCase()),
      );
      lookupResult = {
        word: lookupWord,
        entries: entries || [],
        contextSentence,
      };
      timer.mark("db");
    } catch {
      lookupResult = {
        word: lookupWord,
        entries: [],
        contextSentence,
      };
    }
  }

  // Guardar la posición de lectura actualizada y registrar actividad en la base de datos
  const pageRatio = totalPages > 1 ? pageIndex / (totalPages - 1) : 0;
  const progress = chapter.totalSections > 1
    ? Math.min(1, Math.max(0, (chapter.sectionIndex + pageRatio) / chapter.totalSections))
    : pageRatio;

  const now = Date.now();
  const pageAnchor =
    stripHtml(rawPageHtml).replace(/\s+/g, " ").trim().slice(0, 80) || null;
  const isAuxPageAction = Boolean(lookupWord || savedWord || markedKnown);
  const savePositionPromise = fromLink || isAuxPageAction ? null : withClient(c.env, async (client) => {
    await client.query(
      `INSERT INTO lecta_user_positions
         (user_id, book_hash, section_index, scroll_top, ratio, progress, anchor, anchor_offset, updated_at, synced_at)
       VALUES ($1, $2, $3, 0, $4, $5, $6, 0, $7, $7)
       ON CONFLICT (user_id, book_hash) DO UPDATE SET
         section_index = excluded.section_index,
         scroll_top = 0,
         ratio = excluded.ratio,
         progress = excluded.progress,
         anchor = excluded.anchor,
         anchor_offset = 0,
         updated_at = excluded.updated_at,
         synced_at = excluded.synced_at
       WHERE excluded.updated_at >= lecta_user_positions.updated_at`,
      [user.id, hash, chapter.sectionIndex, pageRatio, progress, pageAnchor, now],
    );
    // Evento puntual por página: la bitácora es append-only por id y el
    // merge descarta updates de filas ya conocidas, así que no se puede
    // estirar ended_at después — se registra el instante real.
    const actId = `k_${hash}_${chapter.sectionIndex}_${pageIndex}_${now}`;
    await client.query(
      `INSERT INTO lecta_user_activity (user_id, id, book_hash, started_at, ended_at, synced_at)
       VALUES ($1, $2, $3, $4, $4, $4)
       ON CONFLICT (user_id, id) DO NOTHING`,
      [user.id, actId, hash, now],
    ).catch(() => null);
  }).catch(() => null);

  if (savePositionPromise) {
    try {
      c.executionCtx.waitUntil(savePositionPromise);
    } catch {
      await savePositionPromise;
    }
  }

  let savedNotice: string | null = null;
  if (savedWord) {
    savedNotice = `Palabra «${savedWord}» guardada en tu Cuaderno.`;
  } else if (markedKnown) {
    savedNotice = `Palabra «${markedKnown}» marcada como conocida.`;
  }

  const chapterKeyLemmas = new Set<string>();
  for (const entry of Object.values(chapterGlossary)) {
    if (entry.lemma) chapterKeyLemmas.add(entry.lemma);
  }
  const chapterKeyWordCount = chapterKeyLemmas.size;

  return html(
    renderReaderView({
        nonce: kindleScriptNonce(c.req.raw),
      user,
      bookHash: hash,
      bookTitle: chapter.bookTitle,
      bookAuthor: chapter.bookAuthor,
      chapterTitle: chapter.chapterTitle,
      contentHtml: interactivePageHtml,
      sectionIndex: chapter.sectionIndex,
      totalSections: chapter.totalSections,
      pageIndex,
      totalPages,
      language: bookLang,
      savedNotice,
      lookupResult,
      dictCardsHtml,
      mode,
      size,
      margin,
      fontFamily,
      lineHeight: prefs.lineHeight,
      align: prefs.align,
      primingUrl:
        chapterKeyWordCount > 0
          ? `/k/read/${encodeURIComponent(hash)}?section=${chapter.sectionIndex}&page=${pageIndex}&priming=1${renderQuerySuffix}`
          : null,
      primingCount: chapterKeyWordCount > 0 ? Math.min(5, chapterKeyWordCount) : null,
      layout,
      inverted,
      externalCssUrl: KINDLE_CSS_PATH,
      tocUrl:
        (chapter.toc?.length ?? 0) > 0
          ? `/k/read/${encodeURIComponent(hash)}?section=${chapter.sectionIndex}&toc=1${renderQuerySuffix}`
          : null,
      // Sin section: el lector restaura la posición guardada, que from=link no pisó.
      returnUrl: fromLink ? `/k/read/${encodeURIComponent(hash)}?${renderQuerySuffix.slice(1)}` : null,
    }),
  );
});

// 5. Servidor de recursos e imágenes del EPUB
kindleRoutes.get("/read/:hash/resource", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    return c.text("No autorizado", 401);
  }

  const hash = c.req.param("hash");
  const resourcePath = c.req.query("path");
  if (!resourcePath) {
    return c.text("Ruta de recurso faltante", 400);
  }

  if (!(await kindleUserOwnsBook(c.env, session.user.id, hash))) {
    return c.text("Libro no encontrado", 404);
  }

  // Recurso cacheado por (hash, ruta): evita bajar el EPUB entero por imagen
  const resBucket = c.env.BOOKS;
  const cachedRes = await getCachedResource(resBucket, hash, resourcePath);
  if (cachedRes) {
    return new Response(cachedRes.body, {
      headers: {
        "Content-Type": cachedRes.contentType,
        "Cache-Control": "private, max-age=86400",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const epubObj = await loadEpubObjectForKindle(c.env, session.user.id, hash);
  if (!epubObj) {
    return c.text("Libro no encontrado", 404);
  }
  if ((epubObj.size ?? 0) > KINDLE_MAX_EPUB_BYTES) {
    return c.text("Libro demasiado grande para el dispositivo", 413);
  }

  const data = new Uint8Array(await epubObj.arrayBuffer());
  const resource = await getEpubResource(data, resourcePath);
  if (!resource) {
    return c.text("Recurso no encontrado en el EPUB", 404);
  }

  if (!SAFE_EPUB_ASSET_MIMES.has(resource.mimeType)) {
    return c.text("Unsupported resource type", 415);
  }

  const cacheWrite = putCachedResource(
    resBucket,
    hash,
    resourcePath,
    resource.data,
    resource.mimeType,
  );
  try {
    c.executionCtx.waitUntil(cacheWrite);
  } catch {
    void cacheWrite;
  }

  return new Response(resource.data as unknown as BodyInit, {
    headers: {
      "Content-Type": resource.mimeType,
      "Cache-Control": "private, max-age=86400",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

// 6. Diccionario y consulta de definiciones
kindleRoutes.get("/lookup", async (c) => {
  const session = await resolveKindleSession(c);
  const user = session?.user
    ? { id: session.user.id, email: session.user.email, name: session.user.name }
    : null;

  const query = c.req.query("q")?.trim() || "";
  const saved = c.req.query("saved") === "1";
  const returnTo = safeKindleReturn(c.req.query("returnTo"), "/k");
  const bookHash = c.req.query("bookHash") || "";

  const lookupLang = normalizeKindleLanguage(
    c.req.query("lang") ?? c.req.query("language"),
  );
  let entries: import("../lexicon").LexiconEntryView[] | null = null;
  if (query) {
    try {
      entries = (await withClient(c.env, (client) =>
        findEntries(client, lookupLang, query.toLowerCase()),
      )) ?? [];
    } catch {
      entries = [];
    }
  }

  const inverted = await kindleInvertedFor(c, user?.id);
  return c.html(
    renderLookupView({
      user,
      inverted,
      query,
      entries,
      saved,
      returnTo,
      bookHash,
    }),
  );
});

// 7. Guardar palabra en el Cuaderno
kindleRoutes.post("/vocab/add", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    return c.redirect("/k/login");
  }

  const body = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
  const form = typeof body.form === "string" ? body.form.trim() : "";
  let lemma = typeof body.lemma === "string" ? body.lemma.trim() : form;
  let pos = typeof body.pos === "string" ? body.pos.trim() : null;
  let meaning = typeof body.meaning === "string" ? body.meaning.trim() : null;
  const context = typeof body.context === "string" && body.context.trim() ? body.context.trim().slice(0, 280) : null;
  const bookHash = typeof body.bookHash === "string" ? body.bookHash.trim() : null;
  const returnTo = safeKindleReturn(body.returnTo);

  if (!form) {
    return c.redirect(returnTo);
  }

  const language = normalizeKindleLanguage(
    typeof body.language === "string" ? body.language : (typeof body.lang === "string" ? body.lang : undefined),
  );

  // Si no se proporcionó significado, buscarlo en el catálogo léxico
  if (!meaning) {
    try {
      const entries = await withClient(c.env, (client) =>
        findEntries(client, language, form.toLowerCase()),
      );
      if (entries && entries.length > 0) {
        lemma = entries[0].lemma || lemma;
        pos = entries[0].pos || pos;
        meaning = entries[0].senses[0]?.definition || null;
      }
    } catch {
      // Ignorar fallo de búsqueda
    }
  }

  const now = Date.now();
  await withClient(c.env, async (client) => {
    await client.query(
      `INSERT INTO lecta_user_words
         (user_id, language, form, lemma, pos, meaning, context, book_hash, saved_at, updated_at, presented_at, card, deleted, synced_at)
       VALUES ($1, $9, $2, $3, $4, $5, $6, $7, $8, $8, $10::INT8, $11::JSONB, false, $8)
       ON CONFLICT (user_id, language, form) DO UPDATE SET
         lemma = excluded.lemma,
         pos = excluded.pos,
         meaning = excluded.meaning,
         context = COALESCE(excluded.context, lecta_user_words.context),
         book_hash = COALESCE(excluded.book_hash, lecta_user_words.book_hash),
         presented_at = COALESCE(lecta_user_words.presented_at, excluded.presented_at),
         card = ${KINDLE_FIRST_CARD_SQL},
         updated_at = excluded.updated_at,
         synced_at = excluded.synced_at,
         deleted = false`,
      [
        session.user.id, form, lemma, pos, meaning, context, bookHash, now, language,
        // Con significado a la vista ya hubo primera exposición (igual que en la app).
        meaning ? now : null,
        meaning ? JSON.stringify(cardDueTomorrow(now)) : null,
      ],
    );
  }).catch(() => null);

  // Si la petición vino del lector directamente, volver al lector con aviso de confirmación
  if (returnTo.includes("/k/read/")) {
    const separator = returnTo.includes("?") ? "&" : "?";
    return c.redirect(`${returnTo}${separator}savedWord=${encodeURIComponent(form)}`);
  }

  const redirectUrl = `/k/lookup?q=${encodeURIComponent(form)}&saved=1&returnTo=${encodeURIComponent(returnTo)}&bookHash=${encodeURIComponent(bookHash || "")}`;
  return c.redirect(redirectUrl);
});

// 7b. Guardar un resaltado de pasaje del lector
kindleRoutes.post("/highlight/add", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    return c.redirect("/k/login");
  }
  const body = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const bookHash = typeof body.bookHash === "string" ? body.bookHash.trim() : "";
  const section = Number.parseInt(String(body.section ?? "0"), 10) || 0;
  const returnTo = safeKindleReturn(body.returnTo, "/k");
  if (text && text.length >= 4 && text.length <= 600 && bookHash) {
    const now = Date.now();
    const id = `kh_${now}_${crypto.randomUUID().slice(0, 8)}`;
    const anchor = text.slice(0, 120);
    await withClient(c.env, (client) =>
      client.query(
        `INSERT INTO lecta_user_annotations
           (user_id, book_hash, id, kind, section_index, anchor, text, created_at, updated_at, deleted, synced_at)
         VALUES ($1, $2, $3, 'passage', $4, $5, $6, $7, $7, false, $7)
         ON CONFLICT (user_id, book_hash, id) DO NOTHING`,
        [session.user.id, bookHash, id, section, anchor, text, now],
      ),
    ).catch(() => null);
  }
  const separator = returnTo.includes("?") ? "&" : "?";
  return c.redirect(`${returnTo}${separator}highlighted=1`, 303);
});

// 8. Marcar palabra como conocida o desconocida en la preparación
kindleRoutes.post("/knowledge/mark", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    return c.redirect("/k/login");
  }

  const body = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
  const lemma = typeof body.lemma === "string" ? body.lemma.trim().toLowerCase() : "";
  const known = body.known === "1" || body.known === "true";
  const returnTo = safeKindleReturn(body.returnTo);
  const language = normalizeKindleLanguage(
    typeof body.language === "string" ? body.language : (typeof body.lang === "string" ? body.lang : undefined),
  );

  if (lemma) {
    const now = Date.now();
    await withClient(c.env, (client) =>
      client.query(
        `INSERT INTO lecta_user_knowledge
           (user_id, language, lemma, known, source, updated_at, deleted, synced_at)
         VALUES ($1, $5, $2, $3, 'preparation', $4, false, $4)
         ON CONFLICT (user_id, language, lemma) DO UPDATE SET
           known = excluded.known,
           source = excluded.source,
           updated_at = excluded.updated_at,
           synced_at = excluded.synced_at,
           deleted = false`,
        [session.user.id, lemma, known, now, language],
      ),
    ).catch(() => null);
  }

  const separator = returnTo.includes("?") ? "&" : "?";
  return c.redirect(`${returnTo}${separator}markedKnown=${encodeURIComponent(lemma)}`);
});

// 9. Práctica rápida de vocabulario E-ink
kindleRoutes.get("/practice", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    const reqUrl = new URL(c.req.url);
    return c.redirect(`/k/login?returnTo=${encodeURIComponent(reqUrl.pathname + reqUrl.search)}`);
  }

  const user = { id: session.user.id, email: session.user.email, name: session.user.name };
  const inverted = await kindleInvertedFor(c, user.id);
  const qIndex = Math.max(0, parseInt(c.req.query("q") || "0", 10) || 0);
  const correctCount = Math.max(0, parseInt(c.req.query("score") || "0", 10) || 0);
  const bookHash = c.req.query("bookHash") || "";
  const returnTo = safeKindleReturn(
    c.req.query("returnTo"),
    bookHash ? `/k/read/${encodeURIComponent(bookHash)}` : "/k",
  );
  // El total se fija en la primera pregunta (min(3, vencidas)) y viaja en
  // la URL: la lista de vencidas se encoge al responder.
  const totalParam = Math.min(3, Math.max(0, parseInt(c.req.query("total") || "0", 10) || 0));
  const isDone =
    c.req.query("done") === "1" || qIndex >= 3 || (totalParam > 0 && qIndex >= totalParam);

  if (isDone) {
    return c.html(
      renderPracticeView({
        inverted,
        user,
        isFinished: true,
        correctCount,
        totalQuestions: totalParam || 3,
        returnTo,
        bookHash,
      }),
    );
  }

  // Palabras para practicar: primero las que toca repasar (FSRS), luego
  // las más recientes del Cuaderno.
  const wordsRows = await withClient(c.env, (client) =>
    client
      .query(
        `SELECT form, lemma, pos, meaning, context, card, language FROM lecta_user_words
         WHERE user_id = $1 AND meaning IS NOT NULL AND ${KINDLE_DUE_SQL}
         ORDER BY (${KINDLE_DUE_SQL}) DESC, saved_at DESC, form ASC LIMIT 15`,
        [user.id, new Date().toISOString()],
      )
      .then((res) => res.rows)
      .catch(() => []),
  );

  const pool = Array.isArray(wordsRows) ? wordsRows : [];
  if (pool.length === 0 && qIndex > 0) {
    // Ya no quedan vencidas a mitad de sesión: se cierra con lo respondido.
    return c.html(
      renderPracticeView({
        inverted,
        user,
        isFinished: true,
        correctCount,
        totalQuestions: totalParam || qIndex,
        returnTo,
        bookHash,
      }),
    );
  }
  if (pool.length === 0) {
    return c.html(
      renderPracticeView({
        inverted,
        user,
        question: null,
        isFinished: false,
        correctCount,
        totalQuestions: 3,
        returnTo,
        bookHash,
      }),
    );
  }
  const totalQuestions = totalParam || Math.min(3, pool.length);
  // La palabra respondida sale de las vencidas (su due queda en el futuro):
  // la siguiente pendiente es siempre la primera. Con pool[qIndex] se
  // saltaban palabras al encogerse la lista.
  const targetWord = pool[0];

  // Distractores del mismo idioma: una glosa de otra lengua delata la respuesta.
  const otherMeanings = pool
    .filter(
      (w) =>
        w.language === targetWord.language &&
        w.lemma !== targetWord.lemma &&
        w.meaning !== targetWord.meaning,
    )
    .map((w) => w.meaning as string);

  // Con pocas vencidas, glosas de otras palabras del Cuaderno del mismo idioma.
  if (otherMeanings.length < 2) {
    const extra = await withClient(c.env, (client) =>
      client
        .query(
          `SELECT meaning FROM lecta_user_words
           WHERE user_id = $1 AND language = $2 AND meaning IS NOT NULL
             AND deleted = false AND lemma IS DISTINCT FROM $3
           ORDER BY saved_at DESC LIMIT 20`,
          [user.id, targetWord.language, targetWord.lemma],
        )
        .then((res) => res.rows as { meaning: string }[])
        .catch(() => [] as { meaning: string }[]),
    );
    for (const row of Array.isArray(extra) ? extra : []) {
      if (
        row.meaning &&
        row.meaning !== targetWord.meaning &&
        !otherMeanings.includes(row.meaning)
      ) {
        otherMeanings.push(row.meaning);
      }
    }
  }

  const fallbackDistractors =
    normalizeKindleLanguage(targetWord.language) === "en"
      ? [
          "Present, appearing, or found everywhere at the same time.",
          "Calmness and composure of mind in the face of difficulty.",
          "A deep feeling of longing or affection for the past.",
        ]
      : [
          "Dicho de una persona o cosa que se encuentra en todas partes a la vez.",
          "Sosiego, tranquilidad y templanza del ánimo ante las dificultades.",
          "Sentimiento de afecto o nostalgia profunda por el pasado.",
        ];

  const distractor1 = otherMeanings[0] || fallbackDistractors[0];
  const distractor2 = otherMeanings[1] || fallbackDistractors[1];

  const correctKey = correctKeyFor(user.id, targetWord.form, qIndex);
  const distractors = [distractor1, distractor2];
  const optionsList = (["A", "B", "C"] as const).map((key) => ({
    key,
    text: key === correctKey ? (targetWord.meaning as string) : distractors.shift()!,
    correct: key === correctKey,
  }));

  return c.html(
    renderPracticeView({
        inverted,
      user,
      question: {
        word: targetWord.form,
        lemma: targetWord.lemma || targetWord.form,
        pos: targetWord.pos,
        contextSentence: (targetWord as { context?: string | null }).context ?? null,
        language: typeof targetWord.language === "string" ? targetWord.language : undefined,
        options: optionsList,
        questionIndex: qIndex,
        totalQuestions,
      },
      correctCount,
      totalQuestions,
      returnTo,
      bookHash,
    }),
  );
});

// 10. Responder pregunta de práctica
kindleRoutes.post("/practice/answer", async (c) => {
  const session = await resolveKindleSession(c);
  if (!session?.user) {
    return c.redirect("/k/login");
  }

  const body = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
  const word = typeof body.word === "string" ? body.word.trim() : "";
  const selectedOption = typeof body.selectedOption === "string" ? body.selectedOption.trim() : "";
  const questionIndex = parseInt(String(body.questionIndex || "0"), 10) || 0;
  const totalQuestions = Math.min(3, Math.max(1, parseInt(String(body.totalQuestions || "3"), 10) || 3));
  let correctCount = parseInt(String(body.correctCount || "0"), 10) || 0;
  const bookHash = typeof body.bookHash === "string" ? body.bookHash.trim() : "";
  const returnTo = safeKindleReturn(body.returnTo);

  const expectedKey = correctKeyFor(session.user.id, word, questionIndex);
  const isCorrect = selectedOption === expectedKey;
  if (isCorrect) {
    correctCount++;
  }

  const now = Date.now();
  // Misma regla que el Cuaderno (EXERCISE_RATING en practice.ts): acertar
  // a la primera vale «good» y gradúa a días; fallar, «again».
  const rating = isCorrect ? "good" : "again";
  const reviewId = `kr_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const actId = `ka_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const eventId = `ke_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const rawLang =
    typeof body.language === "string"
      ? body.language
      : typeof body.lang === "string"
        ? body.lang
        : undefined;
  const requestedLang = normalizeKindleLanguage(rawLang);

  await withClient(c.env, async (client) => {
    // 1. FSRS en lecta_user_words
    const existingRow = await client
      .query<{ card?: unknown; language?: string }>(
        // Con idioma: una forma homógrafa («real», «once») no califica la tarjeta de
        // la otra lengua. Sin él (formularios viejos), la más reciente, como antes.
        rawLang
          ? `SELECT card, language FROM lecta_user_words WHERE user_id = $1 AND form = $2 AND language = $3 ORDER BY updated_at DESC LIMIT 1`
          : `SELECT card, language FROM lecta_user_words WHERE user_id = $1 AND form = $2 ORDER BY updated_at DESC LIMIT 1`,
        rawLang ? [session.user.id, word, requestedLang] : [session.user.id, word],
      )
      .then((res) => res.rows[0] ?? null)
      .catch(() => null);

    const existing = existingRow?.card ?? null;
    const wordLang = normalizeKindleLanguage(existingRow?.language ?? requestedLang);

    // Mismo programador que el cliente (fsrs.ts): fuzz, pasos y retención del ritmo
    // «Equilibrado». El ritmo elegido vive solo en el dispositivo y no llega
    // al servidor, así que aquí se usa el de por defecto.
    const scheduler = fsrs(
      generatorParameters({
        enable_fuzz: true,
        request_retention: KINDLE_REQUEST_RETENTION,
        learning_steps: [...FSRS_STEPS.learning_steps],
        relearning_steps: [...FSRS_STEPS.relearning_steps],
      }),
    );
    let cardObj: Card;
    try {
      cardObj =
        existing && typeof existing === "object"
          ? (existing as Card)
          : createEmptyCard(new Date(now));
      cardObj.due = new Date(cardObj.due);
      if (cardObj.last_review) cardObj.last_review = new Date(cardObj.last_review);
    } catch {
      cardObj = createEmptyCard(new Date(now));
    }

    const scheduled = scheduler.next(
      cardObj,
      new Date(now),
      isCorrect ? Rating.Good : Rating.Again,
    );
    const updatedCard = scheduled.card;

    await client
      .query(
        `UPDATE lecta_user_words
         SET card = $1,
             presented_at = COALESCE(presented_at, $2),
             updated_at = $2,
             synced_at = $2
         WHERE user_id = $3 AND language = $4 AND form = $5`,
        [JSON.stringify(updatedCard), now, session.user.id, wordLang, word],
      )
      .catch(() => null);

    // 2. Insertar en lecta_user_reviews
    await client
      .query(
        `INSERT INTO lecta_user_reviews (user_id, id, language, form, kind, rating, hints, created_at, synced_at)
         VALUES ($1, $2, $3, $4, 'practice', $5, 0, $6, $6)
         ON CONFLICT (user_id, id) DO NOTHING`,
        [session.user.id, reviewId, wordLang, word, rating, now],
      )
      .catch(() => null);

    // 3. Registrar actividad en lecta_user_activity (evento puntual, ver K1.5)
    await client
      .query(
        `INSERT INTO lecta_user_activity (user_id, id, book_hash, started_at, ended_at, synced_at)
         VALUES ($1, $2, $3, $4, $4, $4)
         ON CONFLICT (user_id, id) DO NOTHING`,
        [session.user.id, actId, bookHash || "practice", now],
      )
      .catch(() => null);

    // 4. Registrar evento de compañero en lecta_user_companion_events (contrato GameJournalEvent v1)
    const eventPayload = {
      version: 1,
      id: eventId,
      at: now,
      dayKey: new Date(now).toISOString().slice(0, 10),
      streakBonus: false,
      event: { kind: "review", rating },
    };
    await client
      .query(
        `INSERT INTO lecta_user_companion_events (user_id, id, payload)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, id) DO NOTHING`,
        [session.user.id, eventId, JSON.stringify(eventPayload)],
      )
      .catch(() => null);
  }).catch(() => null);

  const nextIndex = questionIndex + 1;
  const isFinished = nextIndex >= totalQuestions;

  const redirectUrl = isFinished
    ? `/k/practice?done=1&score=${correctCount}&total=${totalQuestions}&bookHash=${encodeURIComponent(bookHash)}&returnTo=${encodeURIComponent(returnTo)}`
    : `/k/practice?q=${nextIndex}&score=${correctCount}&total=${totalQuestions}&bookHash=${encodeURIComponent(bookHash)}&returnTo=${encodeURIComponent(returnTo)}`;

  return c.redirect(redirectUrl);
});


