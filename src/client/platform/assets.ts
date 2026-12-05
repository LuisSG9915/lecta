// Recursos que el código web pide con rutas relativas al worker pero que no pasan por `fetch`:
// `<img src="/api/…">` (portadas de Explora y de libros propios) y `navigator.sendBeacon`.
// En la app nativa «/api/…» apunta al servidor local de assets, no al worker. Se resuelven
// por el `fetch` envuelto (con el bearer) y se pintan como blob. Sin tocar el código web.

const cache = new Map<string, Promise<string>>();

const isApiPath = (value: string) => value.startsWith("/api/");

/** Ruta relativa a la app (`/api/x` o `https://localhost/api/x`) o null. */
export function apiPathOf(value: string, origin = location.origin): string | null {
  const path = value.startsWith(origin) ? value.slice(origin.length) : value;
  return isApiPath(path) ? path : null;
}

function blobUrlFor(path: string): Promise<string> {
  let hit = cache.get(path);
  if (!hit) {
    hit = fetch(path)
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.blob();
      })
      .then((blob) => URL.createObjectURL(blob));
    hit.catch(() => cache.delete(path));
    cache.set(path, hit);
  }
  return hit;
}

export function installApiImages(): void {
  const proto = HTMLImageElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, "src");
  const setRaw = (img: HTMLImageElement, value: string) => desc?.set?.call(img, value);
  const resolve = (img: HTMLImageElement, value: string): boolean => {
    const path = apiPathOf(String(value));
    if (!path) return false;
    void blobUrlFor(path).then(
      (url) => setRaw(img, url),
      () => img.dispatchEvent(new Event("error")),
    );
    return true;
  };

  if (desc?.set) {
    Object.defineProperty(proto, "src", {
      ...desc,
      set(this: HTMLImageElement, value: string) {
        if (!resolve(this, value)) desc.set!.call(this, value);
      },
    });
  }
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
    if (this instanceof HTMLImageElement && name.toLowerCase() === "src" && resolve(this, value)) {
      return;
    }
    setAttribute.call(this, name, value);
  };

  // Embudo anónimo (plan-events.ts): fetch con keepalive y el mismo wrapper de red.
  navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
    const path = apiPathOf(String(url));
    if (!path) return false;
    void fetch(path, { method: "POST", body: data, keepalive: true }).catch(() => undefined);
    return true;
  };
}
