import {
  applyChange,
  type Board,
  type BoardEvent,
  ClientMessage,
  decide,
  type Person,
  type ServerMessage,
} from "@tm/shared";
import type { Socket } from "../src/lib/session.ts";
import { uuid } from "../src/lib/uuid.ts";

/** Servidor en memoria con el protocolo real, para probar el cliente sin red. */
export class LocalServer {
  board: Board;
  events: BoardEvent[] = [];
  #peers = new Map<string, { person: Person; deliver: (m: ServerMessage) => void }>();

  constructor(board: Board) {
    this.board = board;
  }

  createSocket = (): Socket => {
    const id = uuid();
    let open = true;
    const socket: Socket = {
      onopen: null,
      onmessage: null,
      onclose: null,
      send: (data) => {
        const message = ClientMessage.parse(JSON.parse(data));
        queueMicrotask(() => open && this.#handle(id, message, deliver));
      },
      close: () => {
        open = false;
        this.#peers.delete(id);
        this.#sharePresence();
      },
    };
    const deliver = (message: ServerMessage) => {
      queueMicrotask(() => {
        if (open) socket.onmessage?.({ data: JSON.stringify(message) });
      });
    };
    queueMicrotask(() => open && socket.onopen?.());
    this.#dropAll.push((code) => {
      if (!open) return;
      open = false;
      this.#peers.delete(id);
      socket.onclose?.({ code });
    });
    return socket;
  };

  #dropAll: ((code: number) => void)[] = [];
  drop(code = 1006) {
    for (const close of this.#dropAll.splice(0)) close(code);
  }

  #handle(id: string, message: ClientMessage, deliver: (m: ServerMessage) => void) {
    if (message.type === "hello") {
      const color = this.#peers.size % 8;
      const person = { connectionId: id, name: message.name, color, editingCardId: null };
      this.#peers.set(id, { person, deliver });
      deliver({ type: "welcome", connectionId: id });
      deliver(
        message.lastSeq === null
          ? { type: "snapshot", seq: this.events.length, board: this.board }
          : { type: "events", events: this.events.slice(message.lastSeq) },
      );
      this.#sharePresence();
    } else if (message.type === "presence") {
      const peer = this.#peers.get(id)!;
      peer.person = { ...peer.person, name: message.name, editingCardId: message.editingCardId };
      this.#sharePresence();
    } else {
      const { opId, op } = message;
      const known = this.events.find((e) => e.opId === opId);
      if (known) return deliver({ type: "events", events: [known] });
      const decision = decide(this.board, op);
      if (!decision.ok) return deliver({ type: "reject", opId, reason: decision.reason });
      const event = { seq: this.events.length + 1, opId, by: id, change: decision.change };
      this.events.push(event);
      this.board = applyChange(this.board, decision.change);
      for (const peer of this.#peers.values()) peer.deliver({ type: "events", events: [event] });
    }
  }

  #sharePresence() {
    const people = [...this.#peers.values()].map((p) => p.person);
    for (const peer of this.#peers.values()) peer.deliver({ type: "presence", people });
  }
}
