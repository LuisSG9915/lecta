// Corre la suite con cobertura y exige los umbrales por carpeta de
// coverage-thresholds.json: Bun solo admite un umbral global.
//
//   pnpm test:coverage       comprueba
//   pnpm coverage:ratchet    además sube los umbrales a lo medido (nunca los baja)
//
// Lo demás que reciba pasa a `bun test` (CI: --parallel=2 --retry=1).

import { spawnSync } from "node:child_process";
import { globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const LCOV = "coverage/lcov.info";
const THRESHOLDS = "scripts/coverage-thresholds.json";
const SOURCES = [
  "src/shared/**/*.ts",
  "src/client/lib/**/*.ts",
  "src/worker/**/*.ts",
  "mcp/src/**/*.ts",
];
// Los index.ts son arranques (stdio del MCP y Cloudflare): se prueban a mano.
const EXCLUDED = /\.test\.ts$|\.d\.ts$|^mcp\/src\/index\.ts$|^src\/worker\/index\.ts$/;

/** Líneas y funciones por archivo de un lcov. */
export function parseLcov(text) {
  const files = new Map();
  let file;
  for (const line of text.split("\n")) {
    const at = line.indexOf(":");
    const value = line.slice(at + 1);
    switch (line.slice(0, at)) {
      case "SF":
        file = { linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 };
        files.set(value, file);
        break;
      case "DA":
        file.linesFound += 1;
        if (Number(value.split(",")[1]) > 0) file.linesHit += 1;
        break;
      case "FNF":
        file.functionsFound = Number(value);
        break;
      case "FNH":
        file.functionsHit = Number(value);
        break;
    }
  }
  return files;
}

/** Porcentajes de los archivos cuya ruta empieza por `prefix`, o null si no hay. */
export function measure(files, prefix) {
  const sum = { linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 };
  let count = 0;
  for (const [path, file] of files) {
    if (prefix !== "total" && !path.startsWith(prefix)) continue;
    count += 1;
    for (const key of Object.keys(sum)) sum[key] += file[key];
  }
  if (!count) return null;
  const percent = (hit, found) => (found ? Math.floor((hit / found) * 10_000) / 100 : 100);
  return {
    lines: percent(sum.linesHit, sum.linesFound),
    functions: percent(sum.functionsHit, sum.functionsFound),
  };
}

/** Compara con los umbrales; `raised` son los mismos umbrales, solo hacia arriba. */
export function compare(files, thresholds) {
  const rows = [];
  const failures = [];
  const raised = {};
  for (const [prefix, minimum] of Object.entries(thresholds)) {
    const actual = measure(files, prefix);
    raised[prefix] = { ...minimum };
    if (!actual) {
      failures.push(`${prefix}: ningún archivo coincide`);
      continue;
    }
    rows.push(`${prefix}: líneas ${actual.lines} %, funciones ${actual.functions} %`);
    for (const [metric, min] of Object.entries(minimum)) {
      if (actual[metric] < min) failures.push(`${prefix}: ${metric} ${actual[metric]} % < ${min} %`);
      raised[prefix][metric] = Math.max(min, actual[metric]);
    }
  }
  return { rows, failures, raised };
}

function main() {
  const args = process.argv.slice(2);
  const ratchet = args.includes("--ratchet");
  rmSync(LCOV, { force: true });
  const { status } = spawnSync(
    "bun",
    [
      ...["test", "--parallel=4", "--timeout=15000"],
      ...["--coverage", "--coverage-reporter=lcov", "--coverage-dir=coverage"],
      ...args.filter((arg) => arg !== "--ratchet"),
    ],
    { stdio: "inherit" },
  );
  if (status !== 0) process.exit(status ?? 1);

  const measured = parseLcov(readFileSync(LCOV, "utf8"));
  const files = new Map();
  for (const path of SOURCES.flatMap((pattern) => globSync(pattern))) {
    if (EXCLUDED.test(path)) continue;
    // Un archivo que ninguna prueba carga no sale en el lcov: cuenta como 0 %.
    const linesFound = () => readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).length;
    files.set(
      path,
      measured.get(path) ?? {
        linesFound: linesFound(),
        linesHit: 0,
        functionsFound: 0,
        functionsHit: 0,
      },
    );
    if (!measured.has(path)) console.log(`Sin cargar en ninguna prueba: ${path}`);
  }

  const { rows, failures, raised } = compare(files, JSON.parse(readFileSync(THRESHOLDS, "utf8")));
  console.log(`\nCobertura\n${rows.map((row) => `  ${row}`).join("\n")}`);
  if (failures.length) {
    console.error(`\n✖ Por debajo del umbral:\n${failures.map((f) => `  · ${f}`).join("\n")}`);
    process.exit(1);
  }
  if (ratchet) writeFileSync(THRESHOLDS, `${JSON.stringify(raised, null, 2)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
