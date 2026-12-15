// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TrialSignupNote from "../components/reader/TrialSignupNote";
import { resetPlanEventsForTests } from "../lib/plan-events";
import type { SavedWord } from "../lib/idb";
import { resetTrialSignupNoteForTests, useTrialSignupNote } from "./useTrialSignupNote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const word = (form: string) => ({ key: `es:${form}`, form }) as SavedWord;
let host: HTMLDivElement;
let root: Root;
let api: ReturnType<typeof useTrialSignupNote>;
const beacon = vi.fn((_url: string, _body: string) => true);
const events = () => beacon.mock.calls.map(([, body]) => JSON.parse(body).event as string);
const onSignup = vi.fn();

function Probe({ trial }: { trial: boolean }) {
  const note = useTrialSignupNote(trial);
  // eslint-disable-next-line react-hooks/globals
  api = note;
  return note.form ? h(TrialSignupNote, { form: note.form, onSignup, onDismiss: note.dismiss }) : null;
}
const render = (trial = true) => act(() => root.render(h(Probe, { trial })));
const note = () => host.querySelector(".reader-trial-note");
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === text)!;

beforeEach(() => {
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  beacon.mockClear();
  onSignup.mockClear();
  sessionStorage.clear();
  resetPlanEventsForTests();
  resetTrialSignupNoteForTests();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("aviso de cuenta en la lectura de prueba", () => {
  it("sale con la primera palabra nueva, sin tomar el foco", () => {
    const reading = document.createElement("button");
    document.body.appendChild(reading);
    reading.focus();
    render();
    expect(note()).toBeNull();
    act(() => api.noteSaved(word("perenne"), []));
    expect(note()?.textContent).toContain("«perenne» ya se guardó");
    expect(note()?.getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(reading);
    act(() => api.noteSaved(word("casa"), [word("perenne")]));
    expect(note()?.textContent).toContain("«perenne»");
    expect(events()).toEqual(["app:trial-word-saved", "app:trial-signup-prompt"]);
    reading.remove();
  });

  it("con cuenta no sale ni cuenta nada", () => {
    render(false);
    act(() => api.noteSaved(word("perenne"), []));
    expect(note()).toBeNull();
    expect(events()).toEqual([]);
  });

  it("una palabra que ya estaba guardada no lo dispara", () => {
    render();
    act(() => api.noteSaved(word("perenne"), [word("perenne")]));
    expect(note()).toBeNull();
    expect(events()).toEqual([]);
  });

  it("cerrado no vuelve en la misma sesión, tampoco al remontar el lector", () => {
    render();
    act(() => api.noteSaved(word("perenne"), []));
    act(() => button("Seguir leyendo sin cuenta").click());
    expect(note()).toBeNull();
    expect(onSignup).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    resetTrialSignupNoteForTests(); // recarga: solo queda sessionStorage
    render();
    act(() => api.noteSaved(word("casa"), []));
    expect(note()).toBeNull();
  });

  it("deshacer el guardado lo retira y la siguiente palabra lo trae", () => {
    render();
    act(() => api.noteSaved(word("perenne"), []));
    act(() => api.noteRemoved("es:perenne"));
    expect(note()).toBeNull();
    act(() => api.noteSaved(word("casa"), []));
    expect(note()?.textContent).toContain("«casa»");
  });

  it("«Crear cuenta» cuenta el clic y cierra el libro", () => {
    render();
    act(() => api.noteSaved(word("perenne"), []));
    act(() => button("Crear cuenta").click());
    expect(onSignup).toHaveBeenCalledTimes(1);
    expect(events()).toContain("app:trial-signup-prompt-cta");
    expect(note()).toBeNull();
  });
});
