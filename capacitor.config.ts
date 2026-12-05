import type { CapacitorConfig } from "@capacitor/cli";

// Spike Android: assets empaquetados (opción A), sin server.url remoto.
const config: CapacitorConfig = {
  appId: "app.lectal.lecta",
  appName: "Lecta",
  webDir: "dist/client",
  android: {
    allowMixedContent: false,
  },
};

export default config;
