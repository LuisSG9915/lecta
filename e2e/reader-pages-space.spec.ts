import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

const EPUB = path.resolve(process.cwd(), "fixtures/hanging.epub");

const openInPages = async (page: Page) => {
  await page.goto("/");
  await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(300);
  await page.locator('input[type="file"][accept*="epub"]').setInputFiles(EPUB);
  await expect(page.locator(".book-content")).toContainText("P01 ·", { timeout: 30_000 });
  await page
    .getByRole("button", { name: "Apariencia y ayudas" })
    .evaluate((el) => (el as HTMLElement).click());
  await page.getByRole("button", { name: "Por páginas", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".page-nav-count")).toHaveText(/\d+ \/ \d+/, { timeout: 10_000 });
  await page.waitForTimeout(800);
};

test.describe("Lecta — espacio en modo páginas", () => {
  test.use({ viewport: { width: 360, height: 777 } });

  test("el texto llena la página y un aviso no repagina ni tapa texto", async ({ page }) => {
    await openInPages(page);
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(500);

    // Sobra menos de un renglón y medio entre la línea más baja y el pie.
    const room = await page.evaluate(() => {
      const viewport = document.querySelector(".page-viewport")!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(".book-content")!);
      const bottom = Math.max(...[...range.getClientRects()].map((r) => r.bottom));
      const line = parseFloat(getComputedStyle(document.querySelector(".book-content")!).lineHeight);
      return { free: viewport.bottom - bottom, line };
    });
    expect(room.free).toBeGreaterThanOrEqual(0);
    expect(room.free).toBeLessThan(room.line * 1.5);

    const measure = () =>
      page.evaluate(() => ({
        height: document.querySelector<HTMLElement>(".page-viewport")!.clientHeight,
        count: document.querySelector(".page-nav-count")!.textContent,
      }));
    const before = await measure();
    // Mismo marcado que el aviso de calibración (ReaderNotices).
    await page.evaluate(() => {
      const notice = document.createElement("div");
      notice.className = "reader-prep";
      notice.innerHTML =
        '<span class="reader-prep-text">Ajusta qué palabras te sugiere Lecta antes de cada capítulo.</span>' +
        '<button type="button" class="btn reader-prep-open">Ajustar mi vocabulario</button>' +
        '<button type="button" class="reader-return-dismiss">×</button>';
      document.querySelector(".reader")!.append(notice);
    });
    await page.waitForTimeout(800);
    expect(await measure()).toEqual(before);
    const overlap = await page.evaluate(
      () =>
        document.querySelector(".page-viewport")!.getBoundingClientRect().bottom -
        document.querySelector(".reader-prep")!.getBoundingClientRect().top,
    );
    expect(overlap, "el aviso tapa texto").toBeLessThanOrEqual(0);
  });

  test("con las barras a la vista, el número de página se lee", async ({ page }) => {
    await openInPages(page);
    await expect(page.locator('.reader[data-dock-ghost="false"]')).toHaveCount(1);
    await expect(page.locator(".reader-progress-invisible-pill")).toBeHidden();
    await expect(page.locator(".page-nav-count")).toBeVisible();
  });
});

test.describe("Lecta — «atrás» con texto seleccionado", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("quita la selección y el siguiente sale del libro", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(300);
    await page.locator('input[type="file"][accept*="epub"]').setInputFiles(EPUB);
    await expect(page.locator(".book-content")).toContainText("P01 ·", { timeout: 30_000 });
    await page.waitForTimeout(800);
    const select = () =>
      page.evaluate(() => {
        const node = document.createTreeWalker(document.querySelector(".book-content p")!, NodeFilter.SHOW_TEXT).nextNode()!;
        window.getSelection()!.setBaseAndExtent(node, 0, node, Math.min(12, node.textContent!.length));
      });
    const menu = page.locator(".selection-menu");
    await select();
    await expect(menu).toBeVisible({ timeout: 5_000 });
    await page.goBack();
    await expect(menu).toHaveCount(0);
    await expect(page.locator(".reader")).toBeVisible();
    expect(await page.evaluate(() => String(window.getSelection()))).toBe("");

    await page.goBack();
    await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 10_000 });
  });
});

for (const layout of ["scroll", "pages"] as const) {
  test(`buscar deja la coincidencia marcada y a la vista (${layout})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 777 });
    if (layout === "pages") await openInPages(page);
    else {
      await page.goto("/");
      await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(300);
      await page.locator('input[type="file"][accept*="epub"]').setInputFiles(EPUB);
      await expect(page.locator(".book-content")).toContainText("P01 ·", { timeout: 30_000 });
      await page.waitForTimeout(800);
    }
    // La última palabra de un párrafo: antes el salto caía al inicio de la sección.
    const query = await page.evaluate(() => {
      const last = [...document.querySelectorAll(".book-content p")].at(-3)!;
      return last.textContent!.trim().split(/\s+/).slice(-2).join(" ");
    });
    await page
      .getByRole("button", { name: "Herramientas del libro" })
      .evaluate((el) => (el as HTMLElement).click());
    await page.getByText("Buscar en el libro", { exact: true }).first().click();
    await page.locator("input.search-input").fill(query);
    await page.locator(".search-hit").last().click();
    await page.waitForTimeout(1_200);
    const hit = await page.evaluate(() => {
      const highlight = CSS.highlights.get("lecta-search-hit");
      const range = highlight ? ([...highlight][0] as Range) : null;
      if (!range) return null;
      const r = range.getBoundingClientRect();
      return { text: range.toString(), seen: r.top > 0 && r.bottom < innerHeight - 90 && r.left >= 0 && r.right <= innerWidth };
    });
    expect(hit).toEqual({ text: query, seen: true });
  });
}
