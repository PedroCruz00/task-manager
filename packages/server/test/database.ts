import { randomUUID } from "node:crypto";
import pg from "pg";
import { inject } from "vitest";
import { createPool, migrate } from "../src/db.ts";

/** Una base propia por archivo de pruebas: pueden ejecutarse en paralelo sin verse. */
export async function createTestDatabase() {
  const url = new URL(inject("postgresUrl"));
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  url.pathname = `/${name}`;
  await migrate(url.href);
  return { url: url.href, pool: createPool(url.href) };
}
