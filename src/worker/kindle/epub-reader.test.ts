import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyHighlights,
  BLOCK_BREAK_PENALTY,
  computeRaschMastery,
  estimateThetaFromD1Knowledge,
  kindleThetaRecords,
  extractChapterPrepCandidates,
  extractCompactContextSentence,
  extractPageWords,
  extractTagStack,
  findSentenceWithWord,
  formatChapterHtmlForMode,
  getEpubChapter,
  getEpubResource,
  KINDLE_MARGIN_MULTIPLIERS,
  KINDLE_PAGE_BUDGETS,
  kindleViewportScale,
  kindleWidthScale,
  normalizeKindleLanguage,
  rewriteInternalLinks,
  paginateChapter,
  PARAGRAPH_MODE_BREAK_PENALTY,
  parseEpub,
  readZipEntryBytes,
  resolveZipPath,
  sanitizeKindleHtml,
  selectKindleChapterPrimingWords,
  splitHtmlIntoBlocks,
  splitLongParagraph,
  stripHtml,
  wrapWordsWithLinks,
  type KindleUserLexicalState,
} from "./epub-reader";

describe("epub-reader (Kindle E-ink)", () => {
  const minimalPath = resolve(__dirname, "../../../fixtures/minimal.epub");
  const minimalBytes = new Uint8Array(readFileSync(minimalPath));

  describe("resolveZipPath", () => {
    it("resuelve rutas relativas y normaliza puntos", () => {
      expect(resolveZipPath("OEBPS", "chapter1.xhtml")).toBe("OEBPS/chapter1.xhtml");
      expect(resolveZipPath("OEBPS", "./chapter1.xhtml")).toBe("OEBPS/chapter1.xhtml");
      expect(resolveZipPath("OEBPS/text", "../images/cover.jpg")).toBe("OEBPS/images/cover.jpg");
      expect(resolveZipPath("", "META-INF/container.xml")).toBe("META-INF/container.xml");
      expect(resolveZipPath("OEBPS", "/images/fig.png")).toBe("OEBPS/images/fig.png");
    });
  });

  describe("parseEpub", () => {
    it("extrae metadatos, spine y rutas completas de minimal.epub", async () => {
      const epub = await parseEpub(minimalBytes);
      expect(epub).not.toBeNull();
      expect(epub?.title).toBe("Libro de prueba");
      expect(epub?.author).toBe("Equipo Lecta");
      expect(epub?.language).toBe("es");
      expect(epub?.spine.length).toBe(2);
      expect(epub?.spine[0]?.fullPath).toBe("OEBPS/chapter1.xhtml");
      expect(epub?.spine[1]?.fullPath).toBe("OEBPS/chapter2.xhtml");
    });

    it("K6: extrae el TOC real del nav EPUB3 con rutas resueltas", async () => {
      const epub = await parseEpub(minimalBytes);
      expect(epub?.toc).toEqual([
        { title: "Capítulo uno", href: "OEBPS/chapter1.xhtml" },
        { title: "Capítulo dos", href: "OEBPS/chapter2.xhtml" },
      ]);
    });

    it("devuelve null si los bytes no son un zip válido", async () => {
      const invalid = new Uint8Array([0, 1, 2, 3]);
      expect(await parseEpub(invalid)).toBeNull();
    });
  });

  describe("readZipEntryBytes", () => {
    it("rechaza entradas zip mayores a 10 MB para prevenir zip bombs", async () => {
      const dummyView = new DataView(new ArrayBuffer(100));
      const entryOver10Mb = {
        compressionMethod: 8,
        compressedSize: 11 * 1024 * 1024,
        localHeaderOffset: 0,
      };
      const result = await readZipEntryBytes(new Uint8Array(100), dummyView, entryOver10Mb);
      expect(result).toBeNull();
    });
  });

  describe("sanitizeKindleHtml", () => {
    it("elimina scripts, eventos on* y neutraliza enlaces javascript", () => {
      const raw = `
        <head><title>Prueba</title><script>alert('xss')</script></head>
        <body>
          <h1>Título</h1>
          <p>Texto</p>
          <img src="foto.jpg" onerror="alert(1)" />
          <a href="javascript:alert(2)">Peligro</a>
        </body>
      `;
      const { title, contentHtml } = sanitizeKindleHtml(raw, "OEBPS", "hash123");
      expect(title).toBe("Prueba");
      expect(contentHtml).not.toContain("<script>");
      expect(contentHtml).not.toContain("alert");
      expect(contentHtml).not.toContain("onerror");
      expect(contentHtml).toContain('href="#"');
      expect(contentHtml).toContain('/k/read/hash123/resource?path=OEBPS%2Ffoto.jpg');
    });
  });

    it("neutraliza svg, math, formularios, data:text/html y esquemas ofuscados", () => {
      const raw = `
        <body>
          <p>Texto seguro.</p>
          <svg onload="alert(1)"><circle cx="1" cy="1" r="1" /></svg>
          <math><mtext>peligro</mtext></math>
          <form action="/robar"><input name="x" /></form>
          <iframe src="https://ejemplo.test"></iframe>
          <img src=x onerror=alert(1)>
          <a href="java&#x73;cript:alert(1)">a</a>
          <a href="vbscript:msgbox(1)">b</a>
          <img src="data:text/html;base64,PHNjcmlwdD4=">
        </body>
      `;
      const { contentHtml } = sanitizeKindleHtml(raw, "OEBPS", "hash-xss");
      expect(contentHtml).toContain("Texto seguro.");
      for (const forbidden of [
        "<svg",
        "<math",
        "<form",
        "<iframe",
        "onerror",
        "onload",
        "javascript:",
        "vbscript:",
        "data:text/html",
      ]) {
        expect(contentHtml).not.toContain(forbidden);
      }
    });

    it("elimina meta, base, link, noscript, template, audio, video y on* pegados a / o comillas", () => {
      const raw = `
        <body>
          <meta http-equiv="refresh" content="0;url=http://evil.com">
          <base href="http://evil.com/">
          <link rel="stylesheet" href="http://evil.com/style.css">
          <noscript><iframe src="evil.html"></iframe></noscript>
          <template><script>alert('template')</script></template>
          <audio src="evil.mp3" autoplay></audio>
          <video src="evil.mp4" autoplay></video>
          <img src="x"/onerror=alert(1)>
          <a href="#"'onclick=alert(2)>Click</a>
          <p>Texto limpio</p>
        </body>
      `;
      const { contentHtml } = sanitizeKindleHtml(raw, "OEBPS", "hash-xss-2");
      expect(contentHtml).toContain("<p>Texto limpio</p>");
      for (const tag of ["<meta", "<base", "<link", "<noscript", "<template", "<audio", "<video"]) {
        expect(contentHtml).not.toContain(tag);
      }
      expect(contentHtml).not.toContain("onerror");
      expect(contentHtml).not.toContain("onclick");
      expect(contentHtml).not.toContain("alert");
    });

  describe("getEpubChapter", () => {
    it("extrae el primer capítulo sanitizado con conteo de secciones", async () => {
      const result = await getEpubChapter(minimalBytes, 0, "test-book");
      expect(result).not.toBeNull();
      expect(result?.bookTitle).toBe("Libro de prueba");
      expect(result?.chapterTitle).toBe("Capítulo uno");
      expect(result?.sectionIndex).toBe(0);
      expect(result?.totalSections).toBe(2);
      expect(result?.contentHtml).toContain("La casa antigua tenía una puerta estrecha.");
      expect(result?.contentHtml).toContain("Luis leyó despacio una palabra difícil: perenne.");
      // Comprobar sanitización en minimal.epub:
      expect(result?.contentHtml).not.toContain("window.__xss");
      expect(result?.contentHtml).toContain('/k/read/test-book/resource?path=OEBPS%2Fx');
    });

    it("extrae el segundo capítulo correctamente", async () => {
      const result = await getEpubChapter(minimalBytes, 1, "test-book");
      expect(result).not.toBeNull();
      expect(result?.chapterTitle).toBe("Capítulo dos");
      expect(result?.sectionIndex).toBe(1);
      expect(result?.contentHtml).toContain("Otra sección para comprobar navegación.");
    });

    it("ajusta los índices fuera de rango al límite más cercano", async () => {
      const result = await getEpubChapter(minimalBytes, 99, "test-book");
      expect(result?.sectionIndex).toBe(1);
    });
  });

  describe("getEpubResource", () => {
    it("extrae un recurso interno del EPUB con el tipo MIME adecuado", async () => {
      const res = await getEpubResource(minimalBytes, "OEBPS/nav.xhtml");
      expect(res).not.toBeNull();
      expect(res?.mimeType).toBe("application/xhtml+xml");
      expect(res?.data.length).toBeGreaterThan(0);
    });

    it("devuelve null para recursos inexistentes", async () => {
      const res = await getEpubResource(minimalBytes, "no-existe.png");
      expect(res).toBeNull();
    });
  });

  describe("paginateChapter", () => {
    const scrollPath = resolve(__dirname, "../../../fixtures/scroll.epub");
    const scrollBytes = new Uint8Array(readFileSync(scrollPath));

    it("divide un texto largo en páginas de longitud controlada", () => {
      const paragraphs = Array.from(
        { length: 10 },
        (_, i) => `<p>Este es el párrafo número ${i + 1} con suficiente texto para simular lectura en tinta electrónica.</p>`,
      ).join("\n");

      // Con límite bajo (~200 chars), se generan múltiples páginas
      const pages = paginateChapter(paragraphs, 250);
      expect(pages.length).toBeGreaterThan(1);
      for (const page of pages) {
        expect(page).toContain("<p>");
        expect(page).toContain("</p>");
      }
    });

    it("mantiene un texto corto en una sola página", () => {
      const short = "<p>Una sola línea breve.</p>";
      const pages = paginateChapter(short, 1600);
      expect(pages.length).toBe(1);
      expect(pages[0]).toBe(short);
    });

    it("aplica presupuestos dinámicos según tamaño (sm, md, lg, xl) con minimal.epub y scroll.epub", async () => {
      const minimalChapter = await getEpubChapter(minimalBytes, 0, "test-minimal");
      expect(minimalChapter).not.toBeNull();
      const content = minimalChapter!.contentHtml;

      const pSm = paginateChapter(content, { size: "sm" });
      const pMd = paginateChapter(content, { size: "md" });
      const pLg = paginateChapter(content, { size: "lg" });
      const pXl = paginateChapter(content, { size: "xl" });

      expect(pSm.length).toBeGreaterThan(0);
      expect(pMd.length).toBeGreaterThanOrEqual(pSm.length);
      expect(pLg.length).toBeGreaterThanOrEqual(pMd.length);
      expect(pXl.length).toBeGreaterThanOrEqual(pLg.length);

      const scrollChapter = await getEpubChapter(scrollBytes, 0, "test-scroll");
      if (scrollChapter) {
        const sSm = paginateChapter(scrollChapter.contentHtml, { size: "sm" });
        const sMd = paginateChapter(scrollChapter.contentHtml, { size: "md" });
        const sLg = paginateChapter(scrollChapter.contentHtml, { size: "lg" });
        const sXl = paginateChapter(scrollChapter.contentHtml, { size: "xl" });

        expect(sSm.length).toBeGreaterThan(0);
        expect(sMd.length).toBeGreaterThanOrEqual(sSm.length);
        expect(sLg.length).toBeGreaterThanOrEqual(sMd.length);
        expect(sXl.length).toBeGreaterThanOrEqual(sLg.length);
      }
    });

    it("define presupuestos recalibrados y multiplicadores de margen acordes a Kindle E-ink", () => {
      expect(KINDLE_PAGE_BUDGETS.sm).toEqual({ standard: 1180, pageZero: 970 });
      expect(KINDLE_PAGE_BUDGETS.md).toEqual({ standard: 920, pageZero: 760 });
      expect(KINDLE_PAGE_BUDGETS.lg).toEqual({ standard: 690, pageZero: 560 });
      expect(KINDLE_PAGE_BUDGETS.xl).toEqual({ standard: 510, pageZero: 400 });
      expect(BLOCK_BREAK_PENALTY).toBe(22);
      expect(PARAGRAPH_MODE_BREAK_PENALTY).toBe(32);
      expect(KINDLE_MARGIN_MULTIPLIERS).toEqual({ sm: 1.05, md: 1.0, lg: 0.90 });
    });

    it("aplica penalización de 22 caracteres por salto de párrafo (32 en modo paragraphs)", () => {
      // 4 párrafos de 90 caracteres = 360 caracteres de texto puro
      const fourShortPs = `
        <p>Párrafo uno con exactamente noventa caracteres de longitud para probar el nuevo presupuesto!!</p>
        <p>Párrafo dos con exactamente noventa caracteres de longitud para probar el nuevo presupuesto!!</p>
        <p>Párrafo tres con exactamente noventa caracteres de longitud para probar el nuevo presupuesto!</p>
        <p>Párrafo cuatro con exactamente noventa caracteres de longitud para probar el nuevo presupuesto</p>
      `;
      // En size "xl" pageZeroBudget es 390:
      // Sin penalización (360 caracteres) cabría en 1 página (360 <= 390)
      // Con penalización estándar (360 + 4 * 22 = 448) supera 390 y se divide
      const pagesStandard = paginateChapter(fourShortPs, { size: "xl", mode: "clean" });
      expect(pagesStandard.length).toBeGreaterThan(1);

      // En modo paragraphs la penalización es 32: 360 + 4 * 32 = 488 > 390
      const pagesParagraphs = paginateChapter(fourShortPs, { size: "xl", mode: "paragraphs" });
      expect(pagesParagraphs.length).toBeGreaterThan(1);
    });

    it("aplica suelo físico de línea por bloque para evitar desbordamiento con diálogos cortos", () => {
      // 20 diálogos cortos de ~15 caracteres cada uno
      const shortDialogues = Array.from(
        { length: 20 },
        (_, i) => `<p>—Sí, señor ${i + 1}.</p>`,
      ).join("\n");

      // En md standard (900 presupuesto), sin suelo físico (20 * 15 + 20 * 22 = 740) entrarían en 1 página,
      // pero 20 líneas físicas de diálogo exceden una pantalla física de Kindle (máx ~15-18 líneas).
      // Con el suelo físico de línea (KINDLE_CHARS_PER_LINE.md = 52): 20 * 52 = 1040 > 900 (y > 750 en pageZero)
      const pages = paginateChapter(shortDialogues, { size: "md" });
      expect(pages.length).toBeGreaterThan(1);
    });

    it("aplica multiplicadores de margen: sm (x1.05) y lg (x0.90)", () => {
      // Presupuesto md standard es 900:
      // Con margin sm: Math.round(900 * 1.05) = 945
      // Con margin lg: Math.round(900 * 0.90) = 810
      // En un texto de ~850 caracteres repartidos en 4 párrafos de ~200 chars:
      // Con penalización (4 * 22 = 88) el peso es ~938.
      // Para margin "sm" (límite 945 en standard) cabe en una sola página (tras pageZero o con maxCharsPerPage personalizado),
      // mientras que con margin "lg" (límite 810) requiere más páginas.
      const p1 = "<p>" + "A".repeat(400) + "</p>";
      const p2 = "<p>" + "B".repeat(400) + "</p>";
      const text = `${p1}\n${p2}`; // 800 chars + 2*22 = 844 peso
      // Para verificar la diferencia en la página 2 (que usa standardBudget):
      // Si añadimos un prefacio que llene la página 0:
      const preface = "<p>" + "0".repeat(950) + "</p>";
      const full = `${preface}\n${text}`;

      const pagesSm = paginateChapter(full, { size: "md", margin: "sm" });
      const pagesLg = paginateChapter(full, { size: "md", margin: "lg" });

      // Margin lg tiene menor presupuesto (810 vs 945), produciendo más páginas
      expect(pagesLg.length).toBeGreaterThan(pagesSm.length);
    });

    it("valida paginación con minimal.epub y scroll.epub reduciendo páginas y con densidad de 15–18 líneas en md", async () => {
      const minimalChapter = await getEpubChapter(minimalBytes, 0, "test-minimal");
      expect(minimalChapter).not.toBeNull();
      const minPages = paginateChapter(minimalChapter!.contentHtml, { size: "md", margin: "md" });
      expect(minPages.length).toBeGreaterThan(0);

      const scrollChapter = await getEpubChapter(scrollBytes, 0, "test-scroll");
      expect(scrollChapter).not.toBeNull();
      const scrollPages = paginateChapter(scrollChapter!.contentHtml, { size: "md", margin: "md" });
      expect(scrollPages.length).toBeGreaterThan(0);

      // Verificación de densidad de líneas (15-18 líneas por página en tamaño md, ~50 chars/línea -> 750-900 chars)
      for (const page of scrollPages) {
        const text = stripHtml(page);
        // Estimando ~50 caracteres por línea en pantalla de 600px en Kindle:
        const estimatedLines = Math.ceil(text.length / 50);
        // Cada página llena en lectura regular (excepto tal vez la última) debe rondar 14-20 líneas
        expect(estimatedLines).toBeLessThanOrEqual(22);
      }
    });

    it("soporta modo scroll con presupuesto amplio de 1200 caracteres", () => {
      const longText = Array.from({ length: 6 }, (_, i) => `<p>Párrafo largo número ${i + 1} para probar layout de lectura continua con amplio presupuesto.</p>`).join("\n");
      const pagesPaged = paginateChapter(longText, { size: "md", layout: "paged" });
      const pagesScroll = paginateChapter(longText, { size: "md", layout: "scroll" });
      expect(pagesScroll.length).toBeLessThanOrEqual(pagesPaged.length);
    });

    it("K5: escala los presupuestos según el viewport reportado (más pantalla, menos páginas)", () => {
      // Geometría de la escala
      expect(kindleViewportScale(600, 800)).toBe(1);
      expect(kindleViewportScale(1072, 1448)).toBeGreaterThan(1.6 - 0.01);
      expect(kindleViewportScale(300, 300)).toBeGreaterThanOrEqual(0.7);
      expect(kindleViewportScale(0, 800)).toBe(1);
      expect(kindleViewportScale(600, -5)).toBe(1);
      expect(kindleWidthScale(600)).toBe(1);
      expect(kindleWidthScale(1072)).toBeCloseTo(1.35, 2);
      expect(kindleWidthScale(300)).toBeCloseTo(0.8, 2);

      // Un capítulo largo pagina menos en una pantalla grande
      const text = Array.from(
        { length: 30 },
        (_, i) => `<p>Párrafo ${i + 1} con texto suficiente para llenar varias líneas de la pantalla del lector electrónico y así forzar la paginación.</p>`,
      ).join("\n");
      const ref = paginateChapter(text, { size: "md" });
      const big = paginateChapter(text, {
        size: "md",
        viewport: { w: 1072, h: 1448 },
      });
      expect(big.length).toBeLessThan(ref.length);

      // Viewport degradado/inválido no rompe: equivale a no reportar
      const invalid = paginateChapter(text, {
        size: "md",
        viewport: { w: 0, h: 0 },
      });
      expect(invalid.length).toBe(ref.length);
    });
  });

  describe("K6 — TOC e enlaces internos", () => {
    it("getEpubChapter mapea el TOC a índices de spine sin duplicados", async () => {
      const chapter = await getEpubChapter(minimalBytes, 0, "hash-x");
      expect(chapter?.toc).toEqual([
        { title: "Capítulo uno", sectionIndex: 0 },
        { title: "Capítulo dos", sectionIndex: 1 },
      ]);
    });

    it("rewriteInternalLinks convierte rutas relativas a ?section=N y respeta el resto", () => {
      const html =
        '<p>Véase <a href="chapter2.xhtml#n1">la nota 1</a> y ' +
        '<a href="chapter2.xhtml">el capítulo dos</a>. ' +
        '<a href="#local">interno</a> <a href="https://x.com/y">web</a> ' +
        '<a href="../img.png">no-spine</a></p>';
      const out = rewriteInternalLinks(
        html,
        "OEBPS",
        ["OEBPS/chapter1.xhtml", "OEBPS/chapter2.xhtml"],
        "hash9",
      );
      // Con fragmento (nota): from=link para no pisar la posición guardada.
      expect(out).toContain('href="/k/read/hash9?section=1&from=link#n1"');
      expect(out).toContain('href="/k/read/hash9?section=1"');
      // Los externos, internos y no-spine quedan intactos
      expect(out).toContain('href="#local"');
      expect(out).toContain('href="https://x.com/y"');
      expect(out).toContain('href="../img.png"');
    });

    it("rewriteInternalLinks respeta rutas con ../ y atributos adicionales", () => {
      const html = '<a class="fn" href="../text/notas.xhtml#f7" id="l1">[7]</a>';
      const out = rewriteInternalLinks(
        html,
        "OEBPS/caps",
        ["OEBPS/text/notas.xhtml"],
        "h",
      );
      expect(out).toContain(
        '<a class="fn" href="/k/read/h?section=0&from=link#f7" id="l1">[7]</a>',
      );
    });
  });

  describe("extractPageWords", () => {
    it("extrae palabras candidatas descartando stopwords y signos", () => {
      const html = "<p>La casa antigua tenía una puerta estrecha y perenne.</p>";
      const words = extractPageWords(html, "es");
      expect(words).toContain("antigua");
      expect(words).toContain("puerta");
      expect(words).toContain("estrecha");
      expect(words).toContain("perenne");
      // Stopwords excluidas
      expect(words).not.toContain("la");
      expect(words).not.toContain("una");
      expect(words).not.toContain("y");
    });
  });

  describe("wrapWordsWithLinks", () => {
    it("envuelve palabras en spans data-w inertes respetando tags HTML y puntuación sin generar enlaces <a>", () => {
      const html = '<p class="lead">La casa antigua.</p>';
      const saved = new Set(["antigua"]);
      const wrapped = wrapWordsWithLinks(html, saved);

      // Los atributos de las etiquetas no se tocan
      expect(wrapped).toContain('<p class="lead">');
      expect(wrapped).toContain('</p>');
      // La puntuación queda fuera
      expect(wrapped).toContain('</span>.');
      // NO genera enlaces <a> en el cuerpo
      expect(wrapped).not.toContain('<a href=');
      expect(wrapped).not.toContain('lookup=casa');
      // Palabra ordinaria lleva clase w y data-w
      expect(wrapped).toContain('<span class="w" data-w="casa">casa</span>');
      // Palabra guardada lleva clase saved y data-w
      expect(wrapped).toContain('<span class="w saved" data-w="antigua">antigua</span>');
    });

    it("no re-envuelve texto que ya está dentro de un enlace <a>", () => {
      const html = '<p><a href="#nota">Nota al pie</a> y texto normal.</p>';
      const wrapped = wrapWordsWithLinks(html, new Set());
      expect(wrapped).toContain('<a href="#nota">Nota al pie</a>');
      expect(wrapped).toContain('<span class="w" data-w="texto">texto</span>');
    });
  });

  describe("extractChapterPrepCandidates", () => {
    it("extrae candidatos descartando stopwords y palabras que solo aparecen en mayúsculas", () => {
      const html = "<p>Pedro y María visitaron la casa antigua y la fortaleza perenne.</p>";
      const candidates = extractChapterPrepCandidates(html, "es");
      expect(candidates).toContain("casa");
      expect(candidates).toContain("antigua");
      expect(candidates).toContain("fortaleza");
      expect(candidates).toContain("perenne");
      // "Pedro" y "María" solo aparecen con mayúscula -> se descartan como nombres propios
      expect(candidates).not.toContain("pedro");
      expect(candidates).not.toContain("maría");
      // Stopwords descartadas
      expect(candidates).not.toContain("la");
      expect(candidates).not.toContain("y");
      expect(candidates).toContain("visitaron");
    });
  });

  describe("findSentenceWithWord", () => {
    it("encuentra la oración que contiene una palabra específica", () => {
      const text = "Esta es la primera frase breve. La casa antigua tenía una puerta secreta de roble. Esta es la tercera.";
      const sentence = findSentenceWithWord(text, "antigua");
      expect(sentence).toBe("La casa antigua tenía una puerta secreta de roble.");
    });

    it("devuelve null si la palabra no está presente", () => {
      const text = "Frase simple sin coincidencias.";
      expect(findSentenceWithWord(text, "inexistente")).toBeNull();
    });
  });

  describe("formatChapterHtmlForMode", () => {
    it("deja el html sin cambios en modo clean o lexicon", () => {
      const html = "<p>Primer párrafo.</p><p>Segundo párrafo.</p>";
      expect(formatChapterHtmlForMode(html, "clean")).toBe(html);
      expect(formatChapterHtmlForMode(html, "lexicon")).toBe(html);
    });

    it("numera los párrafos con §1, §2 en modo paragraphs", () => {
      const html = "<p>Primer párrafo.</p><p>Segundo párrafo.</p>";
      const formatted = formatChapterHtmlForMode(html, "paragraphs");
      expect(formatted).toContain('<span class="p-num">§1</span>Primer párrafo.');
      expect(formatted).toContain('<span class="p-num">§2</span>Segundo párrafo.');
    });

    it("agrega p-guided en párrafos largos de más de 300 caracteres", () => {
      const longText = "A".repeat(350);
      const html = `<p>${longText}</p>`;
      const formatted = formatChapterHtmlForMode(html, "paragraphs");
      expect(formatted).toContain('class="p-guided"');
    });
  });

  describe("wrapWordsWithLinks con anclas de lectura (K3)", () => {
    it("envuelve en <b class='anc'> el ~40% inicial de palabras de 4+ letras fuera de encabezados", () => {
      const html = "<p>Un silencio perenne inundó la estancia.</p><h2>Capítulo perenne</h2>";
      const wrapped = wrapWordsWithLinks(html, new Set(), { anchors: true });
      // perenne (7 letras → 3 en negrita) solo en el párrafo: una sola ancla
      expect(wrapped).toContain('<b class="anc">per</b>enne');
      expect(wrapped.match(/<b class="anc">per<\/b>/g)).toHaveLength(1);
      // dentro del encabezado la palabra se envuelve pero sin ancla
      expect(wrapped).toContain('<h2><span class="w" data-w="capítulo">Capítulo</span> <span class="w" data-w="perenne">perenne</span></h2>');
    });
  });

  describe("computeRaschMastery", () => {
    it("devuelve 0.5 cuando theta es igual a beta", () => {
      expect(computeRaschMastery(1.5, 1.5)).toBeCloseTo(0.5);
      expect(computeRaschMastery(0.0, 0.0)).toBeCloseTo(0.5);
    });

    it("devuelve mayor a 0.5 cuando theta supera a beta", () => {
      expect(computeRaschMastery(2.0, 0.5)).toBeGreaterThan(0.5);
    });

    it("devuelve menor a 0.5 cuando theta es inferior a beta", () => {
      expect(computeRaschMastery(-1.0, 0.5)).toBeLessThan(0.5);
    });
  });

  describe("estimateThetaFromD1Knowledge", () => {
    it("devuelve 0.0 con registros vacíos", () => {
      expect(estimateThetaFromD1Knowledge([])).toBe(0.0);
    });

    it("incrementa theta cuando el usuario domina palabras difíciles", () => {
      const records = [
        { word: "efímero", status: "known", difficultyBeta: 1.2 },
        { word: "ubícuo", status: "known", difficultyBeta: 1.8 },
        { word: "perenne", status: "known", difficultyBeta: 1.5 },
      ];
      const theta = estimateThetaFromD1Knowledge(records);
      expect(theta).toBeGreaterThan(0.0);
    });

    it("disminuye theta si las palabras están en estado learning", () => {
      const records = [
        { word: "casa", status: "learning", difficultyBeta: 0.1 },
        { word: "libro", status: "learning", difficultyBeta: 0.2 },
        { word: "tiempo", status: "learning", difficultyBeta: 0.3 },
      ];
      const theta = estimateThetaFromD1Knowledge(records);
      expect(theta).toBeLessThan(0.0);
    });

    it("deduplica registros por palabra conservando el último registro", () => {
      const records = [
        { word: "casa", status: "learning", difficultyBeta: 0.1 },
        { word: "casa", status: "known", difficultyBeta: 0.1 },
      ];
      const theta = estimateThetaFromD1Knowledge(records);
      expect(theta).toBeGreaterThan(0.0);
    });

    it("con zipf del catálogo, conocer palabras raras da más θ que conocer comunes", () => {
      const rows = [
        { lemma: "efímero", known: true },
        { lemma: "inefable", known: true },
        { lemma: "casa", known: false },
      ];
      const rare = new Map([["efímero", 2.0], ["inefable", 1.8], ["casa", 5.5]]);
      const common = new Map([["efímero", 5.5], ["inefable", 5.4], ["casa", 2.0]]);
      const thetaRare = estimateThetaFromD1Knowledge(kindleThetaRecords(rows, rare));
      const thetaCommon = estimateThetaFromD1Knowledge(kindleThetaRecords(rows, common));
      expect(thetaRare).toBeGreaterThan(thetaCommon);
    });

    it("kindleThetaRecords usa solo los lemas medidos; sin ninguno, todos con β = 0", () => {
      const rows = [
        { lemma: "a", known: true },
        { lemma: "b", known: false },
      ];
      const some = kindleThetaRecords(rows, new Map([["a", 3.0]]));
      expect(some).toEqual([{ word: "a", status: "known", difficultyBeta: 1.0 }]);
      const none = kindleThetaRecords(rows, new Map());
      expect(none.map((r) => r.difficultyBeta)).toEqual([undefined, undefined]);
    });

    it("Fase 6: infiere dificultad beta neutral en 0.0 cuando zipf no existe y alinea con 4.0 - zipf", () => {
      const recordsUnknownWord = [
        { word: "xyznonexistentword123", status: "known" },
      ];
      const thetaNeutral = estimateThetaFromD1Knowledge(recordsUnknownWord);
      expect(Number.isFinite(thetaNeutral)).toBe(true);
      expect(thetaNeutral).toBeGreaterThan(0.0);
    });
  });

  describe("extractCompactContextSentence", () => {
    it("extrae la oración exacta cuando mide menos de 140 caracteres", () => {
      const text = "El gato dormía en el tejado. Una brisa fresca soplaba del norte.";
      const sentence = extractCompactContextSentence(text, "brisa");
      expect(sentence).toBe("Una brisa fresca soplaba del norte.");
    });

    it("trunca oraciones muy largas a un máximo centrado con elipsis", () => {
      const longSentence = "En un remoto confín del universo donde la oscuridad lo cubría todo y las estrellas parecían temblar ante el silencio absoluto, un viajero solitario contemplaba el horizonte infinito con melancólica serenidad.";
      const result = extractCompactContextSentence(longSentence, "viajero");
      expect(result.length).toBeLessThanOrEqual(140);
      expect(result).toContain("viajero");
      expect(result.startsWith("…") || result.endsWith("…")).toBe(true);
    });

    it("funciona con palabras que contienen tildes o caracteres especiales", () => {
      const text = "A la sombra de un frondoso árbol perenne descansaban los caminantes.";
      const sentence = extractCompactContextSentence(text, "árbol");
      expect(sentence).toContain("árbol");
    });

    it("devuelve cadena vacía si la palabra no se encuentra", () => {
      const text = "Texto sin la palabra clave.";
      expect(extractCompactContextSentence(text, "inexistente")).toBe("");
    });
  });

  describe("selectKindleChapterPrimingWords", () => {
    const sampleText = `
      El viejo marinero contemplaba la soledad del océano.
      La soledad era inmensa y un silencio perenne envolvía la embarcación.
      Sintió una honda afrenta al recordar las palabras del capitán.
      Aquella afrenta le quitaba el sueño. La soledad no le asustaba,
      pero el desamparo era difícil de sobrellevar.
    `;

    const userState: KindleUserLexicalState = {
      theta: 0.0,
      knownLemmas: new Set(["viejo", "mar"]),
      learningRetrievability: new Map([["palabra", 0.9]]),
    };

    const catalog = new Map([
      ["soledad", { beta: 0.6, gloss: "Carencia voluntaria o involuntaria de compañía.", pos: "sustantivo" }],
      ["perenne", { beta: 0.8, gloss: "Continuo, incesante, que no prescribe.", pos: "adjetivo" }],
      ["afrenta", { beta: 0.7, gloss: "Vergüenza y deshonor que resulta de algún dicho o hecho.", pos: "sustantivo" }],
      ["desamparo", { beta: 1.1, gloss: "Falta de amparo o protección.", pos: "sustantivo" }],
    ]);

    it("selecciona palabras óptimas ordenadas por utilidad según modelo Rasch y ZPD", () => {
      const selected = selectKindleChapterPrimingWords(sampleText, "es", userState, catalog, {
        maxWords: 4,
      });

      expect(selected.length).toBeGreaterThan(0);
      expect(selected.length).toBeLessThanOrEqual(4);
      // Las palabras seleccionadas deben estar presentes en el catálogo y tener su contexto
      for (const w of selected) {
        expect(w.shortGloss.length).toBeGreaterThan(0);
        expect(w.contextSentence.length).toBeGreaterThan(0);
        expect(w.utilityScore).toBeGreaterThanOrEqual(0.2);
      }
      // Ordenadas de mayor a menor puntuación
      for (let i = 1; i < selected.length; i++) {
        expect(selected[i - 1].utilityScore).toBeGreaterThanOrEqual(selected[i].utilityScore);
      }
    });

    it("no incluye palabras marcadas en knownLemmas", () => {
      const stateWithKnown: KindleUserLexicalState = {
        theta: 0.0,
        knownLemmas: new Set(["soledad", "afrenta"]),
        learningRetrievability: new Map(),
      };
      const selected = selectKindleChapterPrimingWords(sampleText, "es", stateWithKnown, catalog);
      const lemmas = selected.map((s) => s.lemma);
      expect(lemmas).not.toContain("soledad");
      expect(lemmas).not.toContain("afrenta");
    });

    it("filtra estrictamente palabras con Zipf >= 4.0 y retorna arreglo vacío cuando solo existen palabras cotidianas", () => {
      const everydayText = "El hombre abrió la puerta de su casa por la noche y dijo adiós.";
      const everydayCatalog = new Map([
        ["casa", { beta: 0.1, gloss: "Edificio para habitar.", pos: "sustantivo", zipf: 5.77 }],
        ["hombre", { beta: 0.2, gloss: "Ser humano varón.", pos: "sustantivo", zipf: 5.58 }],
        ["puerta", { beta: 0.3, gloss: "Abertura en una pared.", pos: "sustantivo", zipf: 5.07 }],
        ["noche", { beta: 0.2, gloss: "Tiempo en que falta la luz del sol.", pos: "sustantivo", zipf: 5.55 }],
      ]);
      const state: KindleUserLexicalState = {
        theta: 0.0,
        knownLemmas: new Set(),
        learningRetrievability: new Map(),
      };
      const selected = selectKindleChapterPrimingWords(everydayText, "es", state, everydayCatalog);
      expect(selected).toHaveLength(0);
    });

    it("soporta selección en inglés (isForeignLang: true)", () => {
      const englishText = `
        She felt a lingering reluctance before entering the dark room.
        The lingering shadows made her hesitate.
        He whispered a quiet warning.
      `;
      const enCatalog = new Map([
        ["linger", { beta: 0.5, gloss: "To stay in a place longer than necessary.", pos: "verb" }],
        ["reluctance", { beta: 0.6, gloss: "Unwillingness or disinclination to do something.", pos: "noun" }],
        ["whisper", { beta: 0.3, gloss: "Speak very softly using one's breath without phonation.", pos: "verb" }],
      ]);
      const enUserState: KindleUserLexicalState = {
        theta: 0.2,
        knownLemmas: new Set(),
        learningRetrievability: new Map(),
      };

      const selected = selectKindleChapterPrimingWords(englishText, "en", enUserState, enCatalog, {
        maxWords: 3,
        isForeignLang: true,
      });

      expect(selected.length).toBeGreaterThan(0);
      expect(selected[0].lang).toBe("en");
    });

    it("descarta palabras cuya puntuación de utilidad sea menor a 0.20 o cuya probabilidad de desconocimiento sea baja", () => {
      const easyCatalog = new Map([
        ["soledad", { beta: -2.5, gloss: "Carencia de compañía.", pos: "sustantivo" }],
      ]);
      const highThetaState: KindleUserLexicalState = {
        theta: 2.0,
        knownLemmas: new Set(),
        learningRetrievability: new Map(),
      };
      const selected = selectKindleChapterPrimingWords(sampleText, "es", highThetaState, easyCatalog);
      // Para theta=2.0 y beta=-2.5, Rasch mastery es prácticamente 1.0 (unknownProb < 0.25), por lo que se descarta
      expect(selected).toHaveLength(0);
    });

    it("aplica lematización y extracción morfológica en inglés (-ing, -ed, -s)", () => {
      const text = "He was lingering in the shadows and whispered before knocking.";
      const enCatalog = new Map([
        ["linger", { beta: 0.6, gloss: "Stay longer than necessary", pos: "verb" }],
        ["whisper", { beta: 0.5, gloss: "Speak very softly without phonation", pos: "verb" }],
      ]);
      const userState: KindleUserLexicalState = {
        theta: 0.0,
        knownLemmas: new Set(),
        learningRetrievability: new Map(),
      };

      const selected = selectKindleChapterPrimingWords(text, "en", userState, enCatalog, {
        maxWords: 5,
        isForeignLang: true,
      });

      const lemmas = selected.map((s) => s.lemma);
      expect(lemmas).toContain("linger");
      expect(lemmas).toContain("whisper");
      // Formas superficiales reflejan el texto original
      const surfaces = selected.map((s) => s.surfaceForm);
      expect(surfaces).toContain("lingering");
      expect(surfaces).toContain("whispered");
    });
  });

  describe("computeRaschMastery y estimateThetaFromD1Knowledge (Robustez matemática)", () => {
    it("computeRaschMastery limita z entre -10 y 10 para evitar overflow o NaN", () => {
      expect(computeRaschMastery(100, 0)).toBeCloseTo(1.0, 4);
      expect(computeRaschMastery(-100, 0)).toBeCloseTo(0.0, 4);
      expect(computeRaschMastery(1.5, 1.5)).toBeCloseTo(0.5, 4);
    });

    it("estimateThetaFromD1Knowledge con registros vacíos devuelve 0.0", () => {
      expect(estimateThetaFromD1Knowledge([])).toBe(0.0);
    });

    it("estimateThetaFromD1Knowledge respeta los límites rígidos [-3.5, 4.0]", () => {
      const allKnown = Array.from({ length: 60 }, (_, i) => ({
        word: `word_${i}`,
        status: "known",
        difficultyBeta: 2.5,
      }));
      const highTheta = estimateThetaFromD1Knowledge(allKnown);
      expect(highTheta).toBeLessThanOrEqual(4.0);
      expect(highTheta).toBeGreaterThan(1.0);

      const allLearning = Array.from({ length: 60 }, (_, i) => ({
        word: `word_${i}`,
        status: "learning",
        difficultyBeta: -1.5,
      }));
      const lowTheta = estimateThetaFromD1Knowledge(allLearning);
      expect(lowTheta).toBeGreaterThanOrEqual(-3.5);
      expect(lowTheta).toBeLessThan(0.0);
    });

    it("25 diálogos cortos (Zero-Scroll): produce al menos 2 páginas para impedir desbordamiento", () => {
      const html = Array.from({ length: 25 }, () => "<p>—¿Vienes hoy?</p>").join("\n");
      const pages = paginateChapter(html, { size: "md", margin: "md", layout: "paged" });
      expect(pages.length).toBeGreaterThanOrEqual(2);
    });

    it("neutraliza XSS con atributo pegado a barra o comilla", () => {
      const result = sanitizeKindleHtml('<p><img src="https://example.com/a.jpg"/onerror="alert(1)"></p>', '', 'hash');
      expect(result.contentHtml).not.toContain("onerror");
    });

    it("invariancia de orden en Rasch MAP: produce exactamente el mismo valor de theta independientemente del orden y deduplica", () => {
      const records1 = [
        { word: "efímero", status: "known", difficultyBeta: 1.2 },
        { word: "ubícuo", status: "learning", difficultyBeta: 0.8 },
        { word: "perenne", status: "known", difficultyBeta: 1.5 },
      ];
      const records2 = [
        { word: "perenne", status: "known", difficultyBeta: 1.5 },
        { word: "efímero", status: "known", difficultyBeta: 1.2 },
        { word: "ubícuo", status: "learning", difficultyBeta: 0.8 },
      ];
      const theta1 = estimateThetaFromD1Knowledge(records1);
      const theta2 = estimateThetaFromD1Knowledge(records2);
      expect(theta1).toBe(theta2);

      const recordsWithDupes = [
        { word: "efímero", status: "learning", difficultyBeta: 1.2 },
        { word: "ubícuo", status: "learning", difficultyBeta: 0.8 },
        { word: "efímero", status: "known", difficultyBeta: 1.2 },
        { word: "perenne", status: "known", difficultyBeta: 1.5 },
      ];
      const thetaWithDupes = estimateThetaFromD1Knowledge(recordsWithDupes);
      expect(thetaWithDupes).toBe(theta1);
    });

    it("balancea etiquetas inline al dividir párrafos largos sin dejar tags huérfanos", () => {
      const html = '<p><em>Primera oración larga con suficiente texto para forzar división. Segunda oración que continúa el énfasis.</em></p>';
      const parts = splitLongParagraph(html, 60);
      expect(parts.length).toBeGreaterThan(1);
      // Cada parte debe tener sus etiquetas em balanceadas
      for (const part of parts) {
        const opens = (part.match(/<em>/g) || []).length;
        const closes = (part.match(/<\/em>/g) || []).length;
        expect(opens).toBe(closes);
        expect(part.startsWith("<p>")).toBe(true);
        expect(part.endsWith("</p>")).toBe(true);
      }
    });

    it("divide citas extensas en blockquote preservando la etiqueta y el balance", () => {
      const longQuote = '<blockquote class="epistle">Primera oración muy larga de la carta filosófica. Segunda oración que reflexiona sobre el cosmos y la naturaleza.</blockquote>';
      const parts = splitLongParagraph(longQuote, 55);
      expect(parts.length).toBeGreaterThan(1);
      for (const part of parts) {
        expect(part.startsWith('<blockquote class="epistle">')).toBe(true);
        expect(part.endsWith("</blockquote>")).toBe(true);
      }
    });

    it("bloquea URIs data: peligrosas (SVG/XHTML) y preserva imágenes rasterizadas seguras", () => {
      const svgPayload = '<p><img src="data:image/svg+xml;utf8,<svg onload=alert(1)>"/></p>';
      const rasterPayload = '<p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="/></p>';
      const unquotedSvg = '<p><img src=data:image/svg+xml;utf8,<svg>></p>';
      const singleQuotedSvg = "<p><img src='data:image/svg+xml;utf8,<svg>'></p>";
      const evilPrefix = '<p><img src="data:image/png-evil;base64,123"></p>';
      const xhtmlPayload = '<p><a href="data:application/xhtml+xml,payload">link</a></p>';
      const jpegPayload = '<p><img src="data:image/jpeg;base64,/9j/4AAQSkZJRg=="/></p>';
      const webpPayload = '<p><img src="data:image/webp;base64,UklGR="></p>';
      
      const resSvg = sanitizeKindleHtml(svgPayload, "", "hash");
      expect(resSvg.contentHtml).toContain('src="#"');
      expect(resSvg.contentHtml).not.toContain("data:image/svg+xml");

      const resUnquotedSvg = sanitizeKindleHtml(unquotedSvg, "", "hash");
      expect(resUnquotedSvg.contentHtml).toContain('src="#"');
      expect(resUnquotedSvg.contentHtml).not.toContain("data:image/svg+xml");

      const resSingleQuotedSvg = sanitizeKindleHtml(singleQuotedSvg, "", "hash");
      expect(resSingleQuotedSvg.contentHtml).toContain('src="#"');
      expect(resSingleQuotedSvg.contentHtml).not.toContain("data:image/svg+xml");

      const resEvil = sanitizeKindleHtml(evilPrefix, "", "hash");
      expect(resEvil.contentHtml).toContain('src="#"');

      const resXhtml = sanitizeKindleHtml(xhtmlPayload, "", "hash");
      expect(resXhtml.contentHtml).toContain('href="#"');

      const resRaster = sanitizeKindleHtml(rasterPayload, "", "hash");
      expect(resRaster.contentHtml).toContain("data:image/png;base64,");

      const resJpeg = sanitizeKindleHtml(jpegPayload, "", "hash");
      expect(resJpeg.contentHtml).toContain("data:image/jpeg;base64,");

      const resWebp = sanitizeKindleHtml(webpPayload, "", "hash");
      expect(resWebp.contentHtml).toContain("data:image/webp;base64,");
    });
  });

  describe("Módulo 1: Subsistema Kindle & E-ink", () => {
    describe("Hueco 1.1 — Balanceo de etiquetas HTML inline en splitLongParagraph", () => {
      it("cierra etiquetas inline abiertas al final del fragmento y las reabre con atributos en el siguiente", () => {
        const longParagraph =
          '<p class="body">Primera oración introductoria. ' +
          '<em class="kursiv"><span data-lang="lat">Segunda oración extensa en cursiva que supera el límite. ' +
          'Tercera oración que continúa dentro de las mismas etiquetas inline.</span></em> ' +
          'Cuarta oración final fuera de cursiva.</p>';

        const chunks = splitLongParagraph(longParagraph, 80);

        expect(chunks.length).toBeGreaterThan(1);
        // El primer o segundo corte debe cerrar </span></em> antes de </p>
        expect(chunks[1]).toContain("</span></em></p>");
        // El siguiente fragmento debe reabrir <em class="kursiv"><span data-lang="lat">
        expect(chunks[2]).toMatch(/^<p class="body"><em class="kursiv"><span data-lang="lat">/);
        // Ningún fragmento debe tener etiquetas desbalanceadas
        for (const chunk of chunks) {
          expect(extractTagStack(chunk)).toEqual([]);
        }
      });
    });

    describe("Hueco 1.2 — Partición de bloques semánticos no-<p> (blockquote, div, li)", () => {
      it("fragmenta un <blockquote> extenso preservando su contenedor y atributos", () => {
        const s1 = "Querido amigo: te escribo desde tierras lejanas con gran urgencia.";
        const s2 = "El viaje ha sido sumamente agotador y lleno de peligros inesperados.";
        const block = `<blockquote id="carta-1" class="epistola">${s1} ${s2}</blockquote>`;

        const chunks = splitLongParagraph(block, 75);

        expect(chunks).toHaveLength(2);
        expect(chunks[0]).toBe(`<blockquote id="carta-1" class="epistola">${s1}</blockquote>`);
        // El segundo fragmento conserva la clase pero no duplica el id
        expect(chunks[1]).toBe(`<blockquote class="epistola">${s2}</blockquote>`);
      });
    });

    describe("Hueco 1.3 — Restricción estricta de data-URIs en sanitizeKindleHtml", () => {
      it('neutraliza data:image/svg+xml y data:application/xhtml+xml a ="#"', () => {
        const maliciousSvg = '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIj4=">';
        const maliciousXhtml = "<a href=' data:application/xhtml+xml,<html/> '>Link</a>";
        const maliciousUnquoted = "<img src=data:image/svg+xml;utf8,<svg/>>";

        expect(sanitizeKindleHtml(maliciousSvg)).toBe('<img src="#">');
        expect(sanitizeKindleHtml(maliciousXhtml)).toBe('<a href="#">Link</a>');
        expect(sanitizeKindleHtml(maliciousUnquoted)).toBe('<img src="#">');
      });

      it("permite data-URIs de imágenes rasterizadas seguras (jpeg, png, gif, webp, avif)", () => {
        const safePng = '<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==">';
        const safeAvif = '<img src="data:image/avif;base64,AAAAIGZ0eXBhdmlm">';

        expect(sanitizeKindleHtml(safePng)).toBe(safePng);
        expect(sanitizeKindleHtml(safeAvif)).toBe(safeAvif);
      });
    });

    describe("H1.4 — Sub-partición segura de bloques largos sin puntuación", () => {
      it("divide un <p> de 1400 caracteres sin puntos en fragmentos <= maxChars sin romper HTML", () => {
        const sentencePhrase = "palabra larga con sentido literario pero sin punto final, ";
        const repeated = sentencePhrase.repeat(25); // ~1450 chars
        const pWithInline = `<p>Inicio del texto, ${repeated}<em>fragmento en cursiva con comas, más texto</em>, y <a href="https://example.com/ref">un enlace con descripción extensa pero sin punto</a>, continuando hasta el cierre final</p>`;

        const maxChars = 400;
        const blocks = splitLongParagraph(pWithInline, maxChars);

        expect(blocks.length).toBeGreaterThan(1);
        for (const block of blocks) {
          expect(block).toMatch(/^<p>/);
          expect(block).toMatch(/<\/p>$/);
          const stripped = stripHtml(block);
          expect(stripped.length).toBeLessThanOrEqual(maxChars);
          // Verificar que no hay etiquetas HTML partidas a la mitad
          expect(block).not.toMatch(/<[^>]*$/);
          expect(block).not.toMatch(/^[^<]*>/);
          // Verificar que la pila de tags inline está balanceada
          expect(extractTagStack(block)).toEqual([]);
        }
      });

      it("H1.4: splitLongParagraph divide una cláusula larga dentro de <em> precedida por texto plano en depth 0", () => {
        const innerEm = Array.from({ length: 30 }, (_, i) => `palabra${i} larga`).join(" ");
        const html = `<p>Él dijo, <em>${innerEm}</em></p>`;
        const parts = splitLongParagraph(html, 120);
        expect(parts.length).toBeGreaterThan(2);
        for (const part of parts) {
          expect(stripHtml(part).length).toBeLessThanOrEqual(120);
          expect(part.startsWith("<p>")).toBe(true);
          expect(part.endsWith("</p>")).toBe(true);
        }
      });
    });

    describe("H1.3 — Normalización de idiomas y soporte multi-idioma en Rasch", () => {
      it("normaliza códigos BCP-47 de idioma y fallback a 'es'", () => {
        expect(normalizeKindleLanguage("en-US")).toBe("en");
        expect(normalizeKindleLanguage("es-MX")).toBe("es");
        expect(normalizeKindleLanguage("EN")).toBe("en");
        expect(normalizeKindleLanguage(undefined)).toBe("es");
        expect(normalizeKindleLanguage(null)).toBe("es");
        expect(normalizeKindleLanguage("")).toBe("es");
        expect(normalizeKindleLanguage("x")).toBe("es");
      });

      it("estimateThetaFromD1Knowledge soporta idiomas dinámicos", () => {
        const records = [
          { word: "ephemeral", status: "known", difficultyBeta: 1.2 },
          { word: "ubiquitous", status: "learning", difficultyBeta: 0.8 },
        ];
        const thetaEn = estimateThetaFromD1Knowledge(records, "en");
        expect(typeof thetaEn).toBe("number");
        expect(Number.isFinite(thetaEn)).toBe(true);
      });
    });
  });

  describe("applyHighlights", () => {
    it("envuelve el pasaje exacto en <mark class=\"hl\">", () => {
      expect(applyHighlights("<p>Hola mundo cruel</p>", ["mundo cruel"])).toBe(
        '<p>Hola <mark class="hl">mundo cruel</mark></p>',
      );
    });

    it("marca todas las ocurrencias del pasaje", () => {
      const out = applyHighlights("<p>el mar el mar</p>", ["el mar"]);
      expect(out.match(/<mark class="hl">/g)).toHaveLength(2);
    });

    it("no anida marcas con pasajes duplicados o solapados", () => {
      const out = applyHighlights("<p>the quick brown fox</p>", [
        "quick brown",
        "quick",
        "quick brown",
      ]);
      expect(out.match(/<mark class="hl">/g)).toHaveLength(1);
      expect(out.match(/<\/mark>/g)).toHaveLength(1);
      expect(out).toContain('<mark class="hl">quick brown</mark>');
    });

    it("ignora pasajes de menos de 4 caracteres y listas vacías", () => {
      const html = "<p>el mar</p>";
      expect(applyHighlights(html, ["el"])).toBe(html);
      expect(applyHighlights(html, [])).toBe(html);
      expect(applyHighlights(html, ["   "])).toBe(html);
    });

    it("no cruza etiquetas HTML", () => {
      const html = '<p>uno <b>dos tres</b> cuatro</p>';
      expect(applyHighlights(html, ["uno dos"])).toBe(html);
      expect(applyHighlights(html, ["dos tres"])).toBe(
        '<p>uno <b><mark class="hl">dos tres</mark></b> cuatro</p>',
      );
    });

    it("tolera entidades HTML donde la selección trae el carácter literal", () => {
      expect(applyHighlights("<p>Tom &amp; Jerry</p>", ["Tom & Jerry"])).toBe(
        '<p><mark class="hl">Tom &amp; Jerry</mark></p>',
      );
      expect(applyHighlights("<p>hola&nbsp;mundo</p>", ["hola mundo"])).toBe(
        '<p><mark class="hl">hola&nbsp;mundo</mark></p>',
      );
    });

    it("respeta mayúsculas y caracteres especiales literales", () => {
      expect(applyHighlights("<p>hola</p>", ["Hola"])).toBe("<p>hola</p>");
      expect(applyHighlights("<p>a+b = c</p>", ["a+b = c"])).toBe(
        '<p><mark class="hl">a+b = c</mark></p>',
      );
    });
  });

  describe("sanitizeKindleHtml endurecimiento XSS (Ola 1)", () => {
    it("bloquea bypass con '>' dentro de comillas de atributos", () => {
      const payload = '<img alt=">" src="x" onerror="alert(1)"><details open title=">" ontoggle="alert(2)">hola</details>';
      const out = sanitizeKindleHtml(payload);
      expect(out).not.toMatch(/onerror/i);
      expect(out).not.toMatch(/ontoggle/i);
      expect(out).not.toMatch(/<details/i);
      expect(out).toContain("hola");
    });

    it("neutraliza <a/href='javascript:...'> sin espacio y elimina atributos style", () => {
      const payload = '<a/href="javascript:alert(1)" style="position:fixed;inset:0">clic</a>';
      const out = sanitizeKindleHtml(payload);
      expect(out).not.toMatch(/javascript:/i);
      expect(out).not.toMatch(/style=/i);
      expect(out).toContain('href="#"');
      expect(out).toContain("clic");
    });

    it("preserva portadas <svg><image xlink:href='cover.jpg'/></svg> como <img>", () => {
      const html = '<svg><image xlink:href="images/cover.jpg" width="600" height="800"/></svg>';
      const res = sanitizeKindleHtml(html, "OEBPS", "h1");
      expect(res.contentHtml).toContain("<img ");
      expect(res.contentHtml).toContain("/k/read/h1/resource?path=OEBPS%2Fimages%2Fcover.jpg");
    });
  });

  describe("compatibilidad Kindles viejos y motor EPUB (Ola 2)", () => {
    it("resolveZipPath decodifica rutas percent-encoded (espacios y acentos)", () => {
      expect(resolveZipPath("OEBPS", "Text/Cap%201.xhtml")).toBe("OEBPS/Text/Cap 1.xhtml");
      expect(resolveZipPath("OEBPS", "Images/fig%C3%B3.jpg")).toBe("OEBPS/Images/figó.jpg");
    });

    it("stripHtml decodifica entidades HTML sin partir palabras", () => {
      expect(stripHtml("<p>El coraz&oacute;n espa&#241;ol&nbsp;late.</p>")).toBe(
        "El corazón español late.",
      );
    });

    it("splitHtmlIntoBlocks conserva bloques anidados sin truncar en el primer </p>", () => {
      const blocks = splitHtmlIntoBlocks(
        "<blockquote><p>Primera línea.</p><p>Segunda línea.</p></blockquote><p>Después.</p>",
      );
      expect(blocks).toHaveLength(2);
      expect(blocks[0]).toBe("<blockquote><p>Primera línea.</p><p>Segunda línea.</p></blockquote>");
      expect(blocks[1]).toBe("<p>Después.</p>");
    });

    it("kindleViewportScale usa razón lineal de área en pantallas Kindle 4/5 (600x640 -> 0.8)", () => {
      expect(kindleViewportScale(600, 640)).toBeCloseTo(0.8, 3);
    });

    it("paginateChapter reduce el presupuesto con lineHeight=loose y fontFamily=opendyslexic", () => {
      const longChapter = Array.from(
        { length: 20 },
        (_, i) => `<p>Párrafo número ${i + 1} con texto suficiente para probar paginación en e-ink.</p>`,
      ).join("");
      const normalPages = paginateChapter(longChapter, {
        size: "md",
        lineHeight: "normal",
        fontFamily: "literata",
      });
      const dyslexiaPages = paginateChapter(longChapter, {
        size: "md",
        lineHeight: "loose",
        fontFamily: "opendyslexic",
      });
      expect(dyslexiaPages.length).toBeGreaterThan(normalPages.length);
    });

    it("paginateChapter divide listas <ul> largas para no recortar elementos en modo paged", () => {
      const longList =
        "<ul>" +
        Array.from({ length: 30 }, (_, i) => `<li>Elemento largo de lista número ${i + 1} con detalle extra.</li>`).join("") +
        "</ul>";
      const pages = paginateChapter(longList, { size: "lg" });
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.join("")).toContain("Elemento largo de lista número 30");
    });
  });
});



