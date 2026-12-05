import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "mcp/dist/**",
      ".wrangler/**",
      "artifacts/**",
      // Proyecto Android (Gradle, assets copiados por cap sync) y sondas CDP del spike.
      "android/**",
      "scripts/android-spike/**",
      "coverage/**",
      // Skills de agentes instaladas (código de terceros, no de Lecta).
      ".agents/**",
      ".claude/skills/**",
      ".devin/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    linterOptions: {
      reportUnusedDisableDirectives: "warn",
    },
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      "react-hooks/refs": "error",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
);
