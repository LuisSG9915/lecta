// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Account from "./Account";
import { authClient } from "../lib/auth";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

vi.mock("../lib/auth", () => ({
  authClient: {
    useSession: vi.fn(() => ({ data: null, isPending: false })),
    signIn: { email: vi.fn(), magicLink: vi.fn() },
    signUp: { email: vi.fn() },
    requestPasswordReset: vi.fn(),
    resetPassword: vi.fn(),
    changePassword: vi.fn(),
    deleteUser: vi.fn(),
    signOut: vi.fn(),
  },
}));

let mockUserPlan: { plan: "free" | "lecta_plus"; starterCoat: null; expiresAt: null } | null = null;
vi.mock("../lib/account-plan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/account-plan")>();
  return {
    ...actual,
    useUserPlan: vi.fn(() => mockUserPlan),
  };
});

vi.mock("../lib/idb", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/idb")>();
  return {
    ...actual,
    captureDbScope: vi.fn(() => "lecta"),
    isDbScopeActive: vi.fn(() => true),
    listKnowledge: vi.fn(async () => []),
    listSavedWords: vi.fn(async () => []),
    loadSessionValue: vi.fn(async () => null),
    saveSessionValue: vi.fn(async () => undefined),
  };
});

vi.mock("../lib/ai-pref", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ai-pref")>();
  return {
    ...actual,
    loadUseAi: vi.fn(async () => true),
    saveUseAi: vi.fn(async () => undefined),
  };
});

vi.mock("../lib/reading-events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/reading-events")>();
  return {
    ...actual,
    loadHistoryEnabled: vi.fn(async () => true),
    saveHistoryEnabled: vi.fn(async () => undefined),
  };
});

vi.mock("../lib/game", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/game")>();
  return {
    ...actual,
    loadGameEnabled: vi.fn(async () => true),
    saveGameEnabled: vi.fn(async () => undefined),
    loadCompanionDevicePrefs: vi.fn(async () => null),
    saveCompanionDevicePrefs: vi.fn(async () => undefined),
    readCompanionField: vi.fn(async () => null),
    writeCompanionField: vi.fn(async () => undefined),
  };
});

vi.mock("../lib/offline-dictionary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/offline-dictionary")>();
  return {
    ...actual,
    getDictionaryCacheWordCount: vi.fn(async () => 0),
    emptyDictionaryCache: vi.fn(async () => undefined),
  };
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  mockUserPlan = null;
  vi.mocked(authClient.useSession).mockReturnValue({ data: null, isPending: false } as never);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

const render = (node: Parameters<Root["render"]>[0]) => act(() => root.render(node));
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const row = (view: string) => host.querySelector<HTMLButtonElement>(`#account-row-${view}`);
const openRow = async (view: string) => {
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Volver a Tú']")?.click());
  expect(row(view), `No se encontró la fila «${view}»`).toBeTruthy();
  await act(async () => row(view)!.click());
  await flush();
};
const signedIn = (name = "Ana") =>
  vi.mocked(authClient.useSession).mockReturnValue({
    data: { user: { id: "u_123", email: "lector@lecta.app", name }, session: { id: "s_123" } },
    isPending: false,
  } as never);

