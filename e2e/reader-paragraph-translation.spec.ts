import { test, expect, type Page } from "@playwright/test";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { withTestSession } from "./helpers/session";

// «Traducción al español por párrafo» (menú Aa): con el interruptor activo y
// un libro en inglés, el control «ES» de cada párrafo pide su traducción una
// sola vez (API simulada) y la pinta debajo, fuera del texto del párrafo. En
// páginas no repagina en bucle ni mueve la página leída.

test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

const SENTENCES = [
  "The old house stood at the end of the road, quiet under the winter sky.",
  "Nobody remembered who had planted the garden, but the roses still came back every spring.",
  "Children walked past it on their way to school and wondered about the lights in the attic.",
  "In the evenings the wind carried the smell of rain and wet stone through the open window.",
];

async function englishEpub(): Promise<Buffer> {
  const paragraphs = Array.from({ length: 40 }, (_, i) => {
    const body = Array.from({ length: 2 + (i % 3) }, (_, j) => SENTENCES[(i + j) % SENTENCES.length]).join(" ");
    return `<p>E${String(i + 1).padStart(2, "0")} · ${body}</p>`;
  }).join("\n");
  const chapter = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>Chapter 1</title></head>
<body><h1>Chapter 1</h1>
${paragraphs}
</body></html>`;
  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter 1</a></li></ol></nav></body></html>`;
  const opf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="id" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">lecta-english-fixture</dc:identifier>
<dc:title>English test book</dc:title>
<dc:language>en</dc:language>
<dc:creator>Lecta Team</dc:creator>
</metadata>
<manifest>
<item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
</manifest>
<spine><itemref idref="ch1"/></spine>
</package>`;
  const container = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const writer = new ZipWriter(new BlobWriter("application/epub+zip"));
  await writer.add("mimetype", new TextReader("application/epub+zip"), { level: 0 });
  await writer.add("META-INF/container.xml", new TextReader(container));
  await writer.add("OEBPS/ch1.xhtml", new TextReader(chapter));
  await writer.add("OEBPS/nav.xhtml", new TextReader(nav));
  await writer.add("OEBPS/package.opf", new TextReader(opf));
  const blob = await writer.close();
  return Buffer.from(await blob.arrayBuffer());
}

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

test.describe("Lecta — traducción por párrafo", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("el control traduce su párrafo una vez y en páginas no mueve la lectura", async ({ page }) => {
    test.setTimeout(90_000);
    await disableServiceWorker(page);
    await page.addInitScript(() => {
      localStorage.setItem("lecta:reader", JSON.stringify({ bilingueEnabled: true }));
    });
    let translateCalls = 0;
    await page.route("**/api/ai/translate", async (route) => {
      translateCalls += 1;
      const body = JSON.parse(route.request().postData() || "{}") as { text?: string };
      const token = /^E\d+/.exec(body.text ?? "")?.[0] ?? "?";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ translation: `${token} · La vieja casa seguía al final del camino.` }),
      });
    });

    await page.goto("/");
    await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(300);
    await page.locator('input[type="file"][accept*="epub"]').setInputFiles({
      name: "english.epub",
      mimeType: "application/epub+zip",
      buffer: await englishEpub(),
    });
    await expect(page.locator(".book-content")).toContainText("E01 ·", { timeout: 30_000 });

    // Scroll: cada párrafo lleva su control y el texto del párrafo no cambia.
    const firstButton = page.locator(".book-content p .paragraph-translate-btn").first();
    await expect(firstButton).toBeVisible({ timeout: 10_000 });
    const p1 = page.locator(".book-content p", { hasText: "E01 ·" });
    const before = await p1.evaluate((el) => el.textContent);
    // La primera vez pregunta antes de enviar nada a la IA; la respuesta se recuerda.
    await firstButton.click();
    const consent = page.getByRole("dialog", { name: "Usar inteligencia artificial" });
    await expect(consent).toBeVisible();
    expect(translateCalls).toBe(0);
    if (process.env.SHOT) await page.waitForTimeout(500).then(() => page.screenshot({ path: process.env.SHOT }));
    await consent.getByRole("button", { name: "Usar IA", exact: true }).click();
    await expect(consent).toHaveCount(0);
    const slot = page.locator(".book-content .paragraph-translation").first();
    await expect(slot).toHaveText("E01 · La vieja casa seguía al final del camino.");
    expect(await p1.evaluate((el) => el.textContent)).toBe(before);
    // Plegar y volver a abrir: sale de la caché, sin otra petición.
    await firstButton.click();
    await expect(page.locator(".book-content .paragraph-translation")).toHaveCount(0);
    await firstButton.click();
    await expect(slot).toBeVisible();
    expect(translateCalls).toBe(1);

    // Páginas: traducir un párrafo de la página leída no la cambia ni repagina en bucle.
    await page
      .getByRole("button", { name: "Apariencia y ayudas" })
      .evaluate((el) => (el as HTMLElement).click());
    await page.getByRole("button", { name: "Por páginas", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator('.reader[data-layout="pages"]')).toHaveCount(1);
    await expect(page.locator(".page-nav-count")).toHaveText(/\d+ \/ \d+/, { timeout: 10_000 });
    // El foco quedó en el control «ES»: las flechas sobre un botón no pasan página.
    await page.waitForTimeout(800);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".page-nav-count")).toHaveText(/\b2 \/ \d+$/, { timeout: 5_000 });
    await page.waitForTimeout(500);
    const countBefore = (await page.locator(".page-nav-count").textContent())?.trim();

    const target = await page.evaluate(() => {
      const viewport = document.querySelector<HTMLElement>(".page-viewport")!.getBoundingClientRect();
      for (const btn of document.querySelectorAll<HTMLElement>(".book-content p .paragraph-translate-btn")) {
        const r = btn.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        if (x > viewport.left && x < viewport.right && y > viewport.top && y < viewport.bottom - 40) {
          if (btn.getAttribute("aria-expanded") === "true") continue;
          return { x, y };
        }
      }
      return null;
    });
    expect(target, "ningún control visible en la página").not.toBeNull();
    await page.mouse.click(target!.x, target!.y);
    await expect(page.locator(".book-content .paragraph-translation")).toHaveCount(2);

    const samples = await page.evaluate(async () => {
      const out: string[] = [];
      for (let i = 0; i < 20; i++) {
        out.push(document.querySelector(".page-nav-count")?.textContent?.trim() ?? "");
        await new Promise((r) => setTimeout(r, 100));
      }
      return out;
    });
    expect(new Set(samples).size, `el recuento cambió: ${samples.join(", ")}`).toBe(1);
    // La página leída es la misma (el total puede crecer una vez).
    const pageOf = (s?: string) => /(\d+)\s*\/\s*\d+\s*$/.exec(s ?? "")?.[1];
    expect(pageOf(samples[0])).toBe(pageOf(countBefore));
    expect(translateCalls).toBe(2);
  });
});
