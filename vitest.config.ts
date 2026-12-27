import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "shared", include: ["packages/shared/test/**/*.test.ts"] } },
      { test: { name: "web", include: ["packages/web/test/**/*.test.ts"] } },
      {
        test: {
          name: "server",
          include: ["packages/server/test/**/*.test.ts"],
          globalSetup: "packages/server/test/global-setup.ts",
        },
      },
    ],
  },
});
