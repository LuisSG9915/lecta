// Genera fixtures/plates.epub: dos secciones de texto y tres envoltorios de
// lámina (una imagen con enlace «back», sin texto propio) al final del spine,
// como Alma vasca. Lo usa e2e/reader-plates.spec.ts: «Siguiente» no debe entrar
// en las láminas, el progreso llega a 100 % y en páginas sale «Ver colofón».
//
// Uso: node scripts/make-plates-fixture.mjs

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";

const EPUB_PATH = resolve(process.cwd(), "fixtures/plates.epub");

const WORDS = [
  "la", "casa", "puerta", "sombra", "camino", "silencio", "memoria", "viento",
  "piedra", "agua", "luz", "papel", "ventana", "huerto", "barro", "cuerda",
  "mano", "voz", "tarde", "invierno", "cuaderno", "lámpara", "escalera",
];

// PRNG con semilla: mismo texto en cada ejecución.
let seed = 20261130;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const sentence = (words) => {
  const parts = [];
  for (let i = 0; i < words; i += 1) parts.push(WORDS[Math.floor(rand() * WORDS.length)]);
  const text = parts.join(" ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
};

// Longitudes alternadas: corto, medio y largo (> una pantalla de móvil).
const LENGTHS = [8, 22, 55, 12, 34, 70, 9, 28, 48];

const paragraph = (chapter, index) => {
  const token = `P${String(index).padStart(2, "0")}`;
  const count = LENGTHS[index % LENGTHS.length];
  const sentences = [];
  let budget = count;
  while (budget > 0) {
    const take = Math.min(budget, 10 + Math.floor(rand() * 8));
    sentences.push(sentence(take));
    budget -= take;
  }
  return `<p>${token} · ${sentences.join(" ")}</p>`;
};

const xhtml = (title, body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="es">
<head><title>${title}</title></head>
<body>
${body}
</body>
</html>`;

const paragraphs = (chapterIndex, count) => {
  const out = [];
  for (let i = 1; i <= count; i += 1) out.push(paragraph(chapterIndex, i));
  return out.join("\n");
};

// Cada sección termina con el encabezado del capítulo siguiente, cuyo texto
// está en la sección que sigue (así es en todo Alma vasca): sec1 = texto del
// 1 + «Capítulo 2»; sec2 = texto del 2 + «Capítulo 3»; sec3 = texto del 3.
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const TEXTS = [
  {
    id: "sec1",
    // Un enlace interno a mitad del capítulo 1 (prueba de «Volver a la lectura»).
    body: `<h1>Capítulo 1</h1>\n${paragraphs(1, 14)}\n<p>Antes del salto, <a id="salto" href="sec2.xhtml#fin">ver la nota final</a>, y sigue.</p>\n${paragraphs(1, 30).split("\n").slice(14).join("\n")}`,
  },
  { id: "sec2", body: `<h1>Capítulo 2</h1>\n${paragraphs(2, 20)}\n<p id="fin">Nota final del capítulo 2.</p>` },
];
const PLATES = [1, 2, 3].map((n) => ({
  id: `plate${n}`,
  body: `<div><a href="sec2.xhtml"><img src="img/p${n}.png" alt=""/></a><p><a href="sec2.xhtml">back</a></p></div>`,
}));
const SECTIONS = [...TEXTS, ...PLATES];
const chapterFiles = SECTIONS.map((sec) => ({
  name: `OEBPS/${sec.id}.xhtml`,
  body: xhtml(sec.id, sec.body),
}));

const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body><nav epub:type="toc"><ol>
<li><a href="sec1.xhtml">Capítulo 1</a></li>
<li><a href="sec2.xhtml">Capítulo 2</a></li>
</ol></nav></body></html>`;

const opf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="id" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">lecta-plates-fixture</dc:identifier>
<dc:title>Libro con láminas de prueba</dc:title>
<dc:language>es</dc:language>
<dc:creator>Equipo Lecta</dc:creator>
<dc:date>2026-12-01</dc:date>
</metadata>
<manifest>
${SECTIONS.map((sec) => `<item id="${sec.id}" href="${sec.id}.xhtml" media-type="application/xhtml+xml"/>`).join("\n")}
${[1, 2, 3].map((n) => `<item id="img${n}" href="img/p${n}.png" media-type="image/png"/>`).join("\n")}
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
</manifest>
<spine>
${SECTIONS.map((sec) => `<itemref idref="${sec.id}"/>`).join("\n")}
</spine>
</package>`;

const container = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

const writer = new ZipWriter(new BlobWriter("application/epub+zip"));
// El mimetype va primero y sin comprimir, como exige el formato.
await writer.add("mimetype", new TextReader("application/epub+zip"), { level: 0 });
await writer.add("META-INF/container.xml", new TextReader(container));
for (const file of chapterFiles) {
  await writer.add(file.name, new TextReader(file.body));
}
for (const n of [1, 2, 3]) {
  await writer.add(`OEBPS/img/p${n}.png`, new (await import("@zip.js/zip.js")).Uint8ArrayReader(PNG));
}
await writer.add("OEBPS/nav.xhtml", new TextReader(nav));
await writer.add("OEBPS/package.opf", new TextReader(opf));
const blob = await writer.close();
const bytes = new Uint8Array(await blob.arrayBuffer());
writeFileSync(EPUB_PATH, bytes);
console.log(`fixtures/plates.epub → ${bytes.byteLength} bytes`);
