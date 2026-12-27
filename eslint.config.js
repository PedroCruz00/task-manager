import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["**/dist/", "**/node_modules/", "playwright-report/", "test-results/"]),
  { files: ["**/*.{ts,tsx}"], extends: [tseslint.configs.strict] },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Una promesa sin esperar puede esconder un fallo, también dentro de una prueba.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-unused-vars": ["error", { varsIgnorePattern: "^_" }],
    },
  },
  { files: ["packages/web/**/*.{ts,tsx}"], extends: [reactHooks.configs.flat.recommended] },
);
