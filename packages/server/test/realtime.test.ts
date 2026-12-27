import {
  applyChange,
  type Board,
  type BoardLink,
  type ClientMessage,
  CLOSE,
  columnsOf,
  type Op,
  type ServerMessage,
} from "@tm/shared";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../src/app.ts";
import { accessFrom, createBoard, executeOp, sync } from "../src/boards.ts";
import { loadConfig } from "../src/config.ts";
import { TokenBucket } from "../src/token-bucket.ts";
import { createTestDatabase } from "./database.ts";

let app: Awaited<ReturnType<typeof buildApp>>["app"];
let db: Awaited<ReturnType<typeof createTestDatabase>>;
let host: string;
let link: BoardLink;
const open = new Set<Client>();

/** Cliente mínimo: guarda lo recibido y mantiene su copia del tablero. */
class Client {
  received: ServerMessage[] = [];
  board: Board | null = null;
  seq = 0;
  closeCode: number | null = null;
  socket: WebSocket;

  constructor(headers: Record<string, string> = {}) {
    this.socket = new WebSocket(`ws://${host}/ws`, { headers });
    open.add(this);
    this.socket.on("close", (code) => (this.closeCode = code));
    this.socket.on("error", () => undefined);
    this.socket.on("message", (raw) => {
      const message = JSON.parse(String(raw)) as ServerMessage;
      this.received.push(message);
      if (message.type === "snapshot") ({ board: this.board, seq: this.seq } = message);
      if (message.type !== "events") return;
      for (const event of message.events) {
        if (event.seq <= this.seq) continue;
        expect(event.seq).toBe(this.seq + 1);
        this.seq = event.seq;
        if (this.board) this.board = applyChange(this.board, event.change);
      }
    });
  }
  send(message: ClientMessage | string) {
    this.socket.send(typeof message === "string" ? message : JSON.stringify(message));
  }
  op(op: Op, opId: string = randomUUID()) {
    this.send({ type: "op", opId, op });
  }
  people() {
    const last = this.received.findLast((m) => m.type === "presence");
    return last?.type === "presence" ? last.people : [];
  }
}

const opened = (c: Client) => new Promise((resolve) => c.socket.once("open", resolve));
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 5 });

async function join(name = "Ana", lastSeq: number | null = null, to = link) {
  const client = new Client();
  await opened(client);
  client.send({ type: "hello", boardId: to.id, secret: to.secret, lastSeq, name });
  await until(() => expect(client.people().length).toBeGreaterThan(0));
  return client;
}

beforeAll(async () => {
  db = await createTestDatabase();
  const config = loadConfig({ DATABASE_URL: db.url, LOG_LEVEL: "silent" });
  ({ app } = await buildApp({ config, pool: db.pool, heartbeatMs: 100 }));
  await app.listen({ port: 0, host: "127.0.0.1" });
  host = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await app.close();
  await db.pool.end();
});
beforeEach(async () => void (link = await createBoard(db.pool, "Prueba")));
afterEach(() => {
  for (const c of open) c.socket.terminate();
  open.clear();
});

describe("convergencia por la red", () => {
  it("cuatro clientes mueven la misma tarjeta a la vez y acaban viendo lo mismo", async () => {
    const clients = await Promise.all(["Ana", "Luis", "Eva", "Iván"].map((n) => join(n)));
    const columns = columnsOf(clients[0]!.board!).map((c) => c.id);
    const cards = [randomUUID(), randomUUID(), randomUUID()];
    for (const cardId of cards) {
      clients[0]!.op({ type: "card.create", cardId, columnId: columns[0]!, title: "Tarjeta" });
    }
    await until(() => clients.forEach((c) => expect(c.seq).toBe(3)));

    for (let i = 0; i < 25; i++) {
      clients.forEach((c, n) =>
        c.op({
          type: "card.move",
          cardId: cards[0]!,
          toColumnId: columns[(i + n) % 3]!,
          afterCardId: n % 2 ? cards[1]! : null,
        }),
      );
    }
    await until(() => clients.forEach((c) => expect(c.seq).toBe(103)));
    const truth = await sync(db.pool, accessFrom(link), null);
    for (const c of clients) expect(truth).toEqual({ type: "snapshot", seq: 103, board: c.board });
  });
});

