// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanionContextValue } from "../components/CompanionProvider";
import { useReaderCompanion, type UseReaderCompanionParams } from "./useReaderCompanion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lib/reader-presence", () => ({
  useReaderPresence: () => ({
    visible: false,
    greeting: null,
    greet: vi.fn(),
    suppressed: false,
    setSuppressed: vi.fn(),
    activity: vi.fn(),
    idle: false,
    react: vi.fn(),
  }),
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Probe(props: UseReaderCompanionParams) {
  useReaderCompanion(props);
  return null;
}

const params = (over: Partial<UseReaderCompanionParams>): UseReaderCompanionParams => ({
  companion: { setCelebrationBlocked: vi.fn() } as unknown as CompanionContextValue,
  catEnabled: true,
  presenceMode: "full" as CompanionContextValue["presence"],
  state: "ready",
  presenceOverlay: false,
  docHidden: false,
  stallBubble: null,
  onStallBubbleClick: vi.fn(),
  focusTrackerRef: { current: null },
  ...over,
});

describe("useReaderCompanion", () => {
  it("en Retiro bloquea las tarjetas de logro; fuera de Retiro no", () => {
    const blocked = vi.fn();
    const companion = { setCelebrationBlocked: blocked } as unknown as CompanionContextValue;
    act(() => root.render(h(Probe, params({ companion }))));
    expect(blocked).toHaveBeenLastCalledWith(false);
    act(() => root.render(h(Probe, params({ companion, isDeepReading: true }))));
    expect(blocked).toHaveBeenLastCalledWith(true);
  });
});
