import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { bearer, captcha, magicLink } from "better-auth/plugins";
import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import {
  DISPOSABLE_EMAIL_MESSAGE,
  isDisposableEmail,
  normalizeEmail,
} from "../shared/email-normalize";
import { invalidateUserPlan } from "./plan-store";
import { cancelBillingForDeletion } from "./stripe";
import {
  getConnectionString,
  logPostgresError,
  resetAccountDataDb,
  withClient,
  type WorkerEnv,
} from "./db";

export { resetAccountDataDb };

type EmailContent = { subject: string; intro: string };

/**
 * Borra un prefijo de R2 paginando con cursor. R2 lista como máximo
 * 1000 objetos por página y delete() acepta como máximo 1000 claves:
 * una sola llamada dejaría huérfanos los libros de usuarios con más
 * de mil objetos.
 */
export async function purgeR2Prefix(
  bucket: R2Bucket,
  prefix: string,
): Promise<void> {
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix, cursor, limit: 1000 });
    if (listed.objects.length > 0) {
      await bucket.delete(listed.objects.map((object) => object.key));
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

/**
 * Purga todo lo asociado a una cuenta: ambos prefijos de R2 (EPUBs
 * propios y libros de usuario), user_books y los códigos de Kindle.
 * Los códigos expirados de cualquier cuenta se limpian de paso.
 */
export async function purgeUserData(
  env: WorkerEnv,
  userId: string,
): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  const tasks: Promise<unknown>[] = [
    withClient(env, async (client) => {
      await client.query("DELETE FROM user_books WHERE user_id = $1", [userId]);
      await client.query(
        "DELETE FROM kindle_link_codes WHERE user_id = $1 OR expires_at < $2",
        [userId, nowSec],
      );
    }),
  ];
  if (env.BOOKS) {
    tasks.push(purgeR2Prefix(env.BOOKS, `books/${userId}/`));
    tasks.push(purgeR2Prefix(env.BOOKS, `user-books/${userId}/`));
    tasks.push(purgeR2Prefix(env.BOOKS, `coach/v1/${userId}/`));
  }
  await Promise.all(tasks);
}

async function sendViaResend(
  env: WorkerEnv,
  email: string,
  url: string,
  content: EmailContent,
) {
  if (!env.RESEND_API_KEY) {
    // Sin servicio de correo el enlace no se puede entregar: fallar es
    // honesto. Nunca registrar el enlace (lleva un token de sesión) ni
    // el correo del destinatario.
    throw new Error("El servicio de correo no está configurado.");
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from:
        env.RESEND_FROM_EMAIL ?? env.RESEND_FROM ?? "Lecta <onboarding@resend.dev>",
      to: [email],
      subject: content.subject,
      html: `<p>Hola,</p><p>${content.intro}</p><p><a href="${url}">${url}</a></p><p>Si no lo pediste, ignora este correo.</p>`,
    }),
  });
  if (!response.ok) {
    // Solo la operación y el código: el cuerpo de Resend puede traer
    // datos del destinatario y el enlace con token jamás se registra.
    console.error(`[correo] envío rechazado por Resend (${response.status})`);
    throw new Error(`No se pudo enviar el enlace (${response.status})`);
  }
}

/**
 * Turnstile en el registro y en el enlace mágico (el que manda correo a
 * cualquier dirección): frena cuentas en masa y el bombardeo de correos
 * que quema la reputación de Resend. Fuera quedan `sign-in/email` (el
 * portal Kindle entra por ahí sin JS; lo cubre el freno por IP) y el
 * reset de contraseña (solo escribe a cuentas existentes). Sin
 * `TURNSTILE_SECRET_KEY` no se exige: así el cliente que manda el token
 * se despliega antes y el secret enciende la exigencia.
 */
/**
 * Orígenes del envoltorio nativo (Capacitor Android, assets empaquetados).
 * Lista cerrada: la usan CORS de /api/* y trustedOrigins de Better Auth.
 * iOS añadirá capacitor://localhost cuando toque.
 */
export const APP_ORIGINS = ["https://localhost"];

export const CAPTCHA_ENDPOINTS = ["/sign-up/email", "/sign-in/magic-link"];