describe("reconexión", () => {
  it("recupera solo lo perdido y reenviar una operación no la duplica", async () => {
    const ana = await join();
    const luis = await join("Luis");
    const columnId = columnsOf(ana.board!)[0]!.id;
    const op: Op = { type: "card.create", cardId: randomUUID(), columnId, title: "Una" };
    const opId = randomUUID();
    ana.op(op, opId);
    await until(() => expect(luis.seq).toBe(1));
    ana.socket.terminate();
    luis.op({ type: "board.rename", title: "Otro nombre" });
    await until(() => expect(luis.seq).toBe(2));

    const back = await join("Ana", 0);
    const replay = back.received.find((m) => m.type === "events");
    expect(replay?.type === "events" && replay.events.map((e) => e.seq)).toEqual([1, 2]);
    expect(back.received.some((m) => m.type === "snapshot")).toBe(false);

    back.op(op, opId);
    await until(() => {
      const last = back.received.findLast((m) => m.type === "events");
      expect(last?.type === "events" && last.events[0]?.opId).toBe(opId);
    });
    const truth = await sync(db.pool, accessFrom(link), null);
    expect(truth?.type === "snapshot" && Object.keys(truth.board.cards)).toHaveLength(1);
    expect(truth?.type === "snapshot" && truth.seq).toBe(2);
  });

  it("el latido delata los cambios que llegaron por otra instancia", async () => {
    const ana = await join();
    const rename: Op = { type: "board.rename", title: "Desde otra instancia" };
    await executeOp(db.pool, accessFrom(link), randomUUID(), rename);
    await until(() => expect(ana.received).toContainEqual({ type: "heartbeat", seq: 1 }));
  });
});

describe("presencia", () => {
  it("muestra quién está, qué edita y quién se va", async () => {
    const ana = await join("Ana");
    const luis = await join("Luis");
    await until(() => expect(ana.people().map((p) => p.name)).toEqual(["Ana", "Luis"]));
    const colors = ana.people().map((p) => p.color);
    expect(new Set(colors).size).toBe(2);

    const editingCardId = randomUUID();
    luis.send({ type: "presence", name: "Luis M.", editingCardId });
    await until(() =>
      expect(ana.people()[1]).toMatchObject({ name: "Luis M.", editingCardId }),
    );
    luis.socket.terminate();
    await until(() => expect(ana.people().map((p) => p.name)).toEqual(["Ana"]));
  });
});

describe("seguridad", () => {
  const closesWith = (c: Client, code: number) => until(() => expect(c.closeCode).toBe(code));

  it("cierra si el secreto no es correcto", async () => {
    const intruder = new Client();
    await opened(intruder);
    intruder.send({
      type: "hello",
      boardId: link.id,
      secret: "A".repeat(22),
      lastSeq: null,
      name: "X",
    });
    await closesWith(intruder, CLOSE.noAccess);
    expect(intruder.received).toEqual([]);
  });

  it("vuelve a comprobar el acceso en cada mensaje, no solo al entrar", async () => {
    const [ana, luis] = [await join(), await join("Luis")];
    // Se revoca el enlace con las conexiones ya abiertas.
    await db.pool.query("UPDATE boards SET secret_hash = '\\x00' WHERE id = $1", [link.id]);
    ana.op({ type: "board.rename", title: "No debería" });
    luis.send({ type: "presence", name: "Luis", editingCardId: null });
    await Promise.all([closesWith(ana, CLOSE.noAccess), closesWith(luis, CLOSE.noAccess)]);
    const { rows } = await db.pool.query("SELECT title FROM boards WHERE id = $1", [link.id]);
    expect(rows).toEqual([{ title: "Prueba" }]);
  });

  it.each([
    ["JSON roto", "{"],
    ["tipo desconocido", '{"type":"admin"}'],
    ["operación sin presentarse", JSON.stringify({ type: "op", opId: randomUUID(), op: {} })],
  ])("cierra ante %s", async (_name, payload) => {
    const client = new Client();
    await opened(client);
    client.send(payload);
    await closesWith(client, CLOSE.invalidMessage);
  });

  it("rechaza mensajes demasiado grandes", async () => {
    const client = await join();
    client.send("x".repeat(40 * 1024));
    await closesWith(client, 1009);
  });

  it("rechaza conexiones abiertas desde otra web", async () => {
    const client = new Client({ origin: "https://malicioso.example" });
    const status = await new Promise((resolve) =>
      client.socket.once("unexpected-response", (_req, res) => resolve(res.statusCode)),
    );
    expect(status).toBe(403);
  });

  it("corta a quien inunda de mensajes sin afectar a los demás", async () => {
    const [ana, flood] = [await join(), await join("Bot")];
    for (let i = 0; i < 400; i++) flood.op({ type: "board.rename", title: `Spam ${i}` });
    await closesWith(flood, CLOSE.rateLimited);
    ana.op({ type: "board.rename", title: "Todo bien" });
    await until(() => expect(ana.board!.title).toBe("Todo bien"));
  });

  it("borrar el tablero expulsa a todos", async () => {
    const [ana, luis] = [await join(), await join("Luis")];
    ana.op({ type: "board.delete" });
    await Promise.all([closesWith(ana, CLOSE.boardDeleted), closesWith(luis, CLOSE.boardDeleted)]);
  });
});

describe("TokenBucket", () => {
  it("deja pasar la ráfaga y luego espacia", () => {
    let now = 0;
    const bucket = new TokenBucket(2, 10, () => now);
    expect([bucket.take(), bucket.take(), bucket.take(), bucket.take()]).toEqual([0, 0, 100, 200]);
    now = 1000;
    expect(bucket.take()).toBe(0);
  });
});
