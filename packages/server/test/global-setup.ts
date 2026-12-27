import { execFileSync } from "node:child_process";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    postgresUrl: string;
  }
}

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

async function waitUntilReady(url: string) {
  for (let attempt = 0; ; attempt++) {
    const client = new pg.Client({ connectionString: url });
    try {
      await client.connect();
      await client.end();
      return;
    } catch (error) {
      if (attempt > 100) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

/** En CI la base la pone el flujo de trabajo; en local, un contenedor de usar y tirar. */
export default async function setup(project: TestProject) {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    project.provide("postgresUrl", external);
    return;
  }
  const container = docker(
    ...["run", "--rm", "-d", "-e", "POSTGRES_HOST_AUTH_METHOD=trust"],
    ...["--tmpfs", "/var/lib/postgresql/data", "-p", "127.0.0.1::5432", "postgres:16"],
  );
  const stop = () => void docker("stop", "-t", "1", container);
  try {
    const port = docker("port", container, "5432/tcp").split(":").at(-1);
    const url = `postgres://postgres@127.0.0.1:${port}/postgres`;
    await waitUntilReady(url);
    project.provide("postgresUrl", url);
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}
