// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChapterEndCard } from "./ChapterEndCard";
import { saveChapterFollowAnswer } from "../../lib/chapter-follow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../lib/chapter-follow", async (orig) => ({
  ...(await orig<typeof import("../../lib/chapter-follow")>()),
  saveChapterFollowAnswer: vi.fn(async () => undefined),
}));

describe("ChapterEndCard", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const render = (wordCount: number, onFixWords = vi.fn()) => {
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Capítulo 1",
          summaryParts: "2 consultas",
          wordCount,
          onFixWords,
          onOpenNotebook: vi.fn(),
        }),
      );
    });
    return onFixWords;
  };
  const chip = () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Fijar"));

  it("muestra el chip con el conteo y lo dispara al pulsar", () => {
    const onFix = render(3);
    expect(chip()?.textContent).toBe("Fijar 3 palabras (≈25 s)");
    act(() => chip()?.click());
    expect(onFix).toHaveBeenCalledTimes(1);
  });

  it("singular con una palabra", () => {
    render(1);
    expect(chip()?.textContent).toBe("Fijar 1 palabra (≈25 s)");
  });

  it("sin cola no hay chip pero sí el cierre y «Ver Herbario»", () => {
    render(0);
    expect(chip()).toBeUndefined();
    expect(host.textContent).toContain("Cerraste «Capítulo 1» — 2 consultas");
    expect(host.textContent).toContain("Ver Herbario");
    expect(host.textContent).not.toContain("Archivar artículo");
  });

  it("con onArchiveArticle muestra «Archivar artículo» y lo dispara al pulsar", () => {
    const onArchiveArticle = vi.fn();
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Ensayo web",
          summaryParts: "",
          wordCount: 0,
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
          onArchiveArticle,
        }),
      );
    });
    const archiveBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Archivar artículo",
    );
    expect(archiveBtn).toBeTruthy();
    act(() => archiveBtn!.click());
    expect(onArchiveArticle).toHaveBeenCalledTimes(1);
  });

  it("nombra los reencuentros del Herbario (hasta 3 y el resto como «más»)", () => {
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Capítulo 1",
          summaryParts: "",
          wordCount: 2,
          reencounters: ["atisbo", "sesgo", "efímero", "albo"],
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
        }),
      );
    });
    expect(host.textContent).toContain(
      "Leíste sin detenerte 4 palabras de tu Herbario: atisbo, sesgo, efímero y 1 más.",
    );
  });

  it("permite confirmar en 1 toque un reencuentro con «La tengo clara» sin duplicar envío", () => {
    const onConfirmReencounter = vi.fn();
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Capítulo 2",
          summaryParts: "",
          wordCount: 0,
          reencounters: ["atisbo"],
          bookId: "book-1",
          chapterId: "ch-2",
          onConfirmReencounter,
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
        }),
      );
    });
    const clearBtn = host.querySelector<HTMLButtonElement>(".chapter-summary-clear-btn")!;
    expect(clearBtn).toBeTruthy();
    expect(clearBtn.textContent).toContain("La tengo clara");
    act(() => clearBtn.click());
    expect(onConfirmReencounter).toHaveBeenCalledTimes(1);
    expect(onConfirmReencounter).toHaveBeenCalledWith("atisbo");
    expect(clearBtn.disabled).toBe(true);
    expect(clearBtn.textContent).toContain("Anotada");
    act(() => clearBtn.click());
    expect(onConfirmReencounter).toHaveBeenCalledTimes(1);
  });

  it("muestra el pulso de comprensión inline (1 toque) y guarda vía chapter-follow sin modal", () => {
    vi.mocked(saveChapterFollowAnswer).mockClear();
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Capítulo 1",
          summaryParts: "",
          wordCount: 0,
          bookId: "book-1",
          chapterId: "ch-1",
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
        }),
      );
    });
    expect(host.textContent).toContain("¿Cómo llevaste el capítulo?");
    const followBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Seguí el hilo",
    )!;
    expect(followBtn).toBeTruthy();
    act(() => followBtn.click());
    expect(saveChapterFollowAnswer).toHaveBeenCalledWith("book-1", "ch-1", "al-dia");
    expect(host.textContent).toContain("Anotado. Tu recorrido lo muestra como tu propia valoración.");
    expect(document.querySelector(".dialog-scrim")).toBeNull();
  });

  it("sin reencuentros no hay línea", () => {
    render(1);
    expect(host.textContent).not.toContain("Leíste sin detenerte");
    expect(host.textContent).not.toContain("Escuchaste sin detenerte");
  });

  it("muestra palabras del Herbario reconocidas al oído y evita duplicarlas con los reencuentros leídos", () => {
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Capítulo 3",
          summaryParts: "",
          wordCount: 0,
          reencounters: ["atisbo", "sesgo"],
          heardReencounters: ["atisbo", "efímero"],
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
        }),
      );
    });
    expect(host.textContent).toContain(
      "Leíste sin detenerte 1 palabra de tu Herbario: sesgo.",
    );
    expect(host.textContent).toContain(
      "Escuchaste sin detenerte 2 palabras de tu Herbario: atisbo, efímero.",
    );

    // Si todas las de reencounters fueron oídas, solo aparece una línea serena.
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Capítulo 3",
          summaryParts: "",
          wordCount: 0,
          reencounters: ["atisbo"],
          heardReencounters: ["atisbo"],
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
        }),
      );
    });
    expect(host.textContent).not.toContain("Leíste sin detenerte");
    expect(host.textContent).toContain(
      "Escuchaste sin detenerte 1 palabra de tu Herbario: atisbo.",
    );
  });

  it("en el último capítulo ofrece el colofón", () => {
    const onOpenColophon = vi.fn();
    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Epílogo",
          summaryParts: "",
          wordCount: 0,
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
          onOpenColophon,
        }),
      );
    });
    const btn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Ver colofón"),
    );
    act(() => btn?.click());
    expect(onOpenColophon).toHaveBeenCalledTimes(1);
  });

  it("bloque «Una pregunta sobre este capítulo»: plegado por defecto, abre inline y muestra reflexión y cita", async () => {
    const onRequestChapterQuestion = vi.fn(async () => ({
      question: "¿Qué sugiere el silencio de Elena al cerrar el cuaderno?",
      options: [
        {
          label: "Cansancio tras una charla larga",
          reflection: "A veces callar es una forma serena de cerrar el día.",
          anchorQuote: "Elena cerraba el cuaderno sin decir palabra",
        },
        {
          label: "Una decisión tomada en silencio",
          reflection: "El gesto breve puede pesar más que una despedida.",
        },
        {
          label: "Una duda que prefiere guardar",
          reflection: "Dejar algo abierto también acompaña al siguiente capítulo.",
        },
      ],
      source: "ai" as const,
    }));

    act(() => {
      root.render(
        h(ChapterEndCard, {
          label: "Capítulo 4",
          summaryParts: "",
          wordCount: 0,
          bookId: "book-1",
          chapterId: "ch-4",
          onFixWords: vi.fn(),
          onOpenNotebook: vi.fn(),
          onRequestChapterQuestion,
        }),
      );
    });

    // Plegado por defecto: cero red al montar
    expect(onRequestChapterQuestion).not.toHaveBeenCalled();
    const toggleBtn = host.querySelector<HTMLButtonElement>(".chapter-summary-question-toggle")!;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      toggleBtn.click();
    });

    expect(onRequestChapterQuestion).toHaveBeenCalledTimes(1);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("¿Qué sugiere el silencio de Elena al cerrar el cuaderno?");
    expect(document.querySelector(".dialog-scrim")).toBeNull();

    const optBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Cansancio tras una charla larga"),
    )!;
    expect(optBtn).toBeTruthy();
    act(() => optBtn.click());

    expect(host.textContent).toContain("A veces callar es una forma serena de cerrar el día.");
    expect(host.querySelector(".chapter-summary-question-quote")?.textContent).toContain(
      "Elena cerraba el cuaderno sin decir palabra",
    );
  });
});
