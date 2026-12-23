import { describe, expect, it } from "vitest";
import { ciBlock, parseArgs, treeBlocks } from "./deploy.mjs";

const run = (over = {}) => ({
  status: "completed",
  conclusion: "success",
  createdAt: "2026-12-22T10:00:00Z",
  url: "https://ci/1",
  ...over,
});

describe("ciBlock", () => {
  it("deja pasar un commit con CI en verde", () => {
    expect(ciBlock([run()])).toBeNull();
  });

  it("frena un CI en rojo y enlaza la corrida", () => {
    expect(ciBlock([run({ conclusion: "failure" })])).toMatch(/rojo.*https:\/\/ci\/1/s);
  });

  it("frena si aún corre o no hay corrida", () => {
    expect(ciBlock([run({ status: "in_progress", conclusion: "" })])).toMatch(/no ha terminado/);
    expect(ciBlock([run({ status: "queued", conclusion: "" })])).toMatch(/no ha terminado/);
    expect(ciBlock([])).toMatch(/no tiene CI/);
  });

  it("manda la corrida más reciente, vengan en el orden que vengan", () => {
    const red = run({ conclusion: "failure" });
    const later = run({ createdAt: "2026-12-22T11:00:00Z" });
    expect(ciBlock([red, later])).toBeNull();
    expect(ciBlock([later, red])).toBeNull();
    expect(ciBlock([run(), { ...red, createdAt: "2026-12-22T11:00:00Z" }])).toMatch(/rojo/);
  });

  it("una corrida cancelada no cuenta: ni aprueba ni tapa a otra", () => {
    const cancelled = run({ conclusion: "cancelled", createdAt: "2026-12-22T11:00:00Z" });
    expect(ciBlock([cancelled])).toMatch(/no tiene CI/);
    expect(ciBlock([run(), cancelled])).toBeNull();
  });
});

describe("treeBlocks", () => {
  const clean = { branch: "main", status: "", head: "abc", remote: "abc" };

  it("deja pasar main limpio e igual al remoto", () => {
    expect(treeBlocks(clean)).toEqual([]);
  });

  it("frena otra rama, cambios sin commit y main distinto de origin", () => {
    expect(treeBlocks({ ...clean, branch: "fix/x" })[0]).toMatch(/fix\/x/);
    expect(treeBlocks({ ...clean, status: " M src/a.ts" })[0]).toMatch(/sin commit/);
    expect(treeBlocks({ ...clean, remote: "def" })[0]).toMatch(/origin\/main/);
  });
});

describe("parseArgs", () => {
  it("sin argumentos es un deploy normal", () => {
    expect(parseArgs([])).toEqual({ emergency: null, dryRun: false });
  });

  it("--dry-run comprueba sin subir", () => {
    expect(parseArgs(["--dry-run"]).dryRun).toBe(true);
  });

  it("la emergencia exige un motivo", () => {
    expect(parseArgs(["--emergencia", "GitHub caído"]).emergency).toBe("GitHub caído");
    expect(() => parseArgs(["--emergencia"])).toThrow(/motivo/);
    expect(() => parseArgs(["--emergencia", "--dry-run"])).toThrow(/motivo/);
  });

  it("rechaza lo que no conoce, para que un error de tecleo no despliegue", () => {
    expect(() => parseArgs(["--dryrun"])).toThrow(/--dryrun/);
  });
});
