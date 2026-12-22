import { Hono, type Context } from "hono";
import { ownerUser } from "./admin";
import { HASH_PATTERN } from "./book-store";
import { approvedGuideKey, guideKey, invalidateCommunityGuides } from "./community-guides";
import { withClient, type WorkerEnv } from "./db";
import { sanitizePaperBookGuide } from "../shared/paper-guide";
import type { CommunityReviewItem } from "../shared/community-review";

// Revisión de las guías compartidas: solo entran obras de dominio público y
// el dueño aprueba cada una. Quien no es el dueño recibe 404.
export const communityReview = new Hono<{ Bindings: WorkerEnv }>();

type Ctx = Context<{ Bindings: WorkerEnv }>;
const NO_STORE = { "cache-control": "no-store" };
const BASIS_MAX = 300;

const noStorage = (c: Ctx) =>
  c.json({ error: "El almacenamiento no está configurado." }, 503);

communityReview.get("/api/admin/community", async (c) => {
  if (!(await ownerUser(c))) return c.body(null, 404);
  const bucket = c.env.BOOKS;
  if (!bucket) return noStorage(c);
  const res = await withClient(c.env, (client) =>
    client.query<{ book_id: string; title: string; author: string; sharers: number }>(
      `SELECT book_id, MAX(title) AS title, MAX(author) AS author,
              COUNT(DISTINCT user_id)::int AS sharers
         FROM user_books
        WHERE shared = true
        GROUP BY book_id
        ORDER BY MAX(shared_at) DESC
        LIMIT 200`,
    ),
  );
  if (!res) return noStorage(c);

  const items: CommunityReviewItem[] = [];
  for (const row of res.rows) {
    const hash = String(row.book_id);
    if (!HASH_PATTERN.test(hash)) continue;
    const [pending, approved] = await Promise.all([
      bucket.get(guideKey(hash)),
      bucket.head(approvedGuideKey(hash)),
    ]);
    // Lo que se revisa es la guía misma: su título es el que recibe quien
    // la adjunta, y puede no coincidir con el de la fila.
    const guide = pending
      ? sanitizePaperBookGuide(await pending.json().catch(() => null), hash)
      : null;
    if (!guide && !approved) continue;
    items.push({
      hash,
      title: guide?.title || String(row.title ?? ""),
      author: guide?.author || String(row.author ?? ""),
      sharers: Number(row.sharers ?? 1),
      chapters: (guide?.chapters ?? []).slice(0, 8).map((chapter) => chapter.label),
      pendingEtag:
        guide && pending && pending.etag !== approved?.customMetadata?.source
          ? pending.etag
          : null,
      approved: Boolean(approved),
      basis: approved?.customMetadata?.basis ?? "",
    });
  }
  return c.json({ items }, 200, NO_STORE);
});

communityReview.put("/api/admin/community/:hash", async (c) => {
  if (!(await ownerUser(c))) return c.body(null, 404);
  const bucket = c.env.BOOKS;
  if (!bucket) return noStorage(c);
  const hash = c.req.param("hash");
  if (!HASH_PATTERN.test(hash)) return c.json({ error: "Identificador de libro inválido." }, 400);
  const body = (await c.req.json().catch(() => null)) as {
    etag?: unknown;
    basis?: unknown;
  } | null;
  const basis = typeof body?.basis === "string" ? body.basis.trim().slice(0, BASIS_MAX) : "";
  if (!basis) return c.json({ error: "Escribe por qué la obra es de dominio público." }, 400);

  const pending = await bucket.get(guideKey(hash));
  if (!pending) return c.json({ error: "La guía ya no está pendiente." }, 404);
  // Se aprueba exactamente lo que se revisó: si alguien volvió a compartir
  // entre tanto, hay que mirarla otra vez.
  if (pending.etag !== body?.etag)
    return c.json({ error: "La guía cambió. Vuelve a revisarla." }, 409);
  const guide = sanitizePaperBookGuide(await pending.json().catch(() => null), hash);
  if (!guide) return c.json({ error: "La guía del libro no es válida." }, 400);
  await bucket.put(approvedGuideKey(hash), JSON.stringify(guide), {
    httpMetadata: { contentType: "application/json" },
    customMetadata: {
      source: pending.etag,
      basis,
      title: guide.title.slice(0, 300),
      author: guide.author.slice(0, 300),
      approvedAt: new Date().toISOString(),
    },
  });
  invalidateCommunityGuides();
  return c.json({ ok: true }, 200, NO_STORE);
});

// Rechazar o retirar: se borran las dos copias. Volver a compartirla la deja
// otra vez pendiente.
communityReview.delete("/api/admin/community/:hash", async (c) => {
  if (!(await ownerUser(c))) return c.body(null, 404);
  const bucket = c.env.BOOKS;
  if (!bucket) return noStorage(c);
  const hash = c.req.param("hash");
  if (!HASH_PATTERN.test(hash)) return c.json({ error: "Identificador de libro inválido." }, 400);
  await bucket.delete(approvedGuideKey(hash));
  await bucket.delete(guideKey(hash));
  invalidateCommunityGuides();
  return c.json({ ok: true }, 200, NO_STORE);
});
