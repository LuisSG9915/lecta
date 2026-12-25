// Parser y extractor de capítulos EPUB en servidor para la vista Kindle / E-ink.
// Sin dependencias pesadas: lee el ZIP con DecompressionStream nativo
// y extrae secciones limpias sin JavaScript para dispositivos de tinta electrónica.

import {
  anchorSplitIndex,
  type KindleFontFamily,
  type KindleLineHeight,
} from "../../shared/kindle-prefs";
import { isStopword } from "../../shared/stopwords";
import { isWordToken, normalizeWordForm } from "../../shared/word-form";

export type EpubSpineItem = {
  id: string;
  href: string;
  fullPath: string;
  mediaType: string;
};

export type EpubParsed = {
  title: string;
  author: string;
  language: string;
  opfPath: string;
  spine: EpubSpineItem[];
  toc: { title: string; href: string }[];
};

export type ChapterResult = {
  bookTitle: string;
  bookAuthor: string;
  chapterTitle: string;
  contentHtml: string;
  sectionIndex: number;
  totalSections: number;
  language?: string;
  /** Índice real del EPUB (nav EPUB3 o NCX) mapeado a secciones del spine. */
  toc?: KindleTocEntry[];
};

export type KindleTocEntry = {
  title: string;
  sectionIndex: number;
};

type ZipEntryInfo = {
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
};

