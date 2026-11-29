import { test, expect } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

// La cuenta es obligatoria: sin sesión la app muestra la bienvenida.
test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

const MINIMAL_EPUB_PATH = path.resolve(process.cwd(), "fixtures/minimal.epub");

/**
 * B5: al final del libro, «Fin del libro · Ver colofón» abre el colofón aunque
 * no haya tarjeta de cierre (el último capítulo sin actividad no la muestra)
 * y la impresión se guarda.
 */
test("el final del libro abre el colofón y guarda la impresión", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"][accept*="epub"]').setInputFiles(MINIMAL_EPUB_PATH);
  await expect(page.locator(".book-content")).toContainText("perenne", { timeout: 10_000 });

  await page.getByRole("button", { name: /Siguiente: Capítulo dos/ }).click();
  await page.getByRole("button", { name: "Fin del libro · Ver colofón" }).click();

  const sheet = page.getByRole("dialog", { name: /Colofón/ });
  await expect(sheet).toBeVisible({ timeout: 5_000 });
  await expect(sheet).toContainText("¿Qué idea o sensación quieres recordar de este libro?");
  await sheet.locator("textarea").fill("Un libro breve que me recordó leer despacio.");
  await sheet.getByRole("button", { name: "Guardar impresión" }).click();
  await expect(sheet).toContainText("Guardada en tu cuaderno de este libro.");
  await expect(sheet.getByRole("button", { name: "Guardar impresión" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cerrar" }).click();
  await expect(sheet).toHaveCount(0);
});
