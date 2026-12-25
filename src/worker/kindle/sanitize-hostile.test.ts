// Cargas hostiles contra toda la cadena del lector Kindle: limpiar, reescribir
// enlaces, paginar, dar formato y marcar palabras. Ninguna deja código activo.
import { describe, expect, it } from "vitest";
import {
  applyHighlights,
  formatChapterHtmlForMode,
  paginateChapter,
  rewriteInternalLinks,
  sanitizeKindleHtml,
  wrapWordsWithLinks,
} from "./epub-reader";

const HASH = "a".repeat(64);
const LONG = "Palabra tras palabra, sin prisa. ".repeat(90);

const PAYLOADS: Array<[string, string]> = [
  ["comentario tras <", "<<!-- -->img src=x onerror=alert(1)>"],
  ["script tras <", "<<!-- -->script>alert(1)</script>"],
  ["srcset dentro de alt", '<img alt=" srcset=a" title=" onerror=alert(1) x">'],
  ["srcset y comilla simple", `<img src=x title="a srcset='">'" onerror="alert(1)">`],
  ["srcset en un párrafo", '<p title=" srcset=a" lang=" onmouseover=alert(1) x">hola</p>'],
  ["$' en class", `<p class="$'" title=" onclick=alert(1) x=">hola</p>`],
  ["class dentro de title", '<p title="x class=" lang=" onclick=alert(1) y">hola</p>'],
  ["id dentro de title, párrafo partido", `<p title=" id=a" lang=" onmouseover=alert(1) y">${LONG}</p>`],
  ["frase partida dentro de un atributo", `<p>${LONG}<a href="onclick=alert(1)//" title="${LONG}">a</a></p><p href="onclick=alert(1)//">b</p>`],
  ["frase partida dentro de un enlace", `<p>${LONG}<a href="onclick=alert(1)//" title="Hola. x">a</a>${LONG}</p>`],
  ["entidad decimal sin ;", '<p><a href="&#106avascript:alert(1)">x</a></p>'],
  ["entidad hexadecimal sin ;", '<p><a href="javascrip&#x74:alert(1)">x</a></p>'],
  ["esquema desconocido", '<p><a href="blob:https://lectal.app/x">x</a></p>'],
  ["etiqueta sin cerrar", "<p>a<img src=x onerror=alert(1)"],
  ["etiqueta desconocida", "<x-foo onclick=alert(1)>hola</x-foo>"],
  ["CDATA", "<p><![CDATA[<img src=x onerror=alert(1)>]]></p>"],
  ["formulario", '<button formaction="javascript:alert(1)">x</button><input autofocus onfocus=alert(1)>'],
];

/** Lee las etiquetas como el navegador: atributos fuera de las comillas. */
function activeCode(html: string): string[] {
  const found: string[] = [];
  const tagRe = /<([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>?/gi;
  for (const [, tag, rawAttrs] of html.matchAll(tagRe)) {
    if (/^(script|iframe|object|embed|form|button|input|svg)$/i.test(tag)) found.push(tag);
    const attrRe = /([^\s=/"'>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
    for (const [, name, value = ""] of rawAttrs.matchAll(attrRe)) {
      if (/^on/i.test(name)) found.push(`${tag}[${name}]`);
      const decoded = value
        .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
        .replace(/&#(\d+);?/g, (_, d: string) => String.fromCharCode(Number(d)));
      if (/^["']?\s*(javascript|blob|vbscript):/i.test(decoded)) found.push(`${tag}[${name}=${decoded}]`);
    }
  }
  return found;
}

function pipeline(raw: string, mode: "clean" | "paragraphs"): string {
  const { contentHtml } = sanitizeKindleHtml(`<body>${raw}</body>`, "OEBPS", HASH);
  const linked = rewriteInternalLinks(contentHtml, "OEBPS", ["OEBPS/a.xhtml"], HASH);
  return paginateChapter(applyHighlights(linked, ["palabra tras"]), { mode })
    .map((page) => wrapWordsWithLinks(formatChapterHtmlForMode(page, mode), new Set()))
    .join("\n");
}

it("el paginado no corta dentro de una etiqueta", () => {
  const { contentHtml } = sanitizeKindleHtml(`<p>${LONG}<b title="${LONG}">a</b> ${LONG}</p>`, "", HASH);
  expect(paginateChapter(contentHtml).join("\n")).toContain(`<b title="${LONG}">`);
});

describe("limpiador del Kindle ante contenido hostil", () => {
  for (const [name, raw] of PAYLOADS) {
    it(name, () => {
      expect(activeCode(pipeline(raw, "clean"))).toEqual([]);
      expect(activeCode(pipeline(raw, "paragraphs"))).toEqual([]);
    });
  }

  it("conserva el contenido legítimo", () => {
    const { contentHtml } = sanitizeKindleHtml(
      '<body><h2 id="c1" class="tit">Uno</h2><p lang="en">1 < 2 y <em>a = b</em> <a href="b.xhtml#n1" title="a = b">nota</a></p>' +
        '<img src="img/f 1.jpg" alt="Foto"/><table><tr><td colspan="2">x</td></tr></table></body>',
      "OEBPS",
      HASH,
    );
    expect(contentHtml).toContain('<h2 id="c1" class="tit">Uno</h2>');
    expect(contentHtml).toContain('<p lang="en">1 &lt; 2 y <em>a = b</em>');
    expect(contentHtml).toContain('href="b.xhtml#n1"');
    expect(contentHtml).toContain("resource?path=OEBPS%2Fimg%2Ff%201.jpg");
    expect(contentHtml).toContain('<td colspan="2">');
  });
});
