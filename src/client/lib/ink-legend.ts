// Leyenda de las tres tintas: qué significa cada color para el lector
// («Salvia · Idea»). Vive en este dispositivo (localStorage); sin leyenda
// guardada valen los nombres por defecto.

import type { PassageTone } from "./annotations";

export type InkLegend = Record<PassageTone, string>;

export const INK_TONES: { id: PassageTone; color: string }[] = [
  { id: "amber", color: "Ámbar" },
  { id: "salvia", color: "Salvia" },
  { id: "dario", color: "Azul Darío" },
];

export const DEFAULT_INK_LEGEND: InkLegend = {
  amber: "Pasaje",
  salvia: "Idea",
  dario: "Referencia",
};

const KEY = "lecta:ink-legend:v1";
const MAX = 24;

export function loadInkLegend(): InkLegend {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<InkLegend>) : {};
    const out = { ...DEFAULT_INK_LEGEND };
    for (const { id } of INK_TONES) {
      const name = typeof parsed[id] === "string" ? parsed[id]!.trim().slice(0, MAX) : "";
      if (name) out[id] = name;
    }
    return out;
  } catch {
    return { ...DEFAULT_INK_LEGEND };
  }
}

export function saveInkLegend(legend: InkLegend): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(legend));
  } catch {
    // almacenamiento bloqueado: queda solo en memoria
  }
}

const colorOf = (tone: PassageTone) => INK_TONES.find((t) => t.id === tone)?.color ?? "Ámbar";

/** «Salvia · Idea» */
export function inkLabel(tone: PassageTone, legend: InkLegend = DEFAULT_INK_LEGEND): string {
  return `${colorOf(tone)} · ${legend[tone]}`;
}

/** Etiqueta para Obsidian/Notion: «#salvia-idea». */
export function inkTag(tone: PassageTone, legend: InkLegend = DEFAULT_INK_LEGEND): string {
  const slug = (text: string) =>
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  return `#${slug(tone)}-${slug(legend[tone]) || "tinta"}`;
}
