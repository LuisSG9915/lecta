// Descargas y compartir en el WebView de Android, que no implementa `navigator.share` y cuyo
// `<a download>` sobre un blob no hace nada. Se escribe el archivo en la caché de la app y se
// abre la hoja de compartir del sistema («Guardar en Drive/Archivos», WhatsApp, etc.): sin
// permisos de almacenamiento. Se instala solo en la app nativa, sin tocar el código web.
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

/** Nombre seguro para un archivo de la caché: sin rutas ni caracteres raros. */
export function safeFileName(name: string): string {
  const clean = name
    // eslint-disable-next-line no-control-regex -- los caracteres de control son justo lo que se filtra
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/^\.+/, "")
    .trim();
  return (clean || "archivo").slice(0, 120);
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.readAsDataURL(blob);
  });
}

export interface ShareInput {
  files?: File[];
  title?: string;
  text?: string;
  url?: string;
}

export async function shareNative({ files = [], title, text, url }: ShareInput): Promise<void> {
  const stamp = Date.now();
  const written: string[] = [];
  for (const [i, file] of files.entries()) {
    const { uri } = await Filesystem.writeFile({
      path: `share/${stamp}-${i}/${safeFileName(file.name)}`,
      data: await toBase64(file),
      directory: Directory.Cache,
      recursive: true,
    });
    written.push(uri);
  }
  try {
    await Share.share({ title, text, url, files: written.length ? written : undefined });
  } catch (err) {
    // Misma semántica que navigator.share: cancelar es AbortError.
    if (/cancel/i.test(String((err as Error)?.message))) {
      throw new DOMException("Share canceled", "AbortError");
    }
    throw err;
  } finally {
    for (const path of written) {
      void Filesystem.rmdir({
        path: path.replace(/^.*\/share\//, "share/").replace(/\/[^/]*$/, ""),
        directory: Directory.Cache,
        recursive: true,
      }).catch(() => undefined);
    }
  }
}

/** Guarda un archivo descargado ofreciendo la hoja del sistema. */
async function saveDownload(href: string, filename: string): Promise<void> {
  const blob = await (await fetch(href)).blob();
  const name = filename || "lecta";
  await shareNative({ files: [new File([blob], name, { type: blob.type })], title: name });
}

export function installFiles(): void {
  // Web Share API que la web ya usa (postales, ex libris).
  Object.defineProperty(navigator, "canShare", {
    configurable: true,
    value: (data?: ShareData) => !!data && (!!data.files?.length || !!data.text || !!data.url),
  });
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: (data: ShareData) =>
      shareNative({
        files: data.files ? [...data.files] : [],
        title: data.title,
        text: data.text,
        url: data.url,
      }),
  });

  // <a download>: tanto el clic programático (export.ts, quote-card.ts, companion-portrait.ts)
  // como el del usuario en enlaces de descarga.
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (this.hasAttribute("download") && this.href) {
      void saveDownload(this.href, this.download).catch(() => undefined);
      return;
    }
    origClick.call(this);
  };
  document.addEventListener(
    "click",
    (e) => {
      const a = (e.target as Element | null)?.closest?.("a[download]") as HTMLAnchorElement | null;
      if (!a?.href) return;
      e.preventDefault();
      void saveDownload(a.href, a.download).catch(() => undefined);
    },
    true,
  );
}
