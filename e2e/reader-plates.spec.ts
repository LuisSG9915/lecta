import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

// Un EPUB puede traer cada lámina como un archivo del spine (Alma vasca: 26
// envoltorios de una imagen con enlace «back» tras el último capítulo).
// `fixtures/plates.epub` (scripts/make-plates-fixture.mjs): 2 secciones de
// texto + 3 envoltorios. «Siguiente» no debe entrar en las láminas, el
// progreso llega a 100 % y en páginas sale «Fin del libro · Ver colofón».
// También cubre «Volver a la lectura» tras un enlace interno en páginas.
const EPUB_PATH = path.resolve(process.cwd(), "fixtures/plates.epub");

const disableServiceWorker = async (page: Page) => {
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

const openInPages = async (page: Page) => {
  await disableServiceWorker(page);
  await page.goto("/");
  await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(300);
  await page.locator('input[type="file"][accept*="epub"]').setInputFiles(EPUB_PATH);
  await expect(page.locator(".book-content")).toContainText("P01 ·", { timeout: 30_000 });
  await page
    .getByRole("button", { name: "Apariencia y ayudas" })
    .evaluate((el) => (el as HTMLElement).click());
  await page.getByRole("button", { name: "Por páginas", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator('.reader[data-layout="pages"]')).toHaveCount(1);
  await expect(page.locator(".page-nav-count")).toHaveText(/\d+ \/ \d+/, { timeout: 10_000 });
  await page.waitForTimeout(800);
};

test.describe("Lecta — láminas al final del spine", () => {
  test.use({ viewport: { width: 360, height: 777 } });

  test("las imágenes del libro nunca se piden al servidor", async ({ page }) => {
    const leaked: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.resourceType() !== "image" || !url.protocol.startsWith("http")) return;
      if (!/^\/(icons|assets|fonts|favicon)/.test(url.pathname)) leaked.push(url.pathname);
    });
    await openInPages(page);
    // El análisis del libro entero recorre también las láminas.
    await page.waitForTimeout(3_000);
    expect(leaked).toEqual([]);
  });

  test("en páginas, la última página no entra en láminas y ofrece el colofón", async ({ page }) => {
    test.setTimeout(120_000);
    await openInPages(page);

    const end = page.getByRole("button", { name: "Fin del libro · Ver colofón" });
    for (let i = 0; i < 150; i++) {
      if (await end.count()) break;
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(150);
    }
    await expect(end).toBeVisible();
    // Una pulsación más no abre ninguna lámina: sigue el texto del capítulo 2.
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(500);
    await expect(page.locator(".book-content img")).toHaveCount(0);
    await expect(page.locator(".book-content")).toContainText("Capítulo 2");
    await expect(end).toBeVisible();
    await end.click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 8_000 });
  });

  test("«Volver a la lectura» regresa al punto del enlace en páginas", async ({ page }) => {
    test.setTimeout(120_000);
    await openInPages(page);

    const linkVisible = () =>
      page.evaluate(() => {
        const a = document.querySelector<HTMLElement>("#salto, a[href$='#fin']");
        const box = document.querySelector<HTMLElement>(".page-viewport")?.getBoundingClientRect();
        if (!a || !box) return false;
        const r = a.getBoundingClientRect();
        return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom;
      });
    for (let i = 0; i < 60 && !(await linkVisible()); i++) {
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(150);
    }
    expect(await linkVisible(), "el enlace nunca quedó a la vista").toBe(true);
    const before = (await page.locator(".page-nav-count").textContent())?.trim();

    await page.locator("a[href$='#fin']").first().evaluate((el) => (el as HTMLElement).click());
    await expect(page.locator(".book-content")).toContainText("Nota final del capítulo 2", { timeout: 8_000 });
    await page.getByRole("button", { name: /Volver a la lectura/ }).click();
    await expect(page.locator(".book-content")).toContainText("ver la nota final", { timeout: 8_000 });
    await expect.poll(linkVisible, { timeout: 8_000 }).toBe(true);
    expect((await page.locator(".page-nav-count").textContent())?.trim()).toBe(before);
  });
});
