// El WebView de algunos móviles se queda en versiones viejas (visto: Huawei WebView 114 en Android 12) y
// la librería de EPUB usa `Object.groupBy` (Chrome 117): sin él, abrir cualquier libro falla con
// «No pudimos abrir este EPUB». Solo se instalan si faltan y solo en la app nativa (la web no paga bytes).

type Key = string | number | symbol;

export function installPolyfills(): void {
  const O = Object as unknown as Record<string, unknown>;
  if (typeof O.groupBy !== "function") {
    O.groupBy = (items: Iterable<unknown>, fn: (item: unknown, i: number) => Key) => {
      const out: Record<Key, unknown[]> = Object.create(null);
      let i = 0;
      for (const item of items) (out[fn(item, i++)] ??= []).push(item);
      return out;
    };
  }
  const M = Map as unknown as Record<string, unknown>;
  if (typeof M.groupBy !== "function") {
    M.groupBy = (items: Iterable<unknown>, fn: (item: unknown, i: number) => unknown) => {
      const out = new Map<unknown, unknown[]>();
      let i = 0;
      for (const item of items) {
        const key = fn(item, i++);
        const list = out.get(key);
        if (list) list.push(item);
        else out.set(key, [item]);
      }
      return out;
    };
  }
  const P = Promise as unknown as Record<string, unknown>;
  if (typeof P.withResolvers !== "function") {
    P.withResolvers = () => {
      let resolve!: (v: unknown) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }
  const A = Array as unknown as Record<string, unknown>;
  if (typeof A.fromAsync !== "function") {
    A.fromAsync = async (source: AsyncIterable<unknown> | Iterable<unknown>) => {
      const out: unknown[] = [];
      for await (const item of source as AsyncIterable<unknown>) out.push(item);
      return out;
    };
  }
  const proto = (globalThis.ReadableStream?.prototype ?? null) as unknown as Record<
    symbol,
    unknown
  > | null;
  if (proto && typeof proto[Symbol.asyncIterator] !== "function") {
    proto[Symbol.asyncIterator] = async function* (this: ReadableStream) {
      const reader = this.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally {
        reader.releaseLock();
      }
    };
  }
}
