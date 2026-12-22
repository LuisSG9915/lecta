import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * «Probar con un clásico» sin sesión (plan v2, V3): la primera palabra
 * guardada trae la invitación a crear cuenta sin interrumpir la lectura.
 */
const EPUB = readFileSync(path.resolve(process.cwd(), "fixtures/minimal.epub"));

async function openTrial(page: Page) {
  await page.route("**/api/auth/get-session", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "null" }),
  );
  await page.route("**/api/landing-events", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/catalog", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        books: [{ id: "marianela", title: "Marianela", author: "Benito Pérez Galdós", language: "es" }],
      }),
    }),
  );
  await page.route("**/api/catalog/marianela/epub*", (route) =>
    route.fulfill({ status: 200, contentType: "application/epub+zip", body: EPUB }),
  );
  await page.goto("/?probar=marianela");
  await expect(page.locator(".book-content")).toContainText("perenne", { timeout: 15_000 });
  await page.waitForTimeout(600);
}

async function saveWord(page: Page, word: string) {
  const point = await page.evaluate((target) => {
    const walker = document.createTreeWalker(document.querySelector(".book-content")!, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(target);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + target.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    return null;
  }, word);
  expect(point).not.toBeNull();
  // Un toque a menos de 180 ms de un scroll se ignora (`validateTapIntent`), y
  // guardar desplaza la ficha: sin esta espera el segundo toque cae ahí.
  await page.waitForTimeout(250);
  await page.mouse.click(point!.x, point!.y);
  const card = page.locator(".word-unified-card");
  await expect(card).toBeVisible({ timeout: 6_000 });
  await card.locator("button:has-text('Guardar en mi Herbario')").click();
  await expect(card.locator(".word-panel-saved-badge")).toBeVisible({ timeout: 5_000 });
  return card;
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 667 },
]) {
  test(`la invitación no roba el foco ni tapa el dock (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openTrial(page);
    const note = page.locator(".reader-trial-note");
    const card = await saveWord(page, "perenne");
    // Con la ficha abierta espera.
    await expect(note).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(card).not.toBeVisible();
    await expect(note).toContainText("«perenne» ya se guardó");
    expect(await note.evaluate((el) => el.contains(document.activeElement))).toBe(false);
    await expect(page.locator(".dialog-scrim")).toHaveCount(0);

    // Ni un punto del dock queda debajo del aviso.
    const dock = page.locator(".smart-reader-dock").first();
    await expect(dock).toBeVisible();
    const [a, b] = [(await note.boundingBox())!, (await dock.boundingBox())!];
    expect(a.y + a.height).toBeLessThanOrEqual(b.y);
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.x + a.width).toBeLessThanOrEqual(viewport.width);

    // Cerrarla deja seguir leyendo y otra palabra no la repite.
    await note.getByRole("button", { name: "Seguir leyendo sin cuenta" }).click();
    await expect(note).toHaveCount(0);
    await saveWord(page, "casa");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    await expect(note).toHaveCount(0);
    await expect(page.locator(".book-content")).toBeVisible();
  });
}

test("«Crear cuenta» lleva a la bienvenida con el libro anotado", async ({ page }) => {
  await openTrial(page);
  await saveWord(page, "perenne");
  await page.keyboard.press("Escape");
  await page.locator(".reader-trial-note").getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.locator(".welcome")).toContainText("seguir leyendo «Marianela»");
});
