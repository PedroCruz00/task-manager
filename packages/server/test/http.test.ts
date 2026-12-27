import { BoardLink } from "@tm/shared";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createPool } from "../src/db.ts";
import { createTestDatabase } from "./database.ts";

let app: Awaited<ReturnType<typeof buildApp>>["app"];
let db: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  db = await createTestDatabase();
  const config = loadConfig({
    DATABASE_URL: db.url,
    LOG_LEVEL: "silent",
    CREATE_BOARD_PER_MINUTE: "3",
  });
  ({ app } = await buildApp({ config, pool: db.pool }));
});
afterAll(async () => {
  await app.close();
  await db.pool.end();
});

it("crea un tablero, valida la entrada y limita la frecuencia", async () => {
  const post = (payload: unknown) =>
    app.inject({ method: "POST", url: "/api/boards", payload: payload as object });
  const created = await post({ title: "Nuevo" });
  expect(created.statusCode).toBe(201);
  expect(BoardLink.safeParse(created.json()).success).toBe(true);
  expect((await post({ title: "   " })).statusCode).toBe(400);
  expect((await post({ title: "con nulo \u0000" })).statusCode).toBe(201);
  expect((await post({ title: "Una de más" })).statusCode).toBe(429);
});

it("/health refleja el estado de la base", async () => {
  expect((await app.inject("/health")).statusCode).toBe(200);
  const deadPool = createPool("postgres://nadie@127.0.0.1:1/nada");
  const config = loadConfig({ DATABASE_URL: "x", LOG_LEVEL: "silent" });
  const { app: broken } = await buildApp({ config, pool: deadPool });
  expect((await broken.inject("/health")).statusCode).toBe(503);
  await broken.close();
});

it("un error de configuración no revela la contraseña", () => {
  const env = { DATABASE_URL: "postgres://u:clave@h/db", PORT: "abc" };
  expect(() => loadConfig(env)).toThrow(/PORT/);
  expect(() => loadConfig(env)).not.toThrow(/clave/);
});
