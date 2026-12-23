import { test, expect } from "@playwright/test";
import { withTestSession } from "./helpers/session";

test.beforeEach(async ({ context }) => {
  await withTestSession(context);
});

// React apaga sus eventos desde que prepara un <ViewTransition> hasta que el
// navegador llama a `update()`: un toque o un archivo elegido en ese hueco se
// pierde sin error. Las cargas diferidas del arranque abrían uno con la
// estantería ya a la vista. Aquí el hueco se alarga y se toca dentro de él.
test("un toque al arrancar la estantería no se pierde", async ({ page, context }) => {
  await context.addInitScript(() => {
    const w = window as unknown as { __tapShelf: () => boolean };
    let tapped = false;
    w.__tapShelf = () => {
      const button = [...document.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Leer artículo por enlace"),
      );
      if (button && !tapped) {
        tapped = true;
        button.click();
      }
      return tapped;
    };
    type Update = () => unknown;
    const proto = Document.prototype as unknown as {
      startViewTransition?: (arg: Update | { update: Update }) => unknown;
    };
    const original = proto.startViewTransition;
    if (!original) throw new Error("sin startViewTransition");
    proto.startViewTransition = function (arg) {
      // React pasa un objeto; `startSafeViewTransition`, una función.
      if (typeof arg === "function") return original.call(this, arg);
      const update = async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        w.__tapShelf();
        return arg.update();
      };
      return original.call(this, { ...arg, update });
    };
  });

  // Explora llega con la estantería ya pintada: su aparición es la que abría el hueco.
  await page.route("**/assets/ExploreShelf-*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });

  await page.goto("/");
  await expect(page.getByRole("button", { name: "Leer artículo por enlace" })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(3_500);
  // Sin hueco en el arranque nadie ha tocado todavía: un toque normal.
  expect(await page.evaluate(() => (window as unknown as { __tapShelf: () => boolean }).__tapShelf())).toBe(true);
  await expect(page.getByRole("dialog")).toBeVisible();
});
