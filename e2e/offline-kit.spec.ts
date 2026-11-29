import { test, expect } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

// La cuenta es obligatoria: sin sesión la app muestra la bienvenida.
test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

const MINIMAL_EPUB_PATH = path.resolve(process.cwd(), "fixtures/minimal.epub");

/**
 * B6: «Preparar para leer sin conexión» se abre desde la estantería y dice,
 * sin descargar nada todavía, qué hay en este dispositivo: libros en curso,
 * diccionario sin red y voz neural (opcional, sin marcar sin consentimiento).
 */
test("la estantería abre la maleta sin conexión", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"][accept*="epub"]').setInputFiles(MINIMAL_EPUB_PATH);
  await expect(page.locator(".book-content")).toContainText("perenne", { timeout: 10_000 });
  await page.goBack();

  await page.getByRole("button", { name: "Preparar para leer sin conexión" }).click();
  const sheet = page.getByRole("dialog", { name: "Preparar para leer sin conexión" });
  await expect(sheet).toBeVisible({ timeout: 5_000 });
  await expect(sheet).toContainText("Tus libros en curso", { timeout: 5_000 });
  await expect(sheet).toContainText("Diccionario sin red");
  const voice = sheet.getByRole("checkbox");
  if (await voice.count()) await expect(voice).not.toBeChecked();
  await sheet.getByRole("button", { name: "Cerrar" }).click();
  await expect(sheet).toHaveCount(0);
});
