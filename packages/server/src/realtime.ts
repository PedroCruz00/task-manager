import {
  type BoardEvent,
  ClientMessage,
  CLOSE,
  type Person,
  type ServerMessage,
} from "@tm/shared";
import type { FastifyBaseLogger } from "fastify";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { WebSocket } from "ws";
import { type Access, accessFrom, currentSeq, executeOp, hasAccess, sync } from "./boards.ts";
import type { Pool } from "./db.ts";
import { TokenBucket } from "./token-bucket.ts";

const HELLO_TIMEOUT_MS = 10_000;
const MAX_QUEUED_MESSAGES = 200;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const MAX_CONNECTIONS_PER_IP = 30;
const MAX_CONNECTIONS_PER_BOARD = 50;
const COLORS = 8;

interface Peer {
  socket: WebSocket;
  person: Person;
}

/**
 * Personas conectadas a un tablero y cola de trabajo.
 *
 * La cola hace que "confirmar y difundir" sea un solo paso visto desde fuera: sin ella,
 * dos operaciones confirmadas en orden 5, 6 podrían difundirse como 6, 5. También impide
 * que se cuele un evento entre leer el estado de quien entra y añadirlo a la sala.
 */
class Room {
  readonly peers = new Map<string, Peer>();
  #tail: Promise<unknown> = Promise.resolve();
  #queued = 0;

  run<T>(work: () => Promise<T>): Promise<T> {
    this.#queued++;
    const result = this.#tail.then(work).finally(() => this.#queued--);
    this.#tail = result.catch(() => undefined);
    return result;
  }

  get idle() {
    return this.peers.size === 0 && this.#queued === 0;
  }

  broadcast(message: ServerMessage) {
    const data = JSON.stringify(message);
    for (const { socket } of this.peers.values()) {
      // Quien no lee al ritmo de los demás se corta: al reconectar recupera lo que falte.
      if (socket.bufferedAmount > MAX_BUFFERED_BYTES) socket.terminate();
      else socket.send(data);
    }
  }

  sharePresence() {
    this.broadcast({ type: "presence", people: [...this.peers.values()].map((p) => p.person) });
  }

  closeAll(code: number) {
    for (const { socket } of this.peers.values()) socket.close(code);
  }

  freeColor(): number {
    const used = [...this.peers.values()].map((p) => p.person.color);
    const free = Array.from({ length: COLORS }, (_, c) => c).find((c) => !used.includes(c));
    return free ?? this.peers.size % COLORS;
  }
}

export class Hub {
  readonly #rooms = new Map<string, Room>();
  readonly #perIp = new Map<string, number>();
  readonly #sockets = new Set<WebSocket>();
  readonly #heartbeat: NodeJS.Timeout;

  constructor(
    private readonly pool: Pool,
    private readonly log: FastifyBaseLogger,
    heartbeatMs = 20_000,
  ) {
    this.#heartbeat = setInterval(() => void this.#beat(), heartbeatMs);
  }

