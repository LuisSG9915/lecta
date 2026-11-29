import { test, expect } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

// La cuenta es obligatoria: sin sesión la app muestra la bienvenida.
test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

const MINIMAL_EPUB_PATH = path.resolve(process.cwd(), "fixtures/minimal.epub");

/**
 * A7: «Personajes (hasta aquí)» se abre desde el Índice, reúne el elenco
 * leyendo solo hasta el capítulo actual y lo dice («Sin spoilers»). El EPUB
 * mínimo nombra a «Luis» una sola vez: no basta para el elenco.
 */
test("el Índice abre el elenco sin spoilers", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"][accept*="epub"]').setInputFiles(MINIMAL_EPUB_PATH);
  await expect(page.locator(".book-content")).toContainText("perenne", { timeout: 10_000 });

  await page.locator("button[aria-label='Índice del libro']").click();
  await page.getByRole("button", { name: "Personajes (hasta aquí)" }).click();

  const sheet = page.getByRole("dialog", { name: "Personajes hasta aquí" });
  await expect(sheet).toBeVisible({ timeout: 5_000 });
  await expect(sheet).toContainText("Sin spoilers");
  await expect(sheet).toContainText("Todavía no aparecen personajes que se repitan.", {
    timeout: 5_000,
  });
  await sheet.getByRole("button", { name: "Cerrar" }).click();
  await expect(sheet).toHaveCount(0);
});
