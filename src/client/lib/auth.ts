import { isNativeShell } from "../platform";
import { createAuthClient } from "better-auth/react";
import { magicLinkClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  // En la app nativa (https://localhost) la API es remota.
  baseURL: isNativeShell() ? "https://lectal.app" : undefined,
  plugins: [magicLinkClient()],
});
