import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

// La cuenta es obligatoria: sin sesión la app muestra la bienvenida.
test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

// En modo páginas, la tarjeta de cierre de capítulo iba en el flujo bajo el
// visor: al aparecer le quitaba alto, el libro se repaginaba, la fracción del
// encabezado colgado (`closedChapterTarget`) cambiaba y la tarjeta se
// ocultaba; así en bucle (medido en un móvil de 360×777 con Alma vasca:
// `.page-nav-count` cambió 17 veces en 4 s) y el guardado durante el bucle
// dejó el libro en 81/218 al reabrir.
//
// `fixtures/hanging.epub` (scripts/make-hanging-fixture.mjs) reproduce la
// forma del libro: el encabezado del capítulo 2 cuelga al pie de la sección
// del capítulo 1.
const HANGING_EPUB_PATH = path.resolve(process.cwd(), "fixtures/hanging.epub");
const BOOK_TITLE = "Libro colgado de prueba";

const disableServiceWorker = async (page: Page) => {
  // El service worker puede recargar la página al tomar el control.
  await page.addInitScript(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    Object.defineProperty(sw, "register", {
      configurable: true,
      value: async () => ({
        update: async () => {},
        addEventListener() {},
        removeEventListener() {},
        waiting: null,
        active: null,
        installing: null,
      }),
    });
  });
};

const pageCount = (page: Page) =>
  page.locator(".page-nav-count").evaluate((el) => (el.textContent ?? "").trim());

/** «… · 3 / 7» → [3, 7]. */
const parseCount = (text: string) => {
  const match = /(\d+)\s*\/\s*(\d+)\s*$/.exec(text);
  return match ? [Number(match[1]), Number(match[2])] : null;
};

/** Primera palabra «casa», «puerta»… visible en la página, para consultarla. */
const clickVisibleWord = (page: Page) =>
  page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>(".page-viewport");
    if (!viewport) return null;
    const box = viewport.getBoundingClientRect();
    for (const p of document.querySelectorAll<HTMLElement>(".book-content p")) {
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const match = /\b(sombra|memoria|ventana|cuaderno|escalera)\b/.exec(text);
        if (!match) continue;
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rect = range.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        if (x > box.left && x < box.right && y > box.top && y < box.bottom) return { x, y, word: match[0] };
      }
    }
    return null;
  });

