import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

// La cuenta es obligatoria: sin sesión la app muestra la bienvenida.
test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

// «Tu cinta: … Ir» del índice dentro de la misma sección (Alma vasca: un solo
// archivo con capítulos por ancla). El salto recarga la sección y la coloca en
// el ancla de la cinta, que debe quedarse ahí aunque el reflujo, las imágenes
// y el cierre del índice corran después. Se reportó como fallo en el móvil,
// pero la cinta estaba justo donde ya se leía (el índice la nombraba con la
// sección, «ALMA VASCA», y parecía apuntar al principio): la prueba deja fijo
// que el salto funciona. `fixtures/hanging.epub`: la sección 1 trae 30
// párrafos «Pnn».
const HANGING_EPUB_PATH = path.resolve(process.cwd(), "fixtures/hanging.epub");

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

/** Token «Pnn» del primer párrafo que cruza el tercio superior de la ventana. */
const viewTopToken = (page: Page) =>
  page.evaluate(() => {
    const horizon = Math.min(window.innerHeight * 0.5, 400);
    for (const el of document.querySelectorAll<HTMLElement>(".book-content p")) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < horizon) return (el.textContent ?? "").trim().slice(0, 3);
    }
    return null;
  });

/** Lleva el párrafo `token` al borde superior de la ventana. */
const scrollToToken = (page: Page, token: string) =>
  page.evaluate((token) => {
    const el = [...document.querySelectorAll<HTMLElement>(".book-content p")].find((p) =>
      (p.textContent ?? "").trim().startsWith(token),
    );
    if (!el) throw new Error(`sin ${token}`);
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 10);
  }, token);

test.describe("Lecta — cinta en la misma sección", () => {
  test.use({ viewport: { width: 360, height: 777 } });

  test("«Ir» de la cinta salta al ancla aunque esté en la sección abierta", async ({ page }) => {
    test.setTimeout(90_000);
    await disableServiceWorker(page);
    await page.goto("/");
    await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(300);
    await page.locator('input[type="file"][accept*="epub"]').setInputFiles(HANGING_EPUB_PATH);
    await expect(page.locator(".book-content")).toContainText("P01 ·", { timeout: 30_000 });
    await expect(page.locator('.reader[data-layout="pages"]')).toHaveCount(0);
    await page.waitForTimeout(1_500);

    // Cinta en P06.
    await scrollToToken(page, "P06");
    await page.waitForTimeout(600);
    expect(await viewTopToken(page)).toBe("P06");
    // La barra se oculta al desplazar: click por DOM.
    await page
      .getByRole("button", { name: "Guardar cinta aquí" })
      .evaluate((el) => (el as HTMLElement).click());
    await expect(page.getByRole("button", { name: "Quitar cinta" })).toHaveCount(1);

    // Bastante más abajo, en la misma sección; el guardado perezoso fija esa
    // posición como la última.
    await scrollToToken(page, "P24");
    await page.waitForTimeout(1_200);
    expect(await viewTopToken(page)).toBe("P24");

    await page
      .getByRole("button", { name: "Índice del libro" })
      .evaluate((el) => (el as HTMLElement).click());
    const ribbon = page.locator(".toc-ribbon");
    await expect(ribbon).toBeVisible();
    await ribbon.getByRole("button", { name: "Ir" }).click();

    // Llega a la cinta y se queda ahí.
    await expect.poll(() => viewTopToken(page), { timeout: 5_000 }).toBe("P06");
    await page.waitForTimeout(1_500);
    expect(await viewTopToken(page)).toBe("P06");
    await expect(page.getByRole("button", { name: /Volver a donde estaba/ })).toBeVisible();
  });
});
