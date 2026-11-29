// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useReaderPositionSync } from "./useReaderPositionSync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useReaderPositionSync", () => {
  it("un salto a una cita busca su texto y lo anuncia como cita", () => {
    const navigate = vi.fn(() => Promise.resolve());
    const onStatus = vi.fn();
    function Probe() {
      useReaderPositionSync({
        resumeRequest: {
          key: 7,
          sectionIndex: 3,
          snippet: "En un lugar de la Mancha",
          reason: "quote",
        },
        positionSyncVersion: 0,
        state: "ready",
        bookHash: "abc",
        navigate,
        capturePosition: () => null,
        captureDbScope: () => ({}) as never,
        onStatus,
        sectionIndexRef: { current: 0 },
      } as Parameters<typeof useReaderPositionSync>[0]);
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(h(Probe)));
    expect(navigate).toHaveBeenCalledWith("resume", {
      index: 3,
      restore: {
        ratio: undefined,
        anchor: undefined,
        anchorOffset: undefined,
        snippet: "En un lugar de la Mancha",
      },
    });
    expect(onStatus).toHaveBeenCalledWith("Abriendo tu cita…");
    act(() => root.unmount());
  });
});