describe("Account componente Tú y Login", () => {
  it("sin sesión: la portada invita a entrar y lista los ajustes sin desplegar ninguno", async () => {
    render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
    await flush();

    expect(host.querySelector(".account-page-title")?.textContent).toBe("Tú");
    const accountCard = host.querySelector('section[aria-label="Tu cuenta"]');
    expect(accountCard?.textContent).toContain("Sincronización en la nube");
    expect(accountCard?.querySelector("button")?.textContent).toBe("Iniciar sesión o crear cuenta");
    expect([...host.querySelectorAll(".page-row-text")].map((el) => el.firstChild?.textContent)).toEqual([
      "Lectura y apariencia",
      "Tu Kindle",
      "Tu gato",
      "Diccionarios y uso de IA",
      "Avisos y correos",
      "Cuenta, respaldo y datos",
    ]);
    expect(host.querySelector('[role="switch"], select, input')).toBeNull();
    expect(host.textContent).toContain("Todo queda en este dispositivo.");
  });

  it("cada fila abre su detalle y volver devuelve el foco a ella", async () => {
    render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
    await flush();
    for (const [view, title, content] of [
      ["reading", "Lectura y apariencia", "Lengua materna"],
      ["cat", "Tu gato", "El gato del Herbario"],
      ["ai", "Diccionarios y uso de IA", "Usar IA para definir y corregir"],
      ["emails", "Avisos y correos", "Recibir resumen semanal"],
      ["account", "Cuenta, respaldo y datos", "Copia de tus datos"],
    ]) {
      await openRow(view);
      expect(host.querySelector(".account-page-title")?.textContent).toBe(title);
      expect(host.textContent).toContain(content);
      expect(host.querySelector(".page-rows")).toBeNull();
      await act(async () =>
        host.querySelector<HTMLButtonElement>("button[aria-label='Volver a Tú']")!.click(),
      );
      expect(document.activeElement?.id).toBe(`account-row-${view}`);
    }
  });

  it.each([
    [{ plan: "founder_lifetime" }, "Lecta+ para siempre"],
    [{ plan: "free" }, "Plan Gratis · Ver Lecta+"],
    [{ plan: "lecta_plus", expiresAt: new Date(2027, 2, 14).getTime() }, "Lecta+ hasta el 14 de marzo"],
    [{ plan: "lecta_plus", trialEndsAt: new Date(2027, 2, 14).getTime() }, "Prueba de Lecta+ hasta el 14 de marzo"],
    [
      { plan: "lecta_plus", pastDue: true, expiresAt: new Date(2027, 2, 14).getTime() },
      "Lecta+ · No pudimos renovar tu pago",
    ],
  ])("la cabecera dice el plan en una línea y lleva al Carné: %o", async (plan, line) => {
    mockUserPlan = { starterCoat: null, expiresAt: null, ...plan } as never;
    signedIn();
    render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
    await flush();
    expect(host.querySelector(".account-who")?.textContent).toBe(`Analector@lecta.app${line}`);
    expect(host.querySelector(".reader-card")).toBeNull();
    await openRow("plan");
    expect(host.querySelector(".reader-card")).toBeTruthy();
  });

  it("no repite el correo cuando el nombre es el que inventó el registro", async () => {
    signedIn("lector");
    render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
    await flush();
    expect(host.querySelector(".account-who")?.textContent).toBe("lector@lecta.app");
  });

  it("initialView abre directamente el plan", async () => {
    mockUserPlan = { plan: "free", starterCoat: null, expiresAt: null };
    signedIn();
    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
        initialView: "plan",
      }),
    );
    await flush();
    expect(host.querySelector(".account-page-title")?.textContent).toBe("Tu plan");
    expect(host.querySelector(".reader-card")).toBeTruthy();
  });

  it("el nivel de Cuenta sale del umbral de la evidencia, no de θ guardado en el dispositivo", async () => {
    const idb = await import("../lib/idb");
    vi.mocked(idb.listKnowledge).mockImplementation(async (lang?: string) =>
      lang === "es"
        ? ([{ lemma: "perenne", known: true, source: "calibration", updatedAt: 1 }] as never)
        : [],
    );
    localStorage.setItem(
      "lecta:user_language_profile:v1",
      // θ local muy bajo: si Cuenta lo leyera diría «en desarrollo».
      JSON.stringify({ thetaByLang: { es: -2, en: 0 } }),
    );
    try {
      render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
      await flush();
      await flush();
      await openRow("reading");
      expect(host.textContent).toContain("Nivel estimado: amplio");
    } finally {
      localStorage.removeItem("lecta:user_language_profile:v1");
      vi.mocked(idb.listKnowledge).mockImplementation(async () => []);
    }
  });

  it("pulsar «Iniciar sesión o crear cuenta» abre el diálogo modal con pestañas", async () => {
    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
      }),
    );
    await flush();

    const openBtn = host.querySelector<HTMLButtonElement>(".account-card button");
    expect(openBtn).toBeTruthy();

    await act(async () => openBtn!.click());
    await flush();

    // Modal abierto
    const modal = document.querySelector(".dialog");
    expect(modal).toBeTruthy();
    expect(modal?.getAttribute("aria-label")).toBe("Tu cuenta");

    // Pestañas Iniciar sesión / Crear cuenta
    const tabs = modal?.querySelectorAll(".auth-tab-btn");
    expect(tabs?.length).toBe(3);
    expect(tabs?.[0].textContent).toBe("Iniciar sesión");
    expect(tabs?.[1].textContent).toBe("Crear cuenta");
    expect(tabs?.[2].textContent).toBe("Enlace por correo");
    expect(tabs?.[0].getAttribute("aria-selected")).toBe("true");

    // Formulario de entrar
    expect(modal?.querySelector('input[type="email"]')).toBeTruthy();
    expect(modal?.querySelector('input[type="password"]')).toBeTruthy();
    const submitBtn = modal?.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submitBtn?.textContent).toBe("Entrar");

    // Enlaces auxiliares
    expect(modal?.textContent).toContain("¿Olvidaste tu contraseña?");
  });

  it("permite alternar entre pestañas y modos de acceso en el modal", async () => {
    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
      }),
    );
    await flush();

    await act(async () => {
      host.querySelector<HTMLButtonElement>(".account-card button")!.click();
    });
    await flush();

    const modal = document.querySelector(".dialog")!;

    // Cambiar a Crear cuenta
    const signupTab = modal.querySelectorAll<HTMLButtonElement>(".auth-tab-btn")[1];
    await act(async () => signupTab.click());
    await flush();

    expect(signupTab.getAttribute("aria-selected")).toBe("true");
    expect(modal.querySelector('button[type="submit"]')?.textContent).toBe("Crear cuenta");
    expect(modal.textContent).toContain("Mínimo 8 caracteres");

    // Cambiar a Enlace por correo (magic link)
    const magicTab = modal.querySelectorAll<HTMLButtonElement>(".auth-tab-btn")[2];
    await act(async () => magicTab.click());
    await flush();

    expect(modal.querySelector('button[type="submit"]')?.textContent).toBe("Enviar enlace de acceso");
    // En enlace mágico NO hay campo de contraseña
    expect(modal.querySelector('input[type="password"]')).toBeNull();

    // Volver a contraseña
    const backBtn = modal.querySelectorAll<HTMLButtonElement>(".auth-tab-btn")[0];
    await act(async () => backBtn.click());
    await flush();

    expect(modal.querySelector('button[type="submit"]')?.textContent).toBe("Entrar");
  });

  it("con sesión iniciada muestra correo, sincronización y opciones de cuenta", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({
      data: {
        user: {
          id: "u_123",
          email: "lector@lecta.app",
          name: "Lector",
          createdAt: new Date(),
          updatedAt: new Date(),
          emailVerified: true,
        },
        session: {
          id: "s_123",
          userId: "u_123",
          token: "tok",
          expiresAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      isPending: false,
    } as never);

    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
      }),
    );
    await flush();

    await openRow("account");
      const accountCard = host.querySelector('section[aria-label="Tu cuenta"]');
    expect(accountCard).toBeTruthy();
    expect(accountCard?.querySelector(".account-card-email")?.textContent).toBe("lector@lecta.app");
    expect(accountCard?.textContent).toContain("Cerrar sesión");
    expect(accountCard?.textContent).toContain("Eliminar cuenta");
    expect(accountCard?.textContent).toContain("Empezar de cero");
    expect(accountCard?.textContent).not.toContain("Iniciar sesión o crear cuenta");
  });

  it("la casilla del correo de regreso lee la preferencia y guarda el cambio", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({
      data: {
        user: { id: "u_123", email: "lector@lecta.app", name: "Lector", createdAt: new Date(), updatedAt: new Date(), emailVerified: true },
        session: { id: "s_123", userId: "u_123", token: "tok", expiresAt: new Date(), createdAt: new Date(), updatedAt: new Date() },
      },
      isPending: false,
    } as never);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith("/api/reengage/preferences")) {
        return init?.method === "POST"
          ? new Response(JSON.stringify({ enabled: true }), { status: 200 })
          : new Response(JSON.stringify({ enabled: false }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
      await flush();
      await flush();
      await openRow("emails");
      const toggle = host.querySelector('[role="switch"][aria-label="Recibir el correo de regreso"]');
      expect(toggle).toBeTruthy();
      expect(toggle?.getAttribute("aria-checked")).toBe("false");
      await act(async () => {
        (toggle as HTMLElement).click();
      });
      await flush();
      const post = fetchMock.mock.calls.find(
        ([url, init]) => String(url).startsWith("/api/reengage/preferences") && init?.method === "POST",
      );
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ enabled: true });
      expect(toggle?.getAttribute("aria-checked")).toBe("true");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("con resetToken abre el diálogo directamente en modo Restablecer contraseña", async () => {
    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
        resetToken: "test_token_456",
      }),
    );
    await flush();

    const modal = document.querySelector(".dialog");
    expect(modal).toBeTruthy();
    expect(modal?.querySelector(".sheet-title")?.textContent).toBe("Restablecer contraseña");
    expect(modal?.querySelector('label[for="modal-reset-password"]')?.textContent).toBe("Nueva contraseña");
    expect(modal?.querySelector('button[type="submit"]')?.textContent).toBe("Guardar contraseña");
  });

  it("muestra el bloque de enlace con Kindle y la tarjeta de nivel con un renglón por idioma", async () => {
    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
      }),
    );
    await flush();

    await openRow("kindle");
      // Tarjeta Kindle dedicada con la ruta corta del e-reader
    const kindleCard = host.querySelector(
      'section[aria-label="Tu Kindle y otros lectores de tinta"]',
    );
    expect(kindleCard).toBeTruthy();
    expect(kindleCard?.textContent).toContain("/k");

    await openRow("reading");
      // Tarjeta de Nivel y Calibración: un renglón por idioma con su
    // estado real — sin calibrar ofrece «Calibrar», nunca un
    // porcentaje ni el mensaje viejo de «Aún sin medición».
    const levelCard = host.querySelector(".account-card--level");
    expect(levelCard).toBeTruthy();
    expect(levelCard?.textContent).toContain("Tu nivel y calibración");
    expect(levelCard?.textContent).toContain("Español");
    expect(levelCard?.textContent).toContain("Inglés");
    expect(levelCard?.textContent).toContain("Sin calibrar");
    expect(levelCard?.textContent).not.toContain("Aún sin medición");
    const calibrateBtns = Array.from(levelCard?.querySelectorAll("button") ?? []).filter(
      (b) => b.textContent?.includes("Calibrar"),
    );
    expect(calibrateBtns.length).toBe(2);
  });

  it("renderiza la sección para vincular Kindle por código de 4 letras e input en mayúsculas", async () => {
    // La vinculación del dispositivo solo aparece con sesión iniciada.
    vi.mocked(authClient.useSession).mockReturnValue({
      data: {
        user: {
          id: "u_123",
          email: "lector@lecta.app",
          name: "Lector",
          createdAt: new Date(),
          updatedAt: new Date(),
          emailVerified: true,
        },
        session: {
          id: "s_123",
          userId: "u_123",
          token: "tok",
          expiresAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      isPending: false,
    } as never);

    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
      }),
    );
    await flush();

    await openRow("kindle");
      const connectKindleBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.includes("Conectar mi Kindle"),
    );
    expect(connectKindleBtn).toBeTruthy();

    await act(async () => connectKindleBtn!.click());
    await flush();

    const input = host.querySelector<HTMLInputElement>("#kindle-code-input");
    expect(input).toBeTruthy();
    expect(input?.maxLength).toBe(4);

    const submitBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.includes("Vincular Kindle"),
    );
    expect(submitBtn).toBeTruthy();
  });

  it("oculta la sección de Kindle si featureFlags.kindleSync está desactivado", async () => {
    const { saveFeatureFlags } = await import("../lib/settings");
    saveFeatureFlags({ kindleSync: false });
    try {
      render(
        h(Account, {
          presentation: "page",
          onClose: vi.fn(),
          onOpenCalibration: vi.fn(),
        }),
      );
      await flush();
      expect(row("kindle")).toBeNull();
      expect(row("cat")).toBeTruthy();
      const connectKindleBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => b.textContent?.includes("Conectar mi Kindle"),
      );
      expect(connectKindleBtn).toBeUndefined();
    } finally {
      saveFeatureFlags({ kindleSync: true });
    }
  });

  it("renderiza botón para restaurar respaldo y selector de archivo", async () => {
    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
      }),
    );
    await flush();

    await openRow("account");
      const restoreBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Restaurar respaldo (JSON)"),
    );
    expect(restoreBtn).toBeTruthy();

    const fileInput = host.querySelector<HTMLInputElement>(
      'input[type="file"][accept*=".json"]',
    );
    expect(fileInput).toBeTruthy();
  });

  it("renderiza botones de Centro de diagnóstico y Aviso de Privacidad en Acerca de", async () => {
    render(
      h(Account, {
        presentation: "page",
        onClose: vi.fn(),
        onOpenCalibration: vi.fn(),
      }),
    );
    await flush();

    await openRow("account");
      const diagBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Centro de diagnóstico"),
    );
    expect(diagBtn).toBeTruthy();

    const privacyBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Aviso de Privacidad"),
    );
    expect(privacyBtn).toBeTruthy();

    const termsBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Términos de Uso"),
    );
    expect(termsBtn).toBeTruthy();

    // Con la zona «Series y películas» apagada no se usa Trakt y no se
    // le acredita (docs/designs/2026-11-15-explora-derechos.md, M0).
    expect(host.textContent).not.toContain("Trakt");

    // Abrir modal de diagnóstico
    await act(async () => diagBtn!.click());
    await flush();
    expect(host.querySelector('[aria-label="Acerca de y Diagnóstico"]')).toBeTruthy();
  });

  it("un error al cambiar la contraseña se avisa sin cerrar el detalle ni el formulario", async () => {
    mockUserPlan = { plan: "free", starterCoat: null, expiresAt: null };
    signedIn();
    vi.mocked(authClient.changePassword).mockResolvedValueOnce({
      error: { message: "Invalid password" },
    } as never);

    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/api/auth/list-accounts")) {
        return new Response(JSON.stringify([{ providerId: "credential" }]), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      render(
        h(Account, {
          presentation: "page",
          onClose: vi.fn(),
          onOpenCalibration: vi.fn(),
        }),
      );
      await flush();
      await flush();

      await openRow("account");
      const changeBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Cambiar contraseña"),
      );
      expect(changeBtn).toBeTruthy();
      await act(async () => changeBtn!.click());
      await flush();

      const curInput = host.querySelector<HTMLInputElement>("#current-password");
      const newInput = host.querySelector<HTMLInputElement>("#new-password");
      expect(curInput).toBeTruthy();
      expect(newInput).toBeTruthy();
      await act(async () => {
        curInput!.value = "wrongpass";
        curInput!.dispatchEvent(new Event("input", { bubbles: true }));
        newInput!.value = "newpass123";
        newInput!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const form = host.querySelector("form");
      await act(async () => {
        form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await flush();
      expect(host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
      expect(host.querySelector("#current-password")).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("no monta KindleAppearancePanel mientras userPlan es null (evita flash 402 en Free) y lo monta con Lecta+", async () => {
    vi.mocked(authClient.useSession).mockReturnValue({
      data: {
        user: {
          id: "u_123",
          email: "lector@lecta.app",
          name: "Lector",
          createdAt: new Date(),
          updatedAt: new Date(),
          emailVerified: true,
        },
        session: {
          id: "s_123",
          userId: "u_123",
          token: "tok",
          expiresAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      isPending: false,
    } as never);
    const fetchMock = vi.fn(async (_url: string) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      mockUserPlan = null;
      render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
      await flush();
      await openRow("kindle");
      expect(host.querySelector(".kindle-prefs-controls")).toBeNull();
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes("/api/kindle/prefs")),
      ).toBe(false);

      mockUserPlan = { plan: "lecta_plus", starterCoat: null, expiresAt: null };
      render(h(Account, { presentation: "page", onClose: vi.fn(), onOpenCalibration: vi.fn() }));
      await flush();
      expect(host.querySelector(".kindle-prefs-controls")).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