  close() {
    clearInterval(this.#heartbeat);
    for (const socket of this.#sockets) socket.close(1001);
  }

  accept(socket: WebSocket, ip: string) {
    const connections = (this.#perIp.get(ip) ?? 0) + 1;
    if (connections > MAX_CONNECTIONS_PER_IP) {
      socket.close(CLOSE.rateLimited);
      return;
    }
    this.#perIp.set(ip, connections);
    this.#sockets.add(socket);

    const id = randomUUID();
    const bucket = new TokenBucket(40, 20);
    let session: { access: Access; room: Room } | null = null;
    let queued = 0;
    let tail = Promise.resolve();

    const helloTimer = setTimeout(() => socket.close(CLOSE.helloTimeout), HELLO_TIMEOUT_MS);

    socket.on("message", (raw, isBinary) => {
      // Un exceso puntual se frena, no se descarta: perder un mensaje rompería el orden
      // de las operaciones de esta persona. Solo se corta a quien insiste.
      if (++queued > MAX_QUEUED_MESSAGES) {
        socket.close(CLOSE.rateLimited);
        return;
      }
      const wait = bucket.take();
      tail = tail
        .then(async () => {
          if (wait > 0) await sleep(wait);
          if (socket.readyState !== socket.OPEN) return;
          const message = isBinary ? null : parse(String(raw));
          if (!message) return socket.close(CLOSE.invalidMessage);
          await handle(message);
        })
        .catch((error: unknown) => {
          // Fallo nuestro (por ejemplo, la base): al reconectar reenviará con el mismo opId.
          this.log.error(error, "error al procesar un mensaje");
          socket.close(1011);
        })
        .finally(() => queued--);
    });

    socket.on("error", (error) => this.log.debug(error, "error de socket"));
    socket.on("close", () => {
      clearTimeout(helloTimer);
      this.#sockets.delete(socket);
      const left = (this.#perIp.get(ip) ?? 1) - 1;
      if (left > 0) this.#perIp.set(ip, left);
      else this.#perIp.delete(ip);
      if (!session) return;
      session.room.peers.delete(id);
      session.room.sharePresence();
      this.#sweep(session.access.boardId, session.room);
    });

    const handle = async (message: ClientMessage): Promise<void> => {
      if (message.type === "hello") {
        if (session) return socket.close(CLOSE.invalidMessage);
        clearTimeout(helloTimer);
        const access = accessFrom({ id: message.boardId, secret: message.secret });
        const room = this.#room(access.boardId);
        await room.run(async () => {
          const missing = await sync(this.pool, access, message.lastSeq);
          if (socket.readyState !== socket.OPEN) return;
          if (!missing) return socket.close(CLOSE.noAccess);
          if (room.peers.size >= MAX_CONNECTIONS_PER_BOARD) return socket.close(CLOSE.rateLimited);
          const person = {
            connectionId: id,
            name: message.name,
            color: room.freeColor(),
            editingCardId: null,
          };
          send(socket, { type: "welcome", connectionId: id });
          send(socket, missing);
          session = { access, room };
          room.peers.set(id, { socket, person });
          room.sharePresence();
        });
        this.#sweep(access.boardId, room);
        return;
      }

      if (!session) return socket.close(CLOSE.invalidMessage);
      const { access, room } = session;

      if (message.type === "presence") {
        // No basta con haber entrado: el acceso se vuelve a comprobar en cada mensaje.
        if (!(await hasAccess(this.pool, access))) return socket.close(CLOSE.noAccess);
        const peer = room.peers.get(id);
        if (!peer) return;
        const { name, editingCardId } = message;
        peer.person = { ...peer.person, name, editingCardId };
        room.sharePresence();
        return;
      }

      await room.run(async () => {
        // `executeOp` comprueba el secreto dentro de la misma transacción que escribe.
        const result = await executeOp(this.pool, access, message.opId, message.op);
        switch (result.kind) {
          case "no_access":
            return socket.close(CLOSE.noAccess);
          case "rejected":
            return send(socket, { type: "reject", opId: message.opId, reason: result.reason });
          case "duplicate":
            return send(socket, { type: "events", events: [result.event] });
          case "applied": {
            const event: BoardEvent = { ...result.event, by: id };
            room.broadcast({ type: "events", events: [event] });
            if (event.change.type === "board.deleted") room.closeAll(CLOSE.boardDeleted);
          }
        }
      });
    };
  }

  /** Reenvía el tablero completo a quienes lo tengan abierto (tras restablecer la demo). */
  async refresh(access: Access) {
    const room = this.#rooms.get(access.boardId);
    await room?.run(async () => {
      const state = await sync(this.pool, access, null);
      if (state) room.broadcast(state);
    });
  }

  #room(boardId: string): Room {
    let room = this.#rooms.get(boardId);
    if (!room) this.#rooms.set(boardId, (room = new Room()));
    return room;
  }

  #sweep(boardId: string, room: Room) {
    if (room.idle && this.#rooms.get(boardId) === room) this.#rooms.delete(boardId);
  }

  /**
   * El latido lleva el último `seq` de la base: si un cliente se perdió algo y nadie más
   * escribe, así se entera. También mantiene viva la conexión ante proxies intermedios.
   */
  async #beat() {
    for (const [boardId, room] of this.#rooms) {
      try {
        await room.run(async () => {
          const seq = await currentSeq(this.pool, boardId);
          if (seq === null) room.closeAll(CLOSE.boardDeleted);
          else room.broadcast({ type: "heartbeat", seq });
        });
      } catch (error) {
        this.log.error(error, "latido fallido");
      }
      this.#sweep(boardId, room);
    }
  }
}

function send(socket: WebSocket, message: ServerMessage) {
  socket.send(JSON.stringify(message));
}

function parse(raw: string): ClientMessage | null {
  try {
    return ClientMessage.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