test.describe("Lecta — cierre de capítulo en modo páginas", () => {
  test.use({ viewport: { width: 360, height: 777 } });

  test("la tarjeta de cierre no repagina en bucle y la posición sobrevive", async ({ page }) => {
    test.setTimeout(120_000);
    await disableServiceWorker(page);

    await page.goto("/");
    await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(300);
    await page.locator('input[type="file"][accept*="epub"]').setInputFiles(HANGING_EPUB_PATH);
    await expect(page.locator(".book-content")).toContainText("P01 ·", { timeout: 30_000 });

    // Modo páginas (en páginas la barra superior se oculta: click por DOM).
    await page
      .getByRole("button", { name: "Apariencia y ayudas" })
      .evaluate((el) => (el as HTMLElement).click());
    await page.getByRole("button", { name: "Por páginas", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator('.reader[data-layout="pages"]')).toHaveCount(1);
    await expect(page.locator(".page-nav-count")).toHaveText(/\d+ \/ \d+/, { timeout: 10_000 });
    await page.waitForTimeout(800);

    // Actividad en el capítulo: sin ella no hay tarjeta de cierre.
    const word = await clickVisibleWord(page);
    expect(word, "ninguna palabra visible en la primera página").not.toBeNull();
    await page.mouse.click(word!.x, word!.y);
    await expect(page.locator('[role="dialog"]').filter({ hasText: word!.word })).toBeVisible({
      timeout: 6_000,
    });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    const viewportHeight = () =>
      page.locator(".page-viewport").evaluate((el) => (el as HTMLElement).clientHeight);
    const heightBefore = await viewportHeight();

    // Hasta la última página de la sección (sin pasar a la siguiente).
    for (let i = 0; i < 80; i++) {
      const parsed = parseCount(await pageCount(page));
      if (parsed && parsed[0] >= parsed[1] && parsed[1] > 1) break;
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(250);
    }
    const atEnd = parseCount(await pageCount(page));
    expect(atEnd && atEnd[0] === atEnd[1] && atEnd[1] > 1, `no llegó al final: ${JSON.stringify(atEnd)}`).toBe(
      true,
    );

    const card = page.locator(".chapter-summary");
    const toggle = page.locator(".page-end-card-toggle");
    await expect(toggle).toBeVisible({ timeout: 8_000 });
    // Al llegar no tapa texto: nace plegada si no cabe bajo la última línea.
    const gap = await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(".book-content")!.lastElementChild!);
      const last = [...range.getClientRects()].filter((r) => r.height > 0).at(-1)!;
      return document.querySelector(".page-end-card")!.getBoundingClientRect().top - last.bottom;
    });
    expect(gap, "la tarjeta tapa las últimas líneas").toBeGreaterThanOrEqual(0);
    if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
    await expect(card).toBeVisible();
    // La tarjeta no le quita alto al visor: si lo hiciera, repaginaría (la
    // semilla del bucle).
    await page.waitForTimeout(500);
    expect(await viewportHeight(), "la tarjeta cambió el alto del visor").toBe(heightBefore);
    // Cierra el capítulo 1, no el 2 cuyo encabezado cuelga al pie.
    await expect(card).toContainText("Capítulo 1");

    // 3 s quietos: ni el recuento, ni el alto del visor, ni la tarjeta cambian.
    const samples = await page.evaluate(async () => {
      const out: string[] = [];
      for (let i = 0; i < 30; i++) {
        const count = document.querySelector(".page-nav-count")?.textContent?.trim() ?? "";
        const h = document.querySelector<HTMLElement>(".page-viewport")?.clientHeight ?? 0;
        const card = document.querySelectorAll(".chapter-summary").length;
        out.push(`${count}|${h}|${card}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return out;
    });
    expect(new Set(samples).size, `el lector osciló: ${[...new Set(samples)].join(" ; ")}`).toBe(1);

    // Plegar la tarjeta deja leer las líneas que tapa sin repaginar: el visor
    // y el recuento no cambian, y desplegarla la devuelve.
    const countAtEnd = await pageCount(page);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(card).toBeHidden();
    await page.waitForTimeout(500);
    expect(await viewportHeight(), "plegar cambió el alto del visor").toBe(heightBefore);
    expect(await pageCount(page)).toBe(countAtEnd);
    await toggle.click();
    await expect(card).toBeVisible();
    expect(await viewportHeight(), "desplegar cambió el alto del visor").toBe(heightBefore);
    expect(await pageCount(page)).toBe(countAtEnd);

    // Reabrir desde la estantería: la última página, no un punto intermedio
    // (el total puede cambiar: al reabrir hay avisos que le quitan alto al visor).
    await page.waitForTimeout(800);
    await page.goto("/");
    await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
    const book = page.locator(`button[aria-label="Abrir ${BOOK_TITLE}"]`).first();
    await expect(book).toBeVisible({ timeout: 15_000 });
    await book.click();
    await expect(page.locator('.reader[data-layout="pages"]')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator(".page-nav-count")).toHaveText(/Capítulo 1 · \d+ \/ \d+/, { timeout: 10_000 });
    await expect
      .poll(async () => {
        const parsed = parseCount(await pageCount(page));
        return parsed ? parsed[0] === parsed[1] : false;
      }, { timeout: 10_000 })
      .toBe(true);
    // Y se queda ahí.
    await page.waitForTimeout(1_500);
    const reopened = parseCount(await pageCount(page));
    expect(reopened && reopened[0] === reopened[1], `reabrió en ${JSON.stringify(reopened)}`).toBe(true);
  });
});