export function resolveZipPath(baseDir: string, relativePath: string): string {
  let decodedRel = relativePath;
  try {
    decodedRel = decodeURIComponent(relativePath);
  } catch {
    /* conservar literal si trae '%' sin codificar */
  }
  const cleanRel = decodedRel.replace(/^\//, "");
  const parts = [
    ...(baseDir ? baseDir.split("/").filter(Boolean) : []),
    ...cleanRel.split("/"),
  ];
  const stack: string[] = [];
  for (const part of parts) {
    if (part === "." || part === "") continue;
    if (part === "..") {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

/** Índice del EPUB3: enlaces del <nav epub:type="toc"> en orden de
 * documento. Las rutas quedan resueltas a fullPath del zip. */
export function parseNavTocLinks(
  navXml: string,
  baseDir: string,
): { title: string; href: string }[] {
  const navMatch = navXml.match(
    /<nav\b[^>]*\bepub:type=["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i,
  );
  const scope = navMatch ? navMatch[1] : navXml;
  const out: { title: string; href: string }[] = [];
  const aRegex =
    /<a\b[^>]*\bhref=["']([^"'#]+?)(?:#[^"']*)?["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = aRegex.exec(scope)) !== null) {
    const title = decodeXmlEntities(m[2].replace(/<[^>]+>/g, "").trim());
    if (!title) continue;
    out.push({
      title,
      href: resolveZipPath(baseDir, decodeXmlEntities(m[1])),
    });
    if (out.length >= 400) break;
  }
  return out;
}

/** Índice del EPUB2: pares navLabel/text + content/src de cada navPoint. */
export function parseNcxTocLinks(
  ncxXml: string,
  baseDir: string,
): { title: string; href: string }[] {
  const out: { title: string; href: string }[] = [];
  const npRegex = /<navPoint\b[\s\S]*?<\/navPoint>/gi;
  let m: RegExpExecArray | null;
  while ((m = npRegex.exec(ncxXml)) !== null) {
    const t = m[0].match(/<text[^>]*>([\s\S]*?)<\/text>/i);
    const s = m[0].match(/<content\b[^>]*\bsrc=["']([^"']+)["']/i);
    if (s) {
      out.push({
        title: decodeXmlEntities(
          (t?.[1] ?? "Sección").replace(/<[^>]+>/g, "").trim() || "Sección",
        ),
        href: resolveZipPath(
          baseDir,
          decodeXmlEntities(s[1]).split("#")[0],
        ),
      });
    }
    if (out.length >= 400) break;
  }
  return out;
}

/** Reescribe enlaces internos del EPUB (notas al pie, referencias entre
 * capítulos) a navegación del lector: href="cap2.xhtml#n3" →
 * /k/read/{hash}?section=4#n3. Los externos y #internos se respetan. */
export function rewriteInternalLinks(
  html: string,
  chapterDir: string,
  spinePaths: readonly string[],
  bookHash: string,
): string {
  const index = new Map<string, number>(spinePaths.map((p, i) => [p, i]));
  return html.replace(
    /<a\b([^>]*?)\bhref\s*=\s*(["'])([^"']*)\2([^>]*)>/gi,
    (full, pre: string, quote: string, rawHref: string, post: string) => {
      const href = decodeXmlEntities(rawHref).trim();
      if (!href || /^(?:#|https?:|mailto:|javascript:|data:|tel:|\/\/)/i.test(href)) {
        return full;
      }
      const [pathPart, frag] = href.split("#", 2);
      const idx = index.get(resolveZipPath(chapterDir, pathPart));
      if (idx == null) return full;
      const url =
        `/k/read/${encodeURIComponent(bookHash)}?section=${idx}` +
        // Con fragmento es una nota o referencia: from=link evita que abrirla pise la
        // posición guardada y que salga la antesala del capítulo.
        (frag ? `&from=link#${encodeURIComponent(frag)}` : "");
      return `<a${pre}href=${quote}${url}${quote}${post}>`;
    },
  );
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n")
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCharCode(parseInt(code, 16)),
    )
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .trim();
}

export function parseZipEntries(bytes: Uint8Array): Map<string, ZipEntryInfo> | null {
  if (bytes.length < 30) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdEntries = view.getUint16(eocdOffset + 10, true);
  if (cdOffset >= bytes.length) return null;

  const entries = new Map<string, ZipEntryInfo>();
  let offset = cdOffset;
  const decoder = new TextDecoder();

  for (let i = 0; i < cdEntries && offset + 46 <= bytes.length; i += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const fileNameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    if (offset + 46 + fileNameLen > bytes.length) break;
    const fileName = decoder.decode(bytes.subarray(offset + 46, offset + 46 + fileNameLen));
    entries.set(fileName, {
      compressionMethod,
      compressedSize,
      localHeaderOffset,
    });

    offset += 46 + fileNameLen + extraLen + commentLen;
  }

  return entries;
}

export async function readZipEntryBytes(
  bytes: Uint8Array,
  view: DataView,
  entry: ZipEntryInfo,
): Promise<Uint8Array | null> {
  const localOffset = entry.localHeaderOffset;
  if (localOffset + 30 > bytes.length) return null;
  if (view.getUint32(localOffset, true) !== 0x04034b50) return null;

  const fileNameLen = view.getUint16(localOffset + 26, true);
  const extraLen = view.getUint16(localOffset + 28, true);
  const dataOffset = localOffset + 30 + fileNameLen + extraLen;
  if (dataOffset + entry.compressedSize > bytes.length) return null;

  const MAX_UNCOMPRESSED_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MB máx
  if (entry.compressedSize > MAX_UNCOMPRESSED_ENTRY_BYTES) {
    return null;
  }

  const raw = bytes.subarray(dataOffset, dataOffset + entry.compressedSize);
  if (entry.compressionMethod === 0) {
    return raw;
  }

  if (entry.compressionMethod === 8) {
    try {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      const writePromise = writer.write(raw as unknown as BufferSource).then(() => writer.close());

      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let totalLength = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalLength += value.byteLength;
          if (totalLength > MAX_UNCOMPRESSED_ENTRY_BYTES) {
            await reader.cancel();
            return null;
          }
          chunks.push(value);
        }
      }
      await writePromise.catch(() => {});

      const result = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return result;
    } catch {
      return null;
    }
  }
  return null;
}

export async function readZipEntryText(
  bytes: Uint8Array,
  view: DataView,
  entry: ZipEntryInfo,
): Promise<string | null> {
  const data = await readZipEntryBytes(bytes, view, entry);
  return data ? new TextDecoder().decode(data) : null;
}

export async function parseEpub(bytes: Uint8Array): Promise<EpubParsed | null> {
  const entries = parseZipEntries(bytes);
  if (!entries) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // 1. container.xml
  let opfPath: string | null = null;
  const containerEntry = entries.get("META-INF/container.xml");
  if (containerEntry) {
    const containerXml = await readZipEntryText(bytes, view, containerEntry);
    if (containerXml) {
      const match = containerXml.match(/full-path=["']([^"']+)["']/i);
      if (match) opfPath = match[1];
    }
  }

  if (!opfPath) {
    for (const name of entries.keys()) {
      if (name.toLowerCase().endsWith(".opf")) {
        opfPath = name;
        break;
      }
    }
  }
  if (!opfPath) return null;

  const opfEntry = entries.get(opfPath);
  if (!opfEntry) return null;

  const opfXml = await readZipEntryText(bytes, view, opfEntry);
  if (!opfXml) return null;

  const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";

  // Metadata
  const titleMatch = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
  const authorMatch = opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
  const langMatch = opfXml.match(/<dc:language[^>]*>([\s\S]*?)<\/dc:language>/i);

  const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : "Sin título";
  const author = authorMatch ? decodeXmlEntities(authorMatch[1]) : "Autor desconocido";
  const language = langMatch ? decodeXmlEntities(langMatch[1]) : "es";

  // Manifest items: id -> { href, mediaType, properties }
  const manifest = new Map<
    string,
    { href: string; mediaType: string; properties?: string }
  >();
  const itemRegex = /<item\b([^>]+)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(opfXml)) !== null) {
    const tag = match[1];
    const idMatch = tag.match(/\bid=["']([^"']+)["']/i);
    const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
    const typeMatch = tag.match(/\bmedia-type=["']([^"']+)["']/i);
    const propMatch = tag.match(/\bproperties=["']([^"']+)["']/i);
    if (idMatch && hrefMatch) {
      manifest.set(idMatch[1], {
        href: hrefMatch[1],
        mediaType: typeMatch ? typeMatch[1] : "",
        properties: propMatch ? propMatch[1] : "",
      });
    }
  }

  // Spine: ordered itemrefs
  const spine: EpubSpineItem[] = [];
  const spineRegex = /<itemref\b([^>]+)\/?>/gi;
  while ((match = spineRegex.exec(opfXml)) !== null) {
    const tag = match[1];
    const idrefMatch = tag.match(/\bidref=["']([^"']+)["']/i);
    if (idrefMatch) {
      const id = idrefMatch[1];
      const item = manifest.get(id);
      if (item) {
        spine.push({
          id,
          href: item.href,
          fullPath: resolveZipPath(opfDir, item.href),
          mediaType: item.mediaType,
        });
      }
    }
  }

  // TOC real del EPUB (K6): nav EPUB3 (manifest properties="nav") o NCX
  // (media-type application/x-dtbncx+xml, referenciado por <spine toc="…">).
  // Las rutas se resuelven contra el directorio del propio nav/ncx.
  const toc: { title: string; href: string }[] = [];
  const navItem = [...manifest.values()].find(
    (it) =>
      it.mediaType === "application/xhtml+xml" &&
      /\bnav\b/.test(it.properties || ""),
  );
  const spineTocRef = opfXml.match(/<spine\b[^>]*\btoc=["']([^"']+)["']/i);
  const ncxItem =
    (spineTocRef ? manifest.get(spineTocRef[1]) : undefined) ??
    [...manifest.values()].find(
      (it) => it.mediaType === "application/x-dtbncx+xml",
    );
  const tocSource = navItem ?? ncxItem;
  if (tocSource) {
    const tocPath = resolveZipPath(opfDir, tocSource.href);
    const tocEntry = entries.get(tocPath);
    const tocXml = tocEntry
      ? await readZipEntryText(bytes, view, tocEntry)
      : null;
    if (tocXml) {
      const tocDir = tocPath.includes("/")
        ? tocPath.slice(0, tocPath.lastIndexOf("/"))
        : "";
      toc.push(
        ...(navItem
          ? parseNavTocLinks(tocXml, tocDir)
          : parseNcxTocLinks(tocXml, tocDir)),
      );
    }
  }

  return {
    title,
    author,
    language,
    opfPath,
    spine,
    toc,
  };
}

// Lista cerrada: lo que no está aquí pierde la etiqueta y conserva el texto.
const ALLOWED_HTML_TAGS = new Set(
  (
    "a abbr acronym address article aside b bdi bdo big blockquote br caption center cite code col " +
    "colgroup dd del dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr " +
    "i img ins kbd li main mark nav ol p pre q rb rp rt ruby s samp section small span strike strong " +
    "sub sup table tbody td tfoot th thead time tr tt u ul var wbr"
  ).split(" "),
);

const ALLOWED_HTML_ATTRS = new Set([
  "href",
  "src",
  "alt",
  "title",
  "id",
  "name",
  "class",
  "lang",
  "xml:lang",
  "dir",
  "role",
  "epub:type",
  "colspan",
  "rowspan",
  "start",
  "value",
  "width",
  "height",
]);

/** URL segura o "#". Decide por lista cerrada de esquemas; decodifica también
 * las entidades numéricas sin punto y coma, que el navegador sí acepta. */
function safeUri(attr: "href" | "src", rawValue: string): string {
  const decoded = decodeXmlEntities(
    rawValue
      .replace(/&#x([0-9a-f]+);?/gi, "&#x$1;")
      .replace(/&#(\d+);?/g, "&#$1;"),
  );
  const normalized = Array.from(decoded)
    .filter((char) => char.charCodeAt(0) > 0x20)
    .join("")
    .toLowerCase();
  const scheme = normalized.match(/^([^/?#:]*):/)?.[1];
  if (scheme === undefined) return rawValue;
  const allowed =
    attr === "href"
      ? /^(?:https?|mailto|tel)$/.test(scheme)
      : /^https?$/.test(scheme) ||
        /^data:image\/(?:jpeg|png|gif|webp|avif)[;,]/.test(normalized);
  return allowed ? rawValue : "#";
}

/** Valor listo para ir entre comillas dobles. Fuera de las URL también se
 * codifican `=`, `'` y `$`: los pasos posteriores (enlaces, paginado, modos)
 * buscan atributos con expresiones regulares y no deben hallarlos aquí dentro. */
function serializeAttrValue(attr: string, value: string): string {
  if (attr === "href" || attr === "src") {
    const uri = escapeAttrValue(safeUri(attr, value));
    return /\s/.test(uri) ? uri.replace(/=/g, "&#61;") : uri;
  }
  if (attr === "id" || attr === "name") return value.replace(/[\s"'<>=$]/g, "");
  if (attr === "class") return value.replace(/["'<>=$]/g, "");
  return escapeAttrValue(value)
    .replace(/=/g, "&#61;")
    .replace(/'/g, "&#39;")
    .replace(/\$/g, "&#36;");
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeHtmlTags(html: string): string {
  let out = "";
  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);

    // Comentarios HTML
    if (html.startsWith("<!--", lt)) {
      const endComment = html.indexOf("-->", lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // <!doctype>, <![CDATA[ y <?xml: el navegador los trata como comentario hasta «>».
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const end = html.indexOf(">", lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Etiqueta de cierre </tag>
    if (html[lt + 1] === "/") {
      const closeEnd = html.indexOf(">", lt + 2);
      if (closeEnd === -1) {
        out += "&lt;";
        i = lt + 1;
        continue;
      }
      const nameMatch = html.slice(lt + 2, closeEnd).match(/^\s*([a-z][a-z0-9:-]*)/i);
      if (nameMatch) {
        const tag = nameMatch[1].toLowerCase();
        if (ALLOWED_HTML_TAGS.has(tag)) {
          out += `</${nameMatch[1]}>`;
        }
      }
      i = closeEnd + 1;
      continue;
    }

    // Etiqueta de apertura <tag ...>
    const tagStartMatch = html.slice(lt + 1).match(/^([a-z][a-z0-9:-]*)/i);
    if (!tagStartMatch) {
      out += "&lt;";
      i = lt + 1;
      continue;
    }

    const rawTagName = tagStartMatch[1];
    const tagName = rawTagName.toLowerCase();
    let cursor = lt + 1 + rawTagName.length;
    let selfClosing = false;
    const cleanedAttrs: string[] = [];

    // Avanzar atributo a atributo respetando comillas
    while (cursor < len) {
      // Saltar espacios y barras separadoras (ej. <a/href=...>)
      while (cursor < len && /[\s/]/.test(html[cursor])) {
        if (html[cursor] === "/" && html[cursor + 1] === ">") {
          selfClosing = true;
          cursor += 1;
          break;
        }
        cursor += 1;
      }
      if (cursor >= len || html[cursor] === ">") break;

      // Leer nombre de atributo
      const attrNameStart = cursor;
      while (cursor < len && !/[\s=/>"']/.test(html[cursor])) {
        cursor += 1;
      }
      const attrName = html.slice(attrNameStart, cursor);
      if (!attrName) {
        cursor += 1;
        continue;
      }

      while (cursor < len && /\s/.test(html[cursor])) cursor += 1;

      let attrValue = "";
      if (html[cursor] === "=") {
        cursor += 1;
        while (cursor < len && /\s/.test(html[cursor])) cursor += 1;
        const quote = html[cursor];
        if (quote === '"' || quote === "'") {
          cursor += 1;
          const valStart = cursor;
          while (cursor < len && html[cursor] !== quote) cursor += 1;
          attrValue = html.slice(valStart, cursor);
          if (cursor < len && html[cursor] === quote) cursor += 1;
        } else {
          const valStart = cursor;
          while (cursor < len && !/[\s>]/.test(html[cursor])) cursor += 1;
          attrValue = html.slice(valStart, cursor);
        }
      }

      const lowerAttr = attrName.toLowerCase();
      if (!ALLOWED_HTML_ATTRS.has(lowerAttr)) continue;
      cleanedAttrs.push(`${lowerAttr}="${serializeAttrValue(lowerAttr, attrValue)}"`);
    }

    if (cursor < len && html[cursor] === ">") {
      cursor += 1;
    }

    if (ALLOWED_HTML_TAGS.has(tagName)) {
      const attrStr = cleanedAttrs.length > 0 ? " " + cleanedAttrs.join(" ") : "";
      out += `<${rawTagName}${attrStr}${selfClosing ? " /" : ""}>`;
    }
    i = cursor;
  }

  return out;
}

export function sanitizeKindleHtml(rawHtml: string): string;
export function sanitizeKindleHtml(
  rawHtml: string,
  chapterDir: string,
  bookHash: string,
): { title: string; contentHtml: string };
export function sanitizeKindleHtml(
  rawHtml: string,
  chapterDir?: string,
  bookHash?: string,
): { title: string; contentHtml: string } | string {
  // Extrae título de <title> o del primer encabezado <h1>/<h2>
  const titleTagMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  let chapterTitle = titleTagMatch ? decodeXmlEntities(titleTagMatch[1]) : "";

  // Extraer el cuerpo
  const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let content = bodyMatch ? bodyMatch[1] : rawHtml;

  // Si no había <title>, buscar el primer encabezado
  if (!chapterTitle) {
    const hMatch = content.match(/<h[1-2][^>]*>([\s\S]*?)<\/h[1-2]>/i);
    if (hMatch) {
      chapterTitle = decodeXmlEntities(hMatch[1].replace(/<[^>]+>/g, ""));
    }
  }

  // 1. Quitar soft hyphens (\u00AD)
  content = content.replace(/\u00AD/g, "");

  // 1b. Preservar portadas EPUB envueltas en <svg><image xlink:href="cover.jpg"/></svg>
  content = content.replace(
    /<svg\b[^>]*>([\s\S]*?)<\/svg\s*>/gi,
    (_full, inner: string) => {
      const imgMatch = inner.match(
        /<image\b[^>]*\b(?:xlink:)?href=["']([^"']+\.(?:jpe?g|png|gif|webp))["'][^>]*\/?>/i,
      );
      return imgMatch ? `<img src="${escapeAttrValue(imgMatch[1])}" alt="" />` : "";
    },
  );

  // 2. Eliminar por completo etiquetas ejecutables o con contenido activo (iterativo contra anidamiento).
  const dangerousTags =
    "script|style|iframe|object|embed|form|svg|math|meta|base|link|noscript|template|audio|video|textarea|xmp|marquee";
  let prevSanitized = "";
  while (content !== prevSanitized) {
    prevSanitized = content;
    content = content.replace(
      new RegExp("<(" + dangerousTags + ")\\b[\\s\\S]*?<\\/\\1\\s*>", "gi"),
      "",
    );
    content = content.replace(
      new RegExp("<\\/?(" + dangerousTags + ")\\b[^>]*>", "gi"),
      "",
    );
  }

  // 3. Sanitizar todas las etiquetas con un escáner que respeta comillas (evita bypass con '>' dentro de atributos).
  content = sanitizeHtmlTags(content);


  // 5. Reescribir rutas de imágenes relativas para servirlas vía el Worker
  content = content.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
    (_full, prefix, quote, srcVal) => {
      const trimmed = srcVal.trim();
      if (/^(https?:|data:|\/\/|#|about:)/i.test(trimmed)) {
        return `${prefix}${quote}${trimmed}${quote}`;
      }
      const resolved = resolveZipPath(chapterDir || "", trimmed);
      const resourceUrl = `/k/read/${encodeURIComponent(bookHash || "")}/resource?path=${encodeURIComponent(resolved)}`;
      return `${prefix}${quote}${resourceUrl}${quote}`;
    },
  );

  if (chapterDir === undefined && bookHash === undefined) {
    return content.trim();
  }

  return {
    title: chapterTitle || "Capítulo",
    contentHtml: content.trim(),
  };
}

export async function getEpubChapter(
  bytes: Uint8Array,
  sectionIndex: number,
  bookHash: string,
): Promise<ChapterResult | null> {
  const epub = await parseEpub(bytes);
  if (!epub || epub.spine.length === 0) return null;

  const validIndex = Math.max(0, Math.min(sectionIndex, epub.spine.length - 1));
  const item = epub.spine[validIndex];
  if (!item) return null;

  const entries = parseZipEntries(bytes);
  if (!entries) return null;

  const entry = entries.get(item.fullPath);
  if (!entry) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawHtml = await readZipEntryText(bytes, view, entry);
  if (!rawHtml) return null;

  const chapterDir = item.fullPath.includes("/")
    ? item.fullPath.slice(0, item.fullPath.lastIndexOf("/"))
    : "";

  const { title: chapterTitle, contentHtml } = sanitizeKindleHtml(
    rawHtml,
    chapterDir,
    bookHash,
  );

  // Enlaces internos (notas al pie, referencias) → ?section=N del lector
  const linkedHtml = rewriteInternalLinks(
    contentHtml,
    chapterDir,
    epub.spine.map((s) => s.fullPath),
    bookHash,
  );

  // TOC real → índices de spine, sin duplicados y en orden de documento
  const spineIndex = new Map<string, number>(
    epub.spine.map((s, i) => [s.fullPath, i]),
  );
  const toc: KindleTocEntry[] = [];
  const seenSection = new Set<number>();
  for (const entry of epub.toc) {
    const idx = spineIndex.get(entry.href);
    if (idx == null || seenSection.has(idx)) continue;
    seenSection.add(idx);
    toc.push({ title: entry.title, sectionIndex: idx });
  }

  return {
    bookTitle: epub.title,
    bookAuthor: epub.author,
    chapterTitle,
    contentHtml: linkedHtml,
    sectionIndex: validIndex,
    totalSections: epub.spine.length,
    language: epub.language || "es",
    toc,
  };
}

export async function getEpubResource(
  bytes: Uint8Array,
  resourcePath: string,
): Promise<{ data: Uint8Array; mimeType: string } | null> {
  const entries = parseZipEntries(bytes);
  if (!entries) return null;

  // Normalizar la ruta eliminando barras iniciales
  const cleanPath = resourcePath.replace(/^\/+/, "");
  const entry = entries.get(cleanPath);
  if (!entry) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const data = await readZipEntryBytes(bytes, view, entry);
  if (!data) return null;

  const ext = cleanPath.split(".").pop()?.toLowerCase() ?? "";
  const mimeTypes: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    css: "text/css",
    xhtml: "application/xhtml+xml",
    html: "text/html",
  };

  const mimeType = mimeTypes[ext] || "application/octet-stream";
  return { data, mimeType };
}

const HTML_NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  uuml: "ü",
  ntilde: "ñ",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Uuml: "Ü",
  Ntilde: "Ñ",
  iexcl: "¡",
  iquest: "¿",
  laquo: "«",
  raquo: "»",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  ccedil: "ç",
  Ccedil: "Ç",
  agrave: "à",
  egrave: "è",
  igrave: "ì",
  ograve: "ò",
  ugrave: "ù",
  acirc: "â",
  ecirc: "ê",
  icirc: "î",
  ocirc: "ô",
  ucirc: "û",
};

function decodeHtmlEntitiesForText(str: string): string {
  return str.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi, (_m, dec, hex, named) => {
    if (dec) {
      const code = parseInt(dec, 10);
      if (code === 160) return " ";
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    }
    if (hex) {
      const code = parseInt(hex, 16);
      if (code === 160) return " ";
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    }
    if (named && Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES, named)) {
      return HTML_NAMED_ENTITIES[named];
    }
    return " ";
  });
}

export function stripHtml(html: string): string {
  return decodeHtmlEntitiesForText(html.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

const BLOCK_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "ul",
  "ol",
  "table",
  "figure",
  "div",
]);

function extractBalancedBlocks(html: string): string[] {
  const blocks: string[] = [];
  const tagRe = /<(\/?)(p|h[1-6]|blockquote|ul|ol|table|figure|div|img|hr)\b[^>]*\/?>/gi;
  let cursor = 0;
  const len = html.length;

  const pushIntervening = (from: number, to: number) => {
    const seg = html.slice(from, to).trim();
    if (seg && stripHtml(seg).length > 0) {
      blocks.push(`<p>${seg}</p>`);
    }
  };

  while (cursor < len) {
    tagRe.lastIndex = cursor;
    const m = tagRe.exec(html);
    if (!m) {
      pushIntervening(cursor, len);
      break;
    }

    const isClose = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (isClose) {
      // Etiqueta de cierre huérfana: avanzar
      cursor = m.index + m[0].length;
      continue;
    }

    pushIntervening(cursor, m.index);

    if (tag === "img" || tag === "hr" || m[0].endsWith("/>")) {
      blocks.push(m[0].trim());
      cursor = m.index + m[0].length;
      continue;
    }

    if (!BLOCK_TAGS.has(tag)) {
      cursor = m.index + m[0].length;
      continue;
    }

    // Buscar el cierre emparejado respetando anidamiento del mismo tag
    const pairRe = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, "gi");
    pairRe.lastIndex = m.index + m[0].length;
    let depth = 1;
    let endPos = -1;
    let pm: RegExpExecArray | null;
    while ((pm = pairRe.exec(html)) !== null) {
      if (pm[1] === "/") {
        depth -= 1;
        if (depth === 0) {
          endPos = pm.index + pm[0].length;
          break;
        }
      } else if (!pm[0].endsWith("/>")) {
        depth += 1;
      }
    }

    if (endPos === -1) {
      // Sin cierre: consumir hasta el final
      const rest = html.slice(m.index).trim();
      if (rest) blocks.push(rest);
      break;
    }

    blocks.push(html.slice(m.index, endPos).trim());
    cursor = endPos;
  }

  return blocks;
}

export function splitHtmlIntoBlocks(html: string): string[] {
  let clean = html.replace(/<!--[\s\S]*?-->/g, "").trim();

  // Desenvolver recursivamente contenedores (div, section, article) que encierran bloques hijos
  let prev = "";
  const containerRegex =
    /<(div|section|article|header|footer|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  const childBlockRegex = /<(?:p|h[1-6]|blockquote|ul|ol|table|figure|div|section)\b/i;

  let iterations = 0;
  while (clean !== prev && iterations < 5) {
    prev = clean;
    clean = clean.replace(containerRegex, (full, _tag, inner: string) => {
      if (childBlockRegex.test(inner)) {
        return inner.trim();
      }
      return full;
    });
    iterations++;
  }

  const blocks = extractBalancedBlocks(clean);

  if (blocks.length === 0 && clean.length > 0) {
    blocks.push(`<p>${clean}</p>`);
  }

  return blocks;
}

export interface OpenInlineTag {
  tag: string;
  openTag: string;
}

const TRACKED_INLINE_TAGS = new Set([
  'em',
  'strong',
  'span',
  'i',
  'b',
  'cite',
  'a',
  'u',
  'small',
  'sub',
  'sup',
  'q',
  'code',
  'mark',
  's',
]);

/**
 * Rastrea la pila de etiquetas HTML inline abiertas que aún no han sido cerradas
 * dentro de un fragmento HTML, preservando la etiqueta de apertura con sus atributos.
 */
export function extractTagStack(htmlFragment: string): OpenInlineTag[] {
  const stack: OpenInlineTag[] = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\/?>/g;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(htmlFragment)) !== null) {
    const fullTag = match[0];
    const tagName = match[1].toLowerCase();

    if (!TRACKED_INLINE_TAGS.has(tagName) || fullTag.endsWith('/>')) {
      continue;
    }

    if (fullTag.startsWith('</')) {
      // Cierre LIFO tolerante a anidamiento imperfecto en EPUBs antiguos
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tagName) {
          stack.splice(i, 1);
          break;
        }
      }
    } else {
      stack.push({ tag: tagName, openTag: fullTag });
    }
  }

  return stack;
}

/**
 * Divide un segmento HTML que excede maxChars buscando comas o espacios
 * únicamente a nivel de texto plano donde no haya etiquetas HTML inline abiertas (depth === 0).
 */
function splitOversizedHtmlSegment(segmentHtml: string, maxChars: number): string[] {
  const plainLength = segmentHtml.replace(/<[^>]*>/g, "").length;
  if (plainLength <= maxChars) return [segmentHtml];

  // Encontrar índices de corte seguros (en espacios después de coma o espacios simples)
  // fuera de etiquetas <...> y con depth === 0 de etiquetas inline.
  const voidTags = new Set(["br", "hr", "img", "input", "meta", "link", "wbr"]);
  const safeCommaBreaks: number[] = [];
  const safeSpaceBreaks: number[] = [];
  const fallbackCommaBreaks: number[] = [];
  const fallbackSpaceBreaks: number[] = [];
  let inTag = false;
  let depth = 0;

  for (let i = 0; i < segmentHtml.length; i++) {
    const ch = segmentHtml[i];
    if (ch === "<") {
      inTag = true;
      const closeMatch = /^<\/([a-zA-Z0-9:-]+)/.exec(segmentHtml.slice(i));
      const openMatch = /^<([a-zA-Z0-9:-]+)([^>]*?)(\/?)>/.exec(segmentHtml.slice(i));
      if (closeMatch) {
        depth = Math.max(0, depth - 1);
      } else if (openMatch) {
        const tagName = openMatch[1].toLowerCase();
        const selfClosing = openMatch[3] === "/" || voidTags.has(tagName);
        if (!selfClosing) depth++;
      }
      continue;
    }
    if (ch === ">") {
      inTag = false;
      continue;
    }
    if (!inTag && /\s/.test(ch)) {
      const prevChar = i > 0 ? segmentHtml[i - 1] : "";
      const isCommaLike = prevChar === "," || prevChar === ";" || prevChar === "—" || prevChar === "-";
      if (depth === 0) {
        if (isCommaLike) safeCommaBreaks.push(i);
        safeSpaceBreaks.push(i);
      } else {
        if (isCommaLike) fallbackCommaBreaks.push(i);
        fallbackSpaceBreaks.push(i);
      }
    }
  }

  const allSpaceBreaks = Array.from(new Set([...safeSpaceBreaks, ...fallbackSpaceBreaks])).sort(
    (a, b) => a - b,
  );
  const allCommaBreaks = Array.from(new Set([...safeCommaBreaks, ...fallbackCommaBreaks])).sort(
    (a, b) => a - b,
  );
  if (allSpaceBreaks.length === 0) return [segmentHtml];

  const pickBreakInWindow = (spaces: number[], commas: number[], fromIdx: number): number => {
    let candidate = -1;
    for (const brk of spaces) {
      if (brk <= fromIdx) continue;
      const sliceVisibleLen = segmentHtml.slice(fromIdx, brk).replace(/<[^>]*>/g, "").length;
      if (sliceVisibleLen <= maxChars) {
        candidate = brk;
      } else {
        break;
      }
    }
    for (const cBrk of commas) {
      if (cBrk <= fromIdx) continue;
      const sliceVisibleLen = segmentHtml.slice(fromIdx, cBrk).replace(/<[^>]*>/g, "").length;
      if (sliceVisibleLen >= maxChars * 0.4 && sliceVisibleLen <= maxChars) {
        candidate = cBrk;
      } else if (sliceVisibleLen > maxChars) {
        break;
      }
    }
    return candidate;
  };

  const chunks: string[] = [];
  let startIdx = 0;

  while (startIdx < segmentHtml.length) {
    const remainingHtml = segmentHtml.slice(startIdx).trim();
    if (remainingHtml.replace(/<[^>]*>/g, "").length <= maxChars) {
      if (remainingHtml) chunks.push(remainingHtml);
      break;
    }

    // 1. Intentar corte ideal con depth === 0 dentro de la ventana actual
    let bestBreak = pickBreakInWindow(safeSpaceBreaks, safeCommaBreaks, startIdx);

    // 2. Si una etiqueta inline abarca toda la ventana, permitir corte fuera de <...>
    // (splitLongParagraph balancea la pila de etiquetas inline con extractTagStack)
    if (bestBreak === -1) {
      bestBreak = pickBreakInWindow(allSpaceBreaks, allCommaBreaks, startIdx);
    }

    if (bestBreak === -1) {
      // Si un token continuo supera maxChars, cortar en el primer espacio disponible tras startIdx
      const nextBreak = allSpaceBreaks.find((b) => b > startIdx);
      if (nextBreak === undefined) {
        chunks.push(remainingHtml);
        break;
      }
      bestBreak = nextBreak;
    }

    const piece = segmentHtml.slice(startIdx, bestBreak).trim();
    if (piece) chunks.push(piece);
    startIdx = bestBreak + 1;
  }

  return chunks.length > 0 ? chunks : [segmentHtml];
}

/**
 * Normaliza códigos de idioma a formato estándar BCP-47 de 2 letras en minúsculas.
 */
export function normalizeKindleLanguage(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "es";
  const cleaned = raw.trim().toLowerCase().split(/[-_]/)[0];
  return cleaned && cleaned.length >= 2 ? cleaned : "es";
}

/**
 * Divide bloques semánticos largos (p, blockquote, div, li) en fragmentos que
 * respetan el presupuesto vertical de Kindle (Zero-Scroll), balanceando las
 * etiquetas inline abiertas entre fragmentos consecutivos.
 */
export function splitLongParagraph(blockHtml: string, maxChars = 650): string[] {
  // Hueco 1.2: Generalizar selector a p, blockquote, div, li
  const match = blockHtml.match(/^<(p|blockquote|div|li)\b([^>]*)>([\s\S]*)<\/\1>$/i);
  if (!match) {
    return [blockHtml];
  }

  const tagName = match[1].toLowerCase();
  const attrs = match[2];
  const inner = match[3].trim();

  // Si contiene etiquetas de bloque hijas (ej. <blockquote><p>...</p></blockquote>), no romper la jerarquía aquí
  if (/<(?:p|blockquote|div|li|h[1-6]|ul|ol)\b/i.test(inner)) {
    return [blockHtml];
  }

  const textLength = inner.replace(/<[^>]+>/g, '').length;
  if (textLength <= maxChars) {
    return [blockHtml];
  }

  // Nunca dentro de una etiqueta: partiría sus atributos.
  const rawSentences = inner.split(/(?<=[.!?;:])\s+(?![^<>]*>)/);
  const sentences = rawSentences.flatMap((s) => splitOversizedHtmlSegment(s, maxChars));
  if (sentences.length <= 1) {
    return [blockHtml];
  }

  const rawChunks: string[] = [];
  let currentChunk = '';
  let currentTextLen = 0;

  for (const sentence of sentences) {
    const sentenceTextLen = sentence.replace(/<[^>]+>/g, '').length;

    if (currentChunk && currentTextLen + 1 + sentenceTextLen > maxChars) {
      rawChunks.push(currentChunk);
      currentChunk = sentence;
      currentTextLen = sentenceTextLen;
    } else {
      currentChunk = currentChunk ? `${currentChunk} ${sentence}` : sentence;
      currentTextLen += (currentChunk === sentence ? 0 : 1) + sentenceTextLen;
    }
  }

  if (currentChunk) {
    rawChunks.push(currentChunk);
  }

  // Evitar duplicar el atributo id="..." en los fragmentos subsecuentes
  const subsequentAttrs = attrs.replace(/\s+\bid\s*=\s*(?:["'][^"']*["']|[^\s>]+)/gi, '');

  // Hueco 1.1: Balancear etiquetas inline entre fragmentos
  const balancedBlocks: string[] = [];
  let activeStack: OpenInlineTag[] = [];

  for (let i = 0; i < rawChunks.length; i++) {
    const reopenPrefix = activeStack.map((t) => t.openTag).join('');
    const combinedFragment = reopenPrefix + rawChunks[i];

    activeStack = extractTagStack(combinedFragment);

    const closeSuffix = activeStack
      .slice()
      .reverse()
      .map((t) => `</${t.tag}>`)
      .join('');

    const blockAttrs = i === 0 ? attrs : subsequentAttrs;
    balancedBlocks.push(`<${tagName}${blockAttrs}>${combinedFragment}${closeSuffix}</${tagName}>`);
  }

  return balancedBlocks;
}

export type KindleFontSize = "sm" | "md" | "lg" | "xl" | "xxl";
export type KindleMargin = "sm" | "md" | "lg";
export type { KindleLineHeight, KindleFontFamily };

export interface PaginateOptions {
  size?: KindleFontSize;
  margin?: KindleMargin;
  lineHeight?: KindleLineHeight;
  fontFamily?: KindleFontFamily;
  maxCharsPerPage?: number;
  layout?: "paged" | "scroll";
  mode?: "clean" | "paragraphs" | "lexicon" | "anchors";
  viewport?: { w: number; h: number };
}

/** Viewport contra el que se afinaron KINDLE_PAGE_BUDGETS (Paperwhite ~600×800).
 * El dispositivo reporta el suyo vía cookie lecta_k_vp y el servidor escala
 * los presupuestos con la razón lineal de áreas efectivas, acotada. */
export const KINDLE_REFERENCE_VIEWPORT = { w: 600, h: 800 } as const;

export function kindleViewportScale(w: number, h: number): number {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 1;
  const effectiveW = Math.min(w, 720);
  const area =
    (effectiveW / KINDLE_REFERENCE_VIEWPORT.w) * (h / KINDLE_REFERENCE_VIEWPORT.h);
  return Math.min(1.6, Math.max(0.7, area));
}

/** Escala solo por el ancho (caracteres por línea). */
export function kindleWidthScale(w: number): number {
  if (!Number.isFinite(w) || w <= 0) return 1;
  return Math.min(1.35, Math.max(0.8, w / KINDLE_REFERENCE_VIEWPORT.w));
}

// Presupuestos calibrados con el arnés Playwright (scripts/calibrate-kindle.ts,
// K5): a 600×800 el ~9-10% de las páginas desbordaba y disparaba la reducción
// de letra de emergencia. Se aplicó un factor conservador 0.92 (la mediana
// medida en poesía sugería ~0.73; en prosa real el desborde es menor) — queda
// pendiente afinar con la cookie lecta_k_vp de dispositivos reales.
export const KINDLE_PAGE_BUDGETS: Record<KindleFontSize, { standard: number; pageZero: number }> = {
  sm: { standard: 1180, pageZero: 970 },
  md: { standard: 920, pageZero: 760 },
  lg: { standard: 690, pageZero: 560 },
  xl: { standard: 510, pageZero: 400 },
  xxl: { standard: 435, pageZero: 340 },
};

export const BLOCK_BREAK_PENALTY = 22;
export const PARAGRAPH_MODE_BREAK_PENALTY = 32;

export const KINDLE_MARGIN_MULTIPLIERS: Record<KindleMargin, number> = {
  sm: 1.05,
  md: 1.0,
  lg: 0.90,
};

export const KINDLE_LINE_HEIGHT_MULTIPLIERS: Record<KindleLineHeight, number> = {
  compact: 1.08,
  normal: 1.0,
  loose: 0.88,
};

export const KINDLE_FONT_MULTIPLIERS: Record<KindleFontFamily, number> = {
  literata: 1.0,
  "source-serif": 1.0,
  atkinson: 0.94,
  opendyslexic: 0.82,
};

export const KINDLE_SCROLL_BUDGET = 1200;

const KINDLE_CHARS_PER_LINE: Record<KindleFontSize, number> = {
  sm: 62,
  md: 52,
  lg: 44,
  xl: 37,
  xxl: 32,
};

function countBlockClosures(html: string): number {
  const matches = html.match(/<\/(?:p|blockquote|li)>/gi);
  return matches ? matches.length : 0;
}

/** Descompone bloques compuestos grandes (blockquote con varios <p>, ul/ol con varios <li>)
 * para evitar que overflow:hidden recorte texto irrecuperable en modo paged. */
function splitOversizedCompositeBlock(blockHtml: string, limit: number): string[] {
  if (stripHtml(blockHtml).length <= limit) return [blockHtml];

  const bqMatch = blockHtml.match(/^<blockquote\b([^>]*)>([\s\S]*)<\/blockquote\s*>$/i);
  if (bqMatch && /<p\b/i.test(bqMatch[2])) {
    const innerBlocks = splitHtmlIntoBlocks(bqMatch[2]);
    if (innerBlocks.length > 1) {
      return innerBlocks.map((b) => `<blockquote${bqMatch[1]}>${b}</blockquote>`);
    }
  }

  const listMatch = blockHtml.match(/^<(ul|ol)\b([^>]*)>([\s\S]*)<\/\1\s*>$/i);
  if (listMatch) {
    const items = listMatch[3].match(/<li\b[\s\S]*?<\/li\s*>/gi);
    if (items && items.length > 1) {
      return items.map((li) => `<${listMatch[1]}${listMatch[2]}>${li}</${listMatch[1]}>`);
    }
  }

  return [blockHtml];
}

export function paginateChapter(
  contentHtml: string,
  options?: number | PaginateOptions,
): string[] {
  let size: KindleFontSize = "md";
  let margin: KindleMargin = "md";
  let lineHeight: KindleLineHeight = "normal";
  let fontFamily: KindleFontFamily = "literata";
  let maxCharsPerPage: number | undefined;
  let isScroll = false;
  let mode: "clean" | "paragraphs" | "lexicon" | "anchors" = "clean";
  let viewport: { w: number; h: number } | undefined;

  if (typeof options === "number") {
    maxCharsPerPage = options;
  } else if (options && typeof options === "object") {
    size = options.size || "md";
    margin = options.margin || "md";
    if (options.lineHeight) lineHeight = options.lineHeight;
    if (options.fontFamily) fontFamily = options.fontFamily;
    maxCharsPerPage = options.maxCharsPerPage;
    isScroll = options.layout === "scroll";
    if (options.mode) {
      mode = options.mode;
    }
    if (options.viewport) viewport = options.viewport;
  }

  const marginMult = KINDLE_MARGIN_MULTIPLIERS[margin] ?? 1.0;
  const lhMult = KINDLE_LINE_HEIGHT_MULTIPLIERS[lineHeight] ?? 1.0;
  const fontMult = KINDLE_FONT_MULTIPLIERS[fontFamily] ?? 1.0;
  const multiplier =
    marginMult *
    lhMult *
    fontMult *
    (viewport ? kindleViewportScale(viewport.w, viewport.h) : 1);
  const baseBudgets = KINDLE_PAGE_BUDGETS[size] ?? KINDLE_PAGE_BUDGETS.md;

  const effectiveStandardBudget = Math.round(baseBudgets.standard * multiplier);
  const effectivePageZeroBudget = Math.round(baseBudgets.pageZero * multiplier);
  const breakPenalty =
    mode === "paragraphs"
      ? PARAGRAPH_MODE_BREAK_PENALTY
      : mode === "lexicon"
        ? 28
        : BLOCK_BREAK_PENALTY;

  const standardBudget = isScroll
    ? (maxCharsPerPage ?? KINDLE_SCROLL_BUDGET)
    : (maxCharsPerPage ?? effectiveStandardBudget);

  const pageZeroBudget = isScroll
    ? standardBudget
    : (maxCharsPerPage ?? effectivePageZeroBudget);

  // Ancho físico de 1 línea para impedir que >17 diálogos cortos desborden la pantalla
  const charsPerLine = Math.round(
    (KINDLE_CHARS_PER_LINE[size] ?? 52) *
      marginMult *
      fontMult *
      (viewport ? kindleWidthScale(Math.min(viewport.w, 720)) : 1),
  );
  const minLineFloorPerBlock =
    mode === "paragraphs"
      ? Math.round(charsPerLine * 1.65)
      : mode === "lexicon"
        ? Math.round(charsPerLine * 1.35)
        : charsPerLine;

  const rawBlocks = splitHtmlIntoBlocks(contentHtml);
  if (rawBlocks.length === 0) return [contentHtml || "<p>Sin contenido.</p>"];

  const expandedBlocks: string[] = [];
  for (let i = 0; i < rawBlocks.length; i++) {
    const splitLimit = i === 0 ? pageZeroBudget : standardBudget;
    const pieces = splitOversizedCompositeBlock(rawBlocks[i], splitLimit);
    for (const piece of pieces) {
      expandedBlocks.push(...splitLongParagraph(piece, splitLimit));
    }
  }

  const pages: string[] = [];
  let currentPageBlocks: string[] = [];
  let currentWeight = 0;

  for (const block of expandedBlocks) {
    const isImageBlock = /<img\b/i.test(block);
    const strippedLen = stripHtml(block).length;
    const rawLen = strippedLen || (isImageBlock ? Math.round(standardBudget * 0.45) : 50);
    const closures = countBlockClosures(block);

    const additiveWeight = rawLen + closures * breakPenalty;
    const physicalFloorWeight =
      maxCharsPerPage !== undefined ? additiveWeight : closures * minLineFloorPerBlock;
    const blockWeight = Math.max(additiveWeight, physicalFloorWeight);

    const currentLimit = pages.length === 0 ? pageZeroBudget : standardBudget;

    if (currentPageBlocks.length > 0 && currentWeight + blockWeight > currentLimit) {
      pages.push(currentPageBlocks.join("\n"));
      currentPageBlocks = [block];
      currentWeight = blockWeight;
    } else {
      currentPageBlocks.push(block);
      currentWeight += blockWeight;
    }
  }

  if (currentPageBlocks.length > 0) {
    pages.push(currentPageBlocks.join("\n"));
  }

  return pages.length > 0 ? pages : [contentHtml];
}

export function extractPageWords(pageHtml: string, language = "es"): string[] {
  const text = stripHtml(pageHtml);
  const wordRegex = /[\p{L}\p{M}]{3,}/gu;
  const matches = text.match(wordRegex) || [];

  const seen = new Set<string>();
  const candidates: string[] = [];

  for (const match of matches) {
    const lower = match.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    if (!isWordToken(match)) continue;
    if (isStopword(lower, language)) continue;

    candidates.push(match);
  }

  return candidates;
}

export function formatChapterHtmlForMode(
  html: string,
  mode: "clean" | "paragraphs" | "lexicon",
): string {
  if (mode !== "paragraphs") return html;

  let pIndex = 1;
  return html.replace(/<p(\b[^>]*)>([\s\S]*?)<\/p>/gi, (_match, attrs, content) => {
    const textLen = stripHtml(content).length;
    const isLong = textLen > 250;
    const classAttrMatch = attrs.match(/\bclass="([^"]*)"/i);
    let newAttrs: string;
    const addedClass = isLong ? "p-guided" : "";
    if (classAttrMatch) {
      const existing = classAttrMatch[1];
      const combined = `${existing} ${addedClass}`.trim();
      newAttrs = attrs.replace(/\bclass="[^"]*"/i, () => `class="${combined}"`);
    } else if (addedClass) {
      newAttrs = `${attrs} class="${addedClass}"`;
    } else {
      newAttrs = attrs;
    }
    const numSpan = `<span class="p-num">§${pIndex}</span>`;
    pIndex++;
    return `<p${newAttrs}>${numSpan}${content}</p>`;
  });
}

// Prefijo en negrita para «Anclas de lectura»: ~40 % de las letras de
// la palabra (4→2, 6→3, 10→4). La apóstrofe queda dentro del prefijo
// si cae antes del límite. El corte lo calcula anchorSplitIndex
// (shared/kindle-prefs) — misma fuente que la vista previa local.
export function anchorifyWord(word: string): string {
  const i = anchorSplitIndex(word);
  if (i === 0) return word;
  return `<b class="anc">${word.slice(0, i)}</b>${word.slice(i)}`;
}

export function wrapWordsWithLinks(
  html: string,
  savedWords: Set<string>,
  opts: { anchors?: boolean } = {},
): string {
  const tokens = html.split(/(<[^>]+>)/g);
  let inAnchor = false;
  let inScriptOrStyle = false;
  let inHeading = false;
  const anchors = opts.anchors === true;

  const wordRegex = /([\p{L}\p{M}]{2,}(?:['’][\p{L}\p{M}]+)?)/gu;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (i % 2 === 1) {
      if (/^<a\b/i.test(token)) {
        inAnchor = true;
      } else if (/^<\/a>/i.test(token)) {
        inAnchor = false;
      } else if (/^<(script|style)\b/i.test(token)) {
        inScriptOrStyle = true;
      } else if (/^<\/(script|style)>/i.test(token)) {
        inScriptOrStyle = false;
      } else if (/^<h[1-6]\b/i.test(token)) {
        inHeading = true;
      } else if (/^<\/h[1-6]>/i.test(token)) {
        inHeading = false;
      }
    } else {
      if (!inAnchor && !inScriptOrStyle && token.length > 0) {
        tokens[i] = token.replace(wordRegex, (word) => {
          const lower = word.toLowerCase();
          const cls = savedWords.has(lower) ? "w saved" : "w";
          const inner = anchors && !inHeading ? anchorifyWord(word) : word;
          return `<span class="${cls}" data-w="${lower}">${inner}</span>`;
        });
      }
    }
  }

  return tokens.join("");
}

export function extractChapterPrepCandidates(
  chapterHtml: string,
  language = "es",
): string[] {
  const text = stripHtml(chapterHtml);
  const wordRegex = /[\p{L}\p{M}]{3,}/gu;
  const matches = text.match(wordRegex) || [];

  const capitalized = new Set<string>();
  const lowercased = new Set<string>();

  for (const word of matches) {
    const first = word.charAt(0);
    const lower = word.toLowerCase();
    if (first.toLowerCase() === first) {
      lowercased.add(lower);
    } else {
      capitalized.add(lower);
    }
  }

  const capitalOnly = new Set<string>();
  for (const form of capitalized) {
    if (!lowercased.has(form)) capitalOnly.add(form);
  }

  const seen = new Set<string>();
  const candidates: string[] = [];

  for (const match of matches) {
    const lower = match.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    if (!isWordToken(match)) continue;
    if (isStopword(lower, language)) continue;
    if (capitalOnly.has(lower)) continue;

    candidates.push(lower);
  }

  return candidates;
}

export function findSentenceWithWord(text: string, word: string): string | null {
  const lowerWord = word.toLowerCase();
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const s of sentences) {
    const clean = s.trim().replace(/\s+/g, " ");
    if (clean.length < 10 || clean.length > 280) continue;
    const words: string[] = clean.toLowerCase().match(/[\p{L}\p{M}]{2,}/gu) || [];
    if (words.includes(lowerWord)) {
      return clean;
    }
  }
  return null;
}

export interface KindlePrimingWord {
  lemma: string;
  surfaceForm: string;
  lang: string;
  beta: number;
  chapterFrequency: number;
  shortGloss: string;
  contextSentence: string;
  partOfSpeech?: string;
  utilityScore: number;
}

export interface KindleUserLexicalState {
  theta: number;
  knownLemmas: Set<string>;
  learningRetrievability: Map<string, number>; // lemma -> R (0..1)
}

/**
 * Calcula la probabilidad de dominio según el modelo logístico de Rasch (1PL)
 */
export function computeRaschMastery(theta: number, beta: number): number {
  const z = Math.max(-10, Math.min(10, theta - beta));
  return 1 / (1 + Math.exp(-z));
}

/**
 * Estima el parámetro theta del lector para el idioma dado a partir de sus registros en D1 (user_knowledge)
 */
// Registros para estimar θ en el Kindle: cada lema lleva β = 4 − zipf del
// catálogo (la escala de betaFromZipf del cliente, acotada a [-2, 3.5]).
// Si alguno trae zipf, θ se estima solo con los medidos: mezclar β reales
// con β = 0 inventados lo sesgaba. Sin ninguno, todos con β = 0 (antes).
export function kindleThetaRecords(
  rows: Array<{ lemma: string; known: boolean }>,
  zipfByLemma: ReadonlyMap<string, number>,
): Array<{ word: string; status: string; difficultyBeta?: number }> {
  const measured = rows.filter((row) => zipfByLemma.has(row.lemma));
  const source = measured.length > 0 ? measured : rows;
  return source.map((row) => {
    const zipf = zipfByLemma.get(row.lemma);
    return {
      word: row.lemma,
      status: row.known ? "known" : "learning",
      difficultyBeta: zipf == null ? undefined : Math.max(-2.0, Math.min(3.5, 4.0 - zipf)),
    };
  });
}

export function estimateThetaFromD1Knowledge(
  records: Array<{ word: string; status: string; difficultyBeta?: number }>,
  _language: string = "es",
): number {
  if (!records || records.length === 0) return 0.0;

  // Deduplicar por palabra conservando el último registro
  const uniqueMap = new Map<string, { status: string; difficultyBeta?: number }>();
  for (const row of records) {
    const key = (row.word || "").trim().toLowerCase();
    if (key) uniqueMap.set(key, row);
  }
  if (uniqueMap.size === 0) return 0.0;

  const items: Array<{ outcome: number; beta: number }> = [];
  for (const [, row] of uniqueMap.entries()) {
    items.push({
      outcome: row.status === "known" ? 1 : 0,
      beta: row.difficultyBeta ?? 0.0,
    });
  }

  // Estimación MAP con prior Gaussiano N(0, 1.25^2) vía Newton-Raphson amortiguado
  let theta = 0.0;
  const priorPrecision = 0.64; // 1 / 1.25^2

  for (let iter = 0; iter < 5; iter++) {
    let gradient = -theta * priorPrecision;
    let fisherInfo = priorPrecision;

    for (const item of items) {
      const p = computeRaschMastery(theta, item.beta);
      gradient += item.outcome - p;
      fisherInfo += p * (1 - p);
    }

    const step = gradient / Math.max(0.35, fisherInfo);
    theta = Math.max(-3.5, Math.min(4.0, theta + step));
    if (Math.abs(step) < 1e-4) break;
  }

  return Number(theta.toFixed(4));
}

/**
 * Extrae la oración exacta del capítulo (máx. 140 caracteres) donde aparece la palabra
 */
export function extractCompactContextSentence(chapterPlainText: string, surfaceForm: string): string {
  const escaped = surfaceForm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const unicodeRegex = new RegExp(`([^.!?\\n]*(?<=^|[^\\p{L}\\p{M}\\d_])${escaped}(?=$|[^\\p{L}\\p{M}\\d_])[^.!?\\n]*[.!?]?)`, 'iu');
  let match = chapterPlainText.match(unicodeRegex);
  if (!match || !match[1]) {
    const fallbackRegex = new RegExp(`([^.!?\\n]*\\b${escaped}\\b[^.!?\\n]*[.!?]?)`, 'i');
    match = chapterPlainText.match(fallbackRegex);
  }
  if (!match || !match[1]) return '';

  const sentence = match[1].trim().replace(/\s+/g, ' ');
  if (sentence.length <= 140) return sentence;

  const idx = sentence.toLowerCase().indexOf(surfaceForm.toLowerCase());
  const start = Math.max(0, idx - 55);
  const end = Math.min(sentence.length, idx + surfaceForm.length + 55);
  return `${start > 0 ? '…' : ''}${sentence.slice(start, end).trim()}${end < sentence.length ? '…' : ''}`;
}

/**
 * Selecciona entre 3 y 5 palabras de verdadero valor pedagógico para la antesala E-Ink.
 * Aplica una compuerta estricta de frecuencia léxica descartando cualquier lema o forma con Zipf >= 4.0.
 */
export function selectKindleChapterPrimingWords(
  chapterPlainText: string,
  lang: string,
  userState: KindleUserLexicalState,
  lexiconCatalog: Map<string, { beta: number; gloss: string; pos?: string; zipf?: number | null }>,
  options: { maxWords?: number; isForeignLang?: boolean } = {}
): KindlePrimingWord[] {
  const maxWords = options.maxWords ?? 5;
  const isForeign = options.isForeignLang ?? false;
  const normalizedLang = lang.slice(0, 2).toLowerCase() || 'es';

  // 1. Contabilizar frecuencias y primera forma superficial en el capítulo
  const freqMap = new Map<string, { count: number; surface: string }>();
  const rawTokens = chapterPlainText.split(/[^\p{L}\p{M}'-]+/u).filter(Boolean);

  for (const token of rawTokens) {
    if (token.length < 4) continue;
    const lemma = normalizeWordForm(token.toLowerCase(), normalizedLang);
    if (!lemma || isStopword(lemma, normalizedLang)) continue;
    if (userState.knownLemmas.has(lemma)) continue;

    const prev = freqMap.get(lemma);
    if (prev) {
      prev.count += 1;
    } else {
      freqMap.set(lemma, { count: 1, surface: token });
    }
  }

  // 2. Puntuar cada candidato con Rasch + Zona de Desarrollo Próximo (ZPD) y compuerta Zipf < 4.0
  const scored: KindlePrimingWord[] = [];
  const targetOffset = isForeign ? 0.35 : 0.65;
  const sigma = isForeign ? 1.15 : 1.0;

  for (const [lemma, info] of freqMap.entries()) {
    const lexEntry = lexiconCatalog.get(lemma);
    if (!lexEntry || !lexEntry.gloss) continue;

    // Compuerta de frecuencia léxica estricta: descartar palabras cotidianas con Zipf >= 4.0
    // (casa, hombre, puerta, dijo/decir, noche, etc.). Única fuente: el
    // zipf del catálogo léxico (Postgres).
    const candidateZipf = lexEntry.zipf;
    if (candidateZipf != null && candidateZipf >= 4.0) {
      continue;
    }

    const pKnown = userState.learningRetrievability.has(lemma)
      ? userState.learningRetrievability.get(lemma)!
      : computeRaschMastery(userState.theta, lexEntry.beta);

    const unknownProb = 1 - pKnown;
    if (unknownProb < 0.25) continue;

    const freqWeight = Math.max(Math.log(1 + info.count), 0.82 + 0.28 * Math.log(info.count));
    const diff = lexEntry.beta - (userState.theta + targetOffset);
    const zpdWeight = Math.exp(-(diff * diff) / (2 * sigma * sigma));

    const utilityScore = unknownProb * freqWeight * zpdWeight;
    if (utilityScore < 0.20) continue;

    scored.push({
      lemma,
      surfaceForm: info.surface,
      lang: normalizedLang,
      beta: lexEntry.beta,
      chapterFrequency: info.count,
      shortGloss: lexEntry.gloss,
      partOfSpeech: lexEntry.pos,
      contextSentence: extractCompactContextSentence(chapterPlainText, info.surface),
      utilityScore: Number(utilityScore.toFixed(4)),
    });
  }

  return scored
    .sort((a, b) => b.utilityScore - a.utilityScore)
    .slice(0, maxWords);
}


const HIGHLIGHT_ENTITY_ALT: Record<string, string> = {
  "&": "&(?:amp;)?",
  '"': '(?:"|&quot;|&#34;|&#x22;)',
  "'": "(?:'|&apos;|&#39;|&#x27;)",
};

function highlightPatternFor(passage: string): RegExp | null {
  const trimmed = (passage || "").trim();
  if (trimmed.length < 4) return null;
  const words = trimmed.split(/\s+/).filter(Boolean).map((w) => {
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // La selección guarda el carácter literal; el HTML puede traer la entidad.
    return escaped.replace(/[&"']/g, (ch) => HIGHLIGHT_ENTITY_ALT[ch] ?? ch);
  });
  if (words.length === 0) return null;
  try {
    return new RegExp(words.join("(?:\\s+|&nbsp;|&#160;|&#xA0;)"), "g");
  } catch {
    return null;
  }
}

/**
 * Envuelve en <mark class="hl"> las ocurrencias de los pasajes resaltados
 * por el usuario dentro del HTML del capítulo (solo nodos de texto).
 * Los rangos se calculan sobre el texto original y se fusionan antes de
 * envolver, así pasajes duplicados o solapados no anidan <mark>.
 */
export function applyHighlights(html: string, passages: string[]): string {
  if (!passages || passages.length === 0) return html;
  const patterns: RegExp[] = [];
  const seen = new Set<string>();
  for (const passage of passages) {
    const key = (passage || "").trim();
    if (key.length < 4 || seen.has(key)) continue;
    seen.add(key);
    const pattern = highlightPatternFor(passage);
    if (pattern) patterns.push(pattern);
  }
  if (patterns.length === 0) return html;
  const tokens = html.split(/(<[^>]+>)/g);
  for (let i = 0; i < tokens.length; i += 2) {
    const text = tokens[i];
    if (!text) continue;
    const ranges: Array<[number, number]> = [];
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text)) !== null) {
        ranges.push([match.index, match.index + match[0].length]);
        if (match[0].length === 0) pattern.lastIndex += 1;
      }
    }
    if (ranges.length === 0) continue;
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: Array<[number, number]> = [];
    for (const [start, end] of ranges) {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) {
        last[1] = Math.max(last[1], end);
      } else {
        merged.push([start, end]);
      }
    }
    let out = "";
    let pos = 0;
    for (const [start, end] of merged) {
      out += text.slice(pos, start) + `<mark class="hl">${text.slice(start, end)}</mark>`;
      pos = end;
    }
    tokens[i] = out + text.slice(pos);
  }
  return tokens.join("");
}
