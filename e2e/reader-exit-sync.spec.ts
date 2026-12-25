import { test, expect } from "@playwright/test";
import path from "node:path";
import { withTestSession } from "./helpers/session";

/** Salir de la app sin cerrar el libro sube el punto de lectura a la cuenta. */
test("ocultar la app envía la posición si el lector se movió", async ({ page, context }) => {
  await withTestSession(context);
  const sent: Array<{ anchor?: string; sectionIndex: number }> = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes("/api/positions"))
      sent.push(...request.postDataJSON().positions);
  });
  await page.goto("/");
  await page
    .locator('input[type="file"][accept*="epub"]')
    .setInputFiles(path.resolve(process.cwd(), "fixtures/scroll.epub"));
  await expect(page.locator(".book-content")).toContainText("P05", { timeout: 15_000 });
  await page.waitForTimeout(3_000);

  const hide = () =>
    page.evaluate(() => {
      const set = (hidden: boolean) => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => (hidden ? "hidden" : "visible"),
        });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
        document.dispatchEvent(new Event("visibilitychange"));
      };
      set(true);
      set(false);
    });

  await page.evaluate(() => window.scrollTo(0, 1_400));
  await page.waitForTimeout(800);
  const before = sent.length;
  await hide();
  await expect.poll(() => sent.length).toBeGreaterThan(before);
  expect(sent.at(-1)?.anchor).toBeTruthy();

  // Volver a ocultarla sin moverse no reenvía el mismo punto como si fuera nuevo.
  await page.waitForTimeout(500);
  const after = sent.length;
  await hide();
  await page.waitForTimeout(800);
  expect(sent.length).toBe(after);
});
