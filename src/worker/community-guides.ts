import { createTtlCache } from "./ai";

// Compartir deja la guía pendiente en `guides/{hash}.json`; solo la copia
// que el dueño aprueba (community-review.ts) vive en
// `guides-approved/{hash}.json`, y es la única que ven otros lectores.
export const guideKey = (hash: string) => `guides/${hash}.json`;
export const approvedGuideKey = (hash: string) => `guides-approved/${hash}.json`;

// El listado de Comunidad usa las aprobadas. Recorrer R2 en cada GET salía caro; la lista es global y solo cambia
// al aprobar o retirar una guía, así que vive en el isolate con TTL corto y se
// invalida explícitamente en la escritura que la modifica.
export type ApprovedGuideMeta = { title: string; author: string };

const guidesCache = createTtlCache<Map<string, ApprovedGuideMeta>>({
  maxEntries: 1,
  ttlMs: 60_000,
});
const GUIDES_CACHE_KEY = "published";

export function invalidateCommunityGuides(): void {
  guidesCache.clear();
}

// El aislante comparte la caché entre casos del mismo archivo de
// prueba; cada test vuelve a listar R2 desde cero.
export function resetCommunityGuidesCacheForTests(): void {
  guidesCache.clear();
}

export async function publishedGuideHashes(
  bucket: R2Bucket | undefined,
): Promise<Map<string, ApprovedGuideMeta> | null> {
  const cached = guidesCache.get(GUIDES_CACHE_KEY);
  if (cached) return cached;
  if (!bucket) return null;

  const hashes = new Map<string, ApprovedGuideMeta>();
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const listed = await bucket
      .list({ prefix: "guides-approved/", cursor, limit: 1000, include: ["customMetadata"] })
      .catch(() => null);
    if (!listed) return null;
    for (const object of listed.objects) {
      const match = /^guides-approved\/([a-f0-9]{64})\.json$/.exec(object.key);
      if (match)
        hashes.set(match[1], {
          title: object.customMetadata?.title ?? "",
          author: object.customMetadata?.author ?? "",
        });
    }
    if (!listed.truncated) {
      guidesCache.set(GUIDES_CACHE_KEY, hashes);
      return hashes;
    }
    cursor = listed.cursor;
  }
  guidesCache.set(GUIDES_CACHE_KEY, hashes);
  return hashes;
}
