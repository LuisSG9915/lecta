import { createAuthClient } from "better-auth/react";
import { magicLinkClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  // Enlace tardío: la app nativa reemplaza window.fetch después de crear el cliente.
  fetchOptions: { customFetchImpl: (...a) => window.fetch(...a) },
  plugins: [magicLinkClient()],
});
