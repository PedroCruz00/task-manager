import { build } from "esbuild";

// Se empaqueta nuestro código (incluido @tm/shared); las dependencias quedan fuera.
await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  packages: "external",
  alias: { "@tm/shared": "../shared/src/index.ts" },
});