function captchaPlugins(env: WorkerEnv) {
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secretKey) return [];
  return [
    captcha({
      provider: "cloudflare-turnstile",
      secretKey,
      endpoints: CAPTCHA_ENDPOINTS,
      allowedHostnames: ["lectal.app"],
    }),
  ];
}

export const ACCOUNT_EXISTS_MESSAGE = "Ya hay una cuenta con este correo. Inicia sesión.";

/** Dominios de las cuentas de smoke: nunca se tratan como alias. */
const ALIAS_EXEMPT = /(^|\.)(example\.com|smoke\.test)$/;

/**
 * F12: ¿existe otra cuenta con el MISMO buzón pero otro correo literal
 * (`a.b+x@gmail.com` vs `ab@gmail.com`)? Sin migración: la comparación va
 * en SQL sobre "user", filtrada por dominio. Costo: sin índice por
 * expresión es un recorrido de la tabla en cada ALTA (no en inicios de
 * sesión); aceptable mientras "user" sea chica — si crece, columna
 * `email_normalized` indexada.
 */
async function aliasAccountExists(env: WorkerEnv, email: string): Promise<boolean> {
  const literal = email.trim().toLowerCase();
  const normalized = normalizeEmail(literal);
  const at = normalized.lastIndexOf("@");
  if (at < 1) return false;
  const domain = normalized.slice(at + 1);
  if (ALIAS_EXEMPT.test(domain)) return false;
  const local = normalized.slice(0, at);
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  const local_sql = "split_part(split_part(lower(email), '@', 1), '+', 1)";
  const res = await withClient(env, (client) =>
    client.query(
      'SELECT 1 FROM "user" WHERE split_part(lower(email), \'@\', 2) = $1 AND ' +
        `(CASE WHEN $3 THEN replace(${local_sql}, '.', '') ELSE ${local_sql} END) = $2 ` +
        "AND lower(email) <> $4 LIMIT 1",
      [domain, local, gmail, literal],
    ),
  );
  return ((res as { rows?: unknown[] } | undefined)?.rows?.length ?? 0) > 0;
}

async function userExistsByEmail(env: WorkerEnv, email: string): Promise<boolean> {
  const res = await withClient(env, (client) =>
    client.query('SELECT 1 FROM "user" WHERE lower(email) = $1 LIMIT 1', [
      email.trim().toLowerCase(),
    ]),
  );
  return ((res as { rows?: unknown[] } | undefined)?.rows?.length ?? 0) > 0;
}

