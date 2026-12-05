// `cap sync android` + viewport-fit=cover solo en el index.html empaquetado en la app.
// La meta no puede ir en el index.html de la web (cambia env(safe-area-inset-*) en iOS y en
// Chrome edge-to-edge) ni inyectarse en ejecución (SystemBars la lee al cargar la página).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

execFileSync("npx", ["cap", "sync", "android"], { stdio: "inherit" });
const file = "android/app/src/main/assets/public/index.html";
const html = readFileSync(file, "utf8");
if (!html.includes("viewport-fit")) {
  const patched = html.replace(
    /(<meta name="viewport" content="[^"]*)"/,
    '$1, viewport-fit=cover"',
  );
  if (patched === html) throw new Error("No se encontró la meta viewport en " + file);
  writeFileSync(file, patched);
}
