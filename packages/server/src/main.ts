import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";
import { accessFrom, pruneEvents } from "./boards.ts";
import { loadConfig } from "./config.ts";
import { createPool, migrate } from "./db.ts";
import { DEMO, resetDemoIfDue } from "./demo.ts";

const config = loadConfig(process.env);
await migrate(config.DATABASE_URL);

const pool = createPool(config.DATABASE_URL);
const { app, hub } = await buildApp({
  config,
  pool,
  webRoot: fileURLToPath(new URL("../../web/dist", import.meta.url)),
});
// Sin este manejador, perder una conexión inactiva con la base tumbaría el proceso.
pool.on("error", (error) => app.log.error(error, "conexión inactiva perdida"));

async function maintain() {
  try {
    if (await resetDemoIfDue(pool, config.DEMO_RESET_MINUTES)) {
      await hub.refresh(accessFrom(DEMO));
      app.log.info("demo restablecida");
    }
    await pruneEvents(pool);
  } catch (error) {
    app.log.error(error, "mantenimiento fallido");
  }
}
await maintain();
const maintenance = setInterval(() => void maintain(), 60_000);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    app.log.info({ signal }, "cerrando");
    clearInterval(maintenance);
    await app.close();
    await pool.end();
  });
}

await app.listen({ host: config.HOST, port: config.PORT });
