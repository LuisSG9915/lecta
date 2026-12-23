// Deploy a producción con red: `pnpm run deploy`.
//
// Solo sube main limpio, igual a origin/main, con el CI de ese commit en verde
// y `pnpm gate` en verde aquí. El 2026-12-22 se desplegó un merge cuyo CI de
// main acabó en rojo: el del PR estaba en verde y nadie miró el otro.
//
//   pnpm run deploy --dry-run              comprueba todo y no sube
//   pnpm run deploy --emergencia "motivo"  salta rama, commit y CI (GitHub caído,
//                                          producción rota); el gate se corre igual
//
// Para volver a la versión anterior es más rápido `pnpm exec wrangler rollback`.

import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Motivo para no desplegar según las corridas de CI del commit, o null. */
export function ciBlock(runs) {
  // El push siguiente a main cancela la corrida anterior: cancelada no dice nada.
  const [last] = runs
    .filter((run) => run.conclusion !== "cancelled")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!last) return "Este commit no tiene CI en main (no corrió o se canceló).";
  if (last.status !== "completed") return `El CI de este commit no ha terminado: ${last.url}`;
  if (last.conclusion !== "success") return `El CI de este commit está en rojo: ${last.url}`;
  return null;
}

/** Motivos para no desplegar según el estado de git. */
export function treeBlocks({ branch, status, head, remote }) {
  const out = [];
  if (branch !== "main") out.push(`Estás en «${branch || "HEAD suelto"}», no en main.`);
  if (status) out.push(`Hay cambios sin commit:\n${status}`);
  if (head !== remote) out.push("main no es igual a origin/main: falta subir o bajar commits.");
  return out;
}

export function parseArgs(argv) {
  const args = { emergency: null, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--dry-run") args.dryRun = true;
    else if (argv[i] === "--emergencia") {
      const reason = argv[(i += 1)]?.trim();
      if (!reason || reason.startsWith("--"))
        throw new Error('--emergencia pide un motivo: --emergencia "GitHub caído"');
      args.emergency = reason;
    } else throw new Error(`No conozco «${argv[i]}». Opciones: --dry-run, --emergencia "motivo".`);
  }
  return args;
}

const read = (command, args) => execFileSync(command, args, { encoding: "utf8" }).trim();

const readTree = () => ({
  branch: read("git", ["branch", "--show-current"]),
  status: read("git", ["status", "--porcelain"]),
  head: read("git", ["rev-parse", "HEAD"]),
  remote: read("git", ["rev-parse", "origin/main"]),
});

const step = (command, args) => {
  const { status } = spawnSync(command, args, { stdio: "inherit" });
  if (status !== 0) stop([`Falló: ${command} ${args.join(" ")}`]);
};

function stop(reasons) {
  console.error(`\n✖ No se desplegó.\n${reasons.map((reason) => `  · ${reason}`).join("\n")}\n`);
  process.exit(1);
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    return stop([error.message]);
  }

  let before;
  if (args.emergency) {
    before = readTree();
    console.warn(`⚠ Emergencia: ${args.emergency}. Se saltan rama, commit y CI.`);
  } else {
    try {
      read("git", ["fetch", "--quiet", "origin", "main"]);
      before = readTree();
      const reasons = treeBlocks(before);
      if (!reasons.length) {
        const fields = "status,conclusion,createdAt,url";
        const ci = ciBlock(
          JSON.parse(
            read("gh", [
              ...["run", "list", "--workflow", "ci.yml", "--branch", "main"],
              ...["--commit", before.head, "--json", fields],
            ]),
          ),
        );
        if (ci) reasons.push(ci);
      }
      if (reasons.length) return stop(reasons);
    } catch (error) {
      return stop([`No pude comprobar git o el CI: ${error.message}`]);
    }
    console.log(`✔ main limpio en ${before.head.slice(0, 7)}, con CI en verde.`);
  }

  step("pnpm", ["gate"]);

  // El gate tarda minutos: que lo compilado siga siendo lo comprobado.
  const after = readTree();
  if (after.head !== before.head || after.status !== before.status)
    return stop(["El árbol cambió mientras corría el gate."]);

  if (args.dryRun) return console.log("\n✔ Todo listo. Ensayo: no se subió nada.");
  step("pnpm", ["exec", "wrangler", "deploy"]);
  console.log(`\n✔ Desplegado ${before.head.slice(0, 7)}. Falta comprobar lectal.app y anotarlo.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
