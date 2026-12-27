// Corre la suite y, si algo falla, deja el log COMPLETO en
// artifacts/test-failures/ y resume en la terminal qué archivo y qué prueba
// fallaron.
//
// Existe porque una vez el `gate` falló en una prueba y el nombre se perdió:
// la salida se filtró con un grep y con ella el diagnóstico. Un fallo sin
// nombre cuesta una tarde; un fallo con log cuesta un minuto.
//
// `pnpm test` sigue siendo la vía normal (salida directa, sin archivos). Esto
// es sólo para el cierre de fase (`pnpm gate`).

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Salida de `bun test` (sin color al ir por tubería):
//   «src/x.test.ts:»                              cabecera del archivo
//   «(fail) suite > caso [7.44ms]»                prueba fallida
//   «# Unhandled error between tests»             el archivo no cargó
//   «⊗ src/x.test.ts (worker crashed: SIGKILL)»   worker muerto
const FILE_HEADER = /^(\S+\.(?:test|spec)\.[cm]?[jt]sx?):$/;
const FAIL_LINE = /^\(fail\)\s+(.*?)(?:\s+\[[\d.]+m?s\])?$/;
const CRASH_LINE = /(\S+\.(?:test|spec)\.[cm]?[jt]sx?) \((worker crashed.*)\)$/;
const COUNT_LINE = /^\s*(\d+ (?:pass|fail|errors?))$/;

export function summarizeTestLog(text) {
  const files = new Set();
  const tests = [];
  const counts = [];
  let current = "";

  const failed = (file, detail) => {
    if (file) files.add(file);
    tests.push(file ? `${file} > ${detail}` : detail);
  };

  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const header = line.match(FILE_HEADER);
    if (header) {
      current = header[1];
      continue;
    }
    const fail = line.match(FAIL_LINE);
    const crash = line.match(CRASH_LINE);
    const count = line.match(COUNT_LINE);
    if (fail) failed(current, fail[1]);
    else if (crash) failed(crash[1], crash[2]);
    else if (line.startsWith("# Unhandled error")) failed(current, "error fuera de las pruebas");
    else if (count) counts.push(count[1]);
  }

  return { files: [...files], tests, counts: counts.join(" | ") };
}

// Resumen legible para la terminal (sin ruido cuando todo va bien).
export function formatSummary(summary, logPath) {
  const lines = [];
  if (summary.counts) lines.push(`Tests: ${summary.counts}`);
  if (summary.files.length === 0) {
    lines.push("Sin archivos identificados en el log.");
  } else {
    lines.push(`Archivos con fallos (${summary.files.length}):`);
    for (const f of summary.files) lines.push(`  · ${f}`);
  }
  if (summary.tests.length) {
    lines.push("Pruebas fallidas:");
    for (const t of summary.tests.slice(0, 20)) lines.push(`  · ${t}`);
    if (summary.tests.length > 20) {
      lines.push(`  … y ${summary.tests.length - 20} más (en el log)`);
    }
  }
  if (logPath) lines.push(`Log completo: ${logPath}`);
  return lines.join("\n");
}

function stamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, "-");
}

function main() {
  const child = spawn("pnpm", ["test", ...process.argv.slice(2)], {
    stdio: ["inherit", "pipe", "pipe"],
    env: process.env,
    shell: process.platform === "win32",
      });

  let captured = "";
  const forward = (stream, write) => {
    stream.on("data", (chunk) => {
      const text = chunk.toString();
      captured += text;
      write.write(text);
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);

  child.on("close", (code) => {
    if (code === 0) process.exit(0);

    const summary = summarizeTestLog(captured);
    const dir = join(process.cwd(), "artifacts", "test-failures");
    let logPath = null;
    try {
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${stamp()}.log`);
      writeFileSync(file, captured, "utf8");
      logPath = file;
    } catch {
      // Sin permiso de escritura el resumen sigue siendo útil: se imprime igual.
    }

    process.stderr.write(`\n=== FALLO DE PRUEBAS ===\n${formatSummary(summary, logPath)}\n`);
    process.exit(code ?? 1);
  });
}

// Sólo corre el runner si se invoca como script (importarlo en pruebas no
// lanza la suite).
if (process.argv[1] && process.argv[1].endsWith("test-trace.mjs")) main();
