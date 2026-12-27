import { runner } from "node-pg-migrate";
import { fileURLToPath } from "node:url";
import pg from "pg";

export type Pool = pg.Pool;
export type Client = pg.PoolClient;

export const createPool = (connectionString: string) =>
  new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5_000,
    // Una consulta atascada retendría el cerrojo del tablero: mejor que falle.
    statement_timeout: 5_000,
  });

export async function transaction<T>(pool: Pool, work: (client: Client) => Promise<T>) {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch((e: Error) => (broken = e));
    throw error;
  } finally {
    // Si ni el ROLLBACK funcionó, la conexión se descarta en lugar de volver al pool.
    client.release(broken);
  }
}

/** node-pg-migrate toma un advisory lock: dos instancias a la vez no se pisan. */
export async function migrate(databaseUrl: string) {
  await runner({
    databaseUrl,
    dir: fileURLToPath(new URL("../migrations", import.meta.url)),
    direction: "up",
    migrationsTable: "migrations",
    log: () => undefined,
  });
}