export function createScopedAuth(env: WorkerEnv, baseURL: string) {
  const pool = new pg.Pool({ connectionString: getConnectionString(env), max: 1 });
  if (typeof pool.on === "function") {
    pool.on("error", (err) => {
      // Evita crash del proceso por error no capturado en eventos de socket (ej. ENOTFOUND transitorio)
      logPostgresError("pool", err);
    });
  }
  const closePool = async () => {
    try {
      if (typeof pool.end === "function") {
        await pool.end();
      }
    } catch {
      // noop
    }
  };
  const auth = betterAuth({
    database: {
      db: new Kysely({ dialect: new PostgresDialect({ pool }) }),
      type: "postgres",
    },
    secret: env.BETTER_AUTH_SECRET,
    baseURL,
    trustedOrigins: APP_ORIGINS,
    advanced: {
      database: {
        // La instancia vive una petición, así que la validación de esquema
        // (introspección del catálogo, 0,4–1,2 s y ~260 lecturas de
        // comentarios) se repetía en cada una: era la sentencia más cara
        // del cluster. El esquema lo garantiza `pnpm db:auth`.
        validateSchema: false,
      },
    },
    session: {
      cookieCache: {
        enabled: true,
        // 5 min: acota la ventana en que una sesión revocada sigue
        // válida desde el caché firmado, sin consultar la base.
        maxAge: 5 * 60,
      },
    },
    // F12: correos temporales no abren cuenta. Solo el ALTA: el before de
    // /sign-up/email corre antes de tocar la base y databaseHooks cubre la
    // creación por enlace mágico; el inicio de sesión de cuentas existentes
    // nunca pasa por aquí.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const isSignUp = ctx.path === "/sign-up/email";
        const isMagic = ctx.path === "/sign-in/magic-link";
        if (!isSignUp && !isMagic) return;
        const email = (ctx.body as { email?: unknown } | undefined)?.email;
        if (typeof email === "string" && isDisposableEmail(email)) {
          // Enlace mágico: un desechable que ya tiene cuenta sigue entrando;
          // si no existe, se corta antes de mandar el correo.
          if (isSignUp || !(await userExistsByEmail(env, email))) {
            throw new APIError("BAD_REQUEST", {
              code: "DISPOSABLE_EMAIL",
              message: DISPOSABLE_EMAIL_MESSAGE,
            });
          }
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (typeof user.email === "string" && isDisposableEmail(user.email)) {
              throw new APIError("BAD_REQUEST", {
                code: "DISPOSABLE_EMAIL",
                message: DISPOSABLE_EMAIL_MESSAGE,
              });
            }
            // Cubre sign-up/email y la creación por enlace mágico.
            if (typeof user.email === "string" && (await aliasAccountExists(env, user.email))) {
              throw new APIError("BAD_REQUEST", {
                code: "ACCOUNT_EXISTS",
                message: ACCOUNT_EXISTS_MESSAGE,
              });
            }
          },
        },
      },
    },
    // Verificación obligatoria del correo (2026-11-23): sin ella cualquiera
    // registraba una dirección ajena con contraseña. El registro manda el
    // enlace y no abre sesión hasta confirmarlo; entrar con contraseña sin
    // verificar reenvía el enlace (sendOnSignIn) y responde 403
    // EMAIL_NOT_VERIFIED. El enlace mágico verifica al usarlo.
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendViaResend(env, user.email, url, {
          subject: "Confirma tu correo en Lecta",
          intro: "Abre este enlace para confirmar tu correo y entrar a Lecta:",
        });
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url }) => {
        await sendViaResend(env, user.email, url, {
          subject: "Restablece tu contraseña de Lecta",
          intro: "Usa este enlace para elegir una nueva contraseña:",
        });
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        sendDeleteAccountVerification: async ({ user, url }) => {
          await sendViaResend(env, user.email, url, {
            subject: "Confirma el borrado de tu cuenta de Lecta",
            intro:
              "Confirma que quieres borrar tu cuenta. Se eliminarán tus libros, tu vocabulario y tus sesiones:",
          });
        },
        beforeDelete: async (user) => {
          // Primero Stripe: si la cancelación falla, el borrado se aborta y
          // la persona no queda pagando una cuenta que ya no existe.
          await cancelBillingForDeletion(env, user.id);
          await purgeUserData(env, user.id);
          invalidateUserPlan(user.id);
        },
      },
    },
    plugins: [
      // requireSignature: el token de sesión crudo (p. ej. filtrado de la base) no basta; hace falta el firmado.
      bearer({ requireSignature: true }),
      ...captchaPlugins(env),
      magicLink({
        expiresIn: 600,
        sendMagicLink: async ({ email, url }) => {
          await sendViaResend(env, email, url, {
            subject: "Tu enlace para entrar a Lecta",
            intro: "Usa este enlace para entrar a Lecta:",
          });
        },
      }),
    ],
  });
  return { auth, pool, closePool };
}

export async function closePoolSafe(
  closePool: () => Promise<void>,
  contextOrExecutionCtx?: unknown,
): Promise<void> {
  let delegated = false;
  try {
    const ctx =
      (contextOrExecutionCtx as { executionCtx?: { waitUntil?: (p: Promise<unknown>) => void } })
        ?.executionCtx ??
      (contextOrExecutionCtx as { waitUntil?: (p: Promise<unknown>) => void });
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(closePool());
      delegated = true;
    }
  } catch {
    delegated = false;
  }
  if (!delegated) {
    await closePool();
  }
}

export function createAuth(env: WorkerEnv, baseURL: string) {
  const { auth, closePool } = createScopedAuth(env, baseURL);
  (auth as unknown as { closePool: () => Promise<void> }).closePool = closePool;
  return auth;
}
