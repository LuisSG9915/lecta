import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { TEST_DB_NAME, withTestSession } from "./helpers/session";

/**
 * Plan v2, V4: «Escuchar» y «Repasar» a un toque desde la estantería.
 * La voz se sustituye por un registro de lo que se pidió decir: lo que importa
 * es que arranque en el punto de lectura y no al inicio del capítulo.
 */
const SCROLL_EPUB = path.resolve(process.cwd(), "fixtures/scroll.epub");
const BOOK_TITLE = "Libro largo de prueba";
const TARGET = "P05";

test.beforeEach(async ({ context }) => {
  await withTestSession(context);
  await context.addInitScript(() => {
    const sw = navigator.serviceWorker;
    if (sw) {
      Object.defineProperty(sw, "register", {
        configurable: true,
        value: async () => ({ update: async () => {}, addEventListener() {}, removeEventListener() {} }),
      });
    }
    const spoken: string[] = [];
    (window as unknown as { __spoken: string[] }).__spoken = spoken;
    const synth = window.speechSynthesis;
    Object.defineProperty(synth, "speak", {
      configurable: true,
      value: (u: SpeechSynthesisUtterance) => {
        if (!u.text.trim()) return;
        spoken.push(u.text);
        setTimeout(() => u.onstart?.(new Event("start") as SpeechSynthesisEvent), 20);
      },
    });
    Object.defineProperty(synth, "cancel", { configurable: true, value: () => {} });
  });
});

const spoken = (page: Page) =>
  page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);

async function importBook(page: Page) {
  await page.goto("/");
  await expect(page.locator(".shelf-main")).toBeVisible({ timeout: 15_000 });
  await page.locator('input[type="file"][accept*="epub"]').setInputFiles(SCROLL_EPUB);
  await expect(page.locator(".book-content")).toContainText("P01 ·", { timeout: 30_000 });
  await page.waitForTimeout(800);
}

/** Deja la lectura en el párrafo largo y espera el guardado perezoso. */
async function readToTarget(page: Page) {
  await page.evaluate((token) => {
    const el = [...document.querySelectorAll<HTMLElement>(".book-content p")].find((p) =>
      (p.textContent ?? "").trim().startsWith(token),
    )!;
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + 20);
  }, TARGET);
  await page.waitForTimeout(1_500);
}

const listenFromCard = async (page: Page) => {
  await page.goto("/");
  await page.getByRole("button", { name: `Escuchar ${BOOK_TITLE}` }).click();
  await expect.poll(async () => (await spoken(page)).length, { timeout: 20_000 }).toBeGreaterThan(0);
  return (await spoken(page))[0];
};

for (const layout of ["scroll", "pages"] as const) {
  test(`«Escuchar» arranca donde quedó la lectura (${layout})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await importBook(page);
    await readToTarget(page);
    if (layout === "pages") {
      await page
        .getByRole("button", { name: "Apariencia y ayudas" })
        .evaluate((el) => (el as HTMLElement).click());
      await page.getByRole("button", { name: "Por páginas", exact: true }).click();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(1_500);
    }
    const first = await listenFromCard(page);
    await expect(page.locator('.reader[data-layout="pages"]')).toHaveCount(layout === "pages" ? 1 : 0);
    expect(first.startsWith(TARGET), `empezó en «${first.slice(0, 40)}»`).toBe(true);
    // Un solo toque: sin aviso previo que aceptar; el lector lo cuenta después.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("no envía el texto de tu libro")).toBeVisible();
    // Con la voz en marcha el reproductor se ve, para poder pausarla.
    await page.waitForTimeout(1_200);
    await expect(page.locator(".reader").getByRole("button", { name: /^Pausar/ })).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath(`escuchar-${layout}.png`) });
  });
}

// Con la primera frase en un solo renglón y la barra superior ya a la vista,
// la frase queda debajo de la barra: sigue siendo el punto de lectura (falló
// en CI, donde la letra es más angosta).
test("«Escuchar» no se salta la frase que tapa la barra superior", async ({ page, context }) => {
  await context.addInitScript(() =>
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent =
        ".book-content p{letter-spacing:-3px !important}.reader-bar{transform:none !important}";
      document.head.append(style);
    }),
  );
  await importBook(page);
  await readToTarget(page);
  expect((await listenFromCard(page)).startsWith(TARGET)).toBe(true);
});

test("«Escuchar» tras más de 48 h no queda tapado por la pantalla de regreso", async ({ page }) => {
  await importBook(page);
  await readToTarget(page);
  await page.goto("/");
  await expect(page.locator(".shelf-main")).toBeVisible();
  await page.evaluate(
    (name) =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          const tx = req.result.transaction("positions", "readwrite");
          const store = tx.objectStore("positions");
          store.getAll().onsuccess = (e) => {
            for (const row of (e.target as IDBRequest).result)
              store.put({ ...row, updatedAt: Date.now() - 60 * 3_600_000 });
          };
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
        };
      }),
    TEST_DB_NAME,
  );
  expect((await listenFromCard(page)).startsWith(TARGET)).toBe(true);
  await page.waitForTimeout(800);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("«Repasar» abre la sesión con la primera tarjeta", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await importBook(page);
  await page.goto("/");
  await expect(page.locator(".shelf-main")).toBeVisible();
  await page.evaluate(
    (name) =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          const tx = req.result.transaction("savedWords", "readwrite");
          const past = new Date(Date.now() - 86_400_000).toISOString();
          for (const [form, meaning] of [["brisa", "viento suave"], ["cedro", "árbol"]]) {
            tx.objectStore("savedWords").put({
              key: `es:${form}`, language: "es", form, lemma: form, meaning,
              context: `Vimos ${form} al pasar.`, savedAt: Date.now(), updatedAt: Date.now(),
              card: { due: past, stability: 5, difficulty: 5, elapsed_days: 1, scheduled_days: 1, reps: 2, lapses: 0, learning_steps: 0, state: 2, last_review: past },
            });
          }
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
        };
      }),
    TEST_DB_NAME,
  );
  await page.goto("/");
  const listen = page.getByRole("button", { name: `Escuchar ${BOOK_TITLE}` });
  await expect(page.locator(".shelf-hero")).toBeVisible();
  const box = await listen.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: test.info().outputPath("estanteria.png"), fullPage: true });
  await page.getByRole("button", { name: /2 palabras para repasar/ }).click();
  await expect(page.locator(".nb-practice")).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: test.info().outputPath("repasar.png") });
});

test("sin vencidas, «Aprender» abre la ficha de las palabras pendientes", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await importBook(page);
  await page.goto("/");
  await expect(page.locator(".shelf-main")).toBeVisible();
  await page.evaluate(
    (name) =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          const tx = req.result.transaction("savedWords", "readwrite");
          for (let i = 1; i <= 7; i++) {
            tx.objectStore("savedWords").put({
              key: `es:palabra${i}`, language: "es", form: `palabra${i}`, lemma: `palabra${i}`,
              meaning: `significado ${i}`, savedAt: Date.now(), updatedAt: Date.now(),
            });
          }
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
        };
      }),
    TEST_DB_NAME,
  );
  await page.goto("/");
  const learn = page.getByRole("button", { name: "5 palabras por aprender" });
  await learn.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("aprender-estanteria.png") });
  await learn.click();
  await expect(page.getByRole("button", { name: "Mostrar significado" })).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: test.info().outputPath("aprender.png") });
  await expect(page.getByText("No hay palabras por repasar ahora.")).toHaveCount(0);
});
