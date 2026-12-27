import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { CreateBoardRequest, LIMITS } from "@tm/shared";
import Fastify from "fastify";
import { existsSync } from "node:fs";
import { createBoard } from "./boards.ts";
import type { Config } from "./config.ts";
import type { Pool } from "./db.ts";
import { DEMO } from "./demo.ts";
import { Hub } from "./realtime.ts";

export async function buildApp(options: {
  config: Config;
  pool: Pool;
  webRoot?: string;
  heartbeatMs?: number;
}) {
  const { config, pool, webRoot } = options;
  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    trustProxy: (_address, hop) => hop < config.TRUST_PROXY_HOPS,
    bodyLimit: 16 * 1024,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
  });
  await app.register(rateLimit, { global: false });
  await app.register(websocket, { options: { maxPayload: LIMITS.messageBytes } });

  const hub = new Hub(pool, app.log, options.heartbeatMs);
  // Se avisa a los clientes antes de cerrar: reconectan enseguida a la instancia nueva.
  app.addHook("preClose", async () => hub.close());

  /** Comprueba también la base: sin ella esta instancia no puede atender a nadie. */
  app.get("/health", { logLevel: "warn" }, async (_request, reply) => {
    try {
      await pool.query("SELECT 1");
      return { status: "ok" };
    } catch (error) {
      app.log.error(error, "la base de datos no responde");
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  app.post(
    "/api/boards",
    { config: { rateLimit: { max: config.CREATE_BOARD_PER_MINUTE, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = CreateBoardRequest.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: "invalid_request" });
      return reply.code(201).send(await createBoard(pool, body.data.title));
    },
  );

  app.get("/api/demo", async () => DEMO);

  app.get(
    "/ws",
    {
      websocket: true,
      // Una web ajena no debe poder abrir sockets desde el navegador de alguien.
      preValidation: async (request, reply) => {
        const { origin, host } = request.headers;
        if (origin && URL.parse(origin)?.host !== host) {
          await reply.code(403).send({ error: "forbidden_origin" });
        }
      },
    },
    (socket, request) => hub.accept(socket, request.ip),
  );

  if (webRoot && existsSync(webRoot)) {
    await app.register(fastifyStatic, {
      root: webRoot,
      // Los archivos de /assets llevan un hash en el nombre: nunca cambian de contenido.
      setHeaders: (reply, path) => {
        const immutable = path.includes("/assets/");
        reply.header("cache-control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    app.get("/b/:id", (_request, reply) => reply.sendFile("index.html"));
  }

  return { app, hub };
}
