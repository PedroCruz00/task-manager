import {
  type Board,
  CLOSE,
  createReplica,
  decide,
  dropPending,
  enqueue,
  type Op,
  type Person,
  receive,
  type RejectReason,
  type Replica,
  resetTo,
  type ClientMessage,
  type BoardLink,
  ServerMessage,
  viewOf,
} from "@tm/shared";
import { uuid } from "./uuid.ts";

/** La parte de WebSocket que usamos; permite probar la sesión sin red. */
export interface Socket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  send(data: string): void;
  close(): void;
}

export type Status = "connecting" | "online" | "offline" | "no_access" | "deleted";

export interface Rejection {
  id: string;
  op: Op;
  reason: RejectReason | "queue_full";
}

export interface SessionState {
  status: Status;
  /** Lo confirmado más lo pendiente; `null` hasta la primera respuesta. */
  board: Board | null;
  pendingCount: number;
  selfId: string | null;
  people: readonly Person[];
  rejections: readonly Rejection[];
  /** Última persona ajena que tocó cada tarjeta. */
  touched: Readonly<Record<string, { color: number; seq: number }>>;
}

interface Options {
  link: BoardLink;
  name: string;
  createSocket: () => Socket;
  /** Si no llega nada en este tiempo, se da la conexión por muerta. */
  silenceMs?: number;
  retryDelay?: (attempt: number) => number;
}

/** Por debajo de los mensajes en cola que admite el servidor: se reenvían todos de golpe. */
const MAX_PENDING = 150;

/** Espera exponencial con azar: si cae el servidor, no vuelven todos a la vez. */
const backoff = (attempt: number) => 250 + Math.random() * Math.min(15_000, 500 * 2 ** attempt);

export class BoardSession {
  #options: Options;
  #replica: Replica | null = null;
  #socket: Socket | null = null;
  #synced = false;
  #attempt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #silenceTimer: ReturnType<typeof setTimeout> | undefined;
  #presence: { name: string; editingCardId: string | null };
  #listeners = new Set<() => void>();
  #state: SessionState = {
    status: "connecting",
    board: null,
    pendingCount: 0,
    selfId: null,
    people: [],
    rejections: [],
    touched: {},
  };

  constructor(options: Options) {
    this.#options = options;
    this.#presence = { name: options.name, editingCardId: null };
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  connect() {
    if (this.#socket) return;
    clearTimeout(this.#retryTimer);
    const socket = this.#options.createSocket();
    this.#socket = socket;
    this.#synced = false;
    this.#watchSilence();

    socket.onopen = () => {
      this.#send({
        type: "hello",
        boardId: this.#options.link.id,
        secret: this.#options.link.secret,
        lastSeq: this.#replica?.seq ?? null,
        name: this.#presence.name,
      });
      if (this.#presence.editingCardId) this.#send({ type: "presence", ...this.#presence });
    };
    socket.onmessage = ({ data }) => {
      this.#watchSilence();
      this.#handle(ServerMessage.parse(JSON.parse(data)));
    };
    socket.onclose = ({ code }) => {
      if (this.#socket === socket) this.#disconnected(code);
    };
  }

  close() {
    this.#detach();
    clearTimeout(this.#retryTimer);
  }

  /** El navegador avisa de que ha vuelto la red: no hay que agotar la espera. */
  retryNow = () => {
    if (this.#state.status !== "offline") return;
    this.#attempt = 0;
    this.connect();
  };

  /** Aplica la operación en pantalla y la envía. Si no es válida aquí, no llega a salir. */
  dispatch(op: Op): boolean {
    if (!this.#replica) return false;
    const opId = uuid();
    if (this.#replica.pending.length >= MAX_PENDING) {
      this.#reject({ id: opId, op, reason: "queue_full" });
      return false;
    }
    const decision = decide(viewOf(this.#replica), op);
    if (!decision.ok) {
      this.#reject({ id: opId, op, reason: decision.reason });
      return false;
    }
    this.#replica = enqueue(this.#replica, { opId, op });
    if (this.#synced) this.#send({ type: "op", opId, op });
    this.#update({});
    return true;
  }

  setPresence(patch: Partial<{ name: string; editingCardId: string | null }>) {
    this.#presence = { ...this.#presence, ...patch };
    if (this.#synced) this.#send({ type: "presence", ...this.#presence });
  }

  dismiss(rejectionId: string) {
    this.#update({ rejections: this.#state.rejections.filter((r) => r.id !== rejectionId) });
  }

  #handle(message: ServerMessage) {
    switch (message.type) {
      case "welcome":
        this.#update({ selfId: message.connectionId });
        return;
      case "snapshot":
        this.#replica = this.#replica
          ? resetTo(this.#replica, message.seq, message.board)
          : createReplica(message.seq, message.board);
        this.#afterSync();
        return;
      case "events": {
        for (const event of message.events) {
          if (!this.#replica) return;
          const result = receive(this.#replica, event);
          if (result.gap) {
            this.#resync();
            return;
          }
          const isNew = result.replica.seq > this.#replica.seq;
          this.#replica = result.replica;
          if (isNew) this.#markTouched(event.change, event.by, event.seq);
          if (isNew && event.change.type === "board.deleted") {
            this.#finish("deleted");
            return;
          }
        }
        this.#afterSync();
        return;
      }
      case "reject": {
        const pending = this.#replica?.pending.find((p) => p.opId === message.opId);
        if (!this.#replica || !pending) return;
        this.#replica = dropPending(this.#replica, message.opId);
        this.#reject({ id: message.opId, op: pending.op, reason: message.reason });
        return;
      }
      case "presence":
        this.#update({ people: message.people });
        return;
      case "heartbeat":
        // Red de seguridad: si nos falta algo y nadie más escribe, no habría salto que ver.
        if (this.#synced && this.#replica && message.seq > this.#replica.seq) this.#resync();
        return;
    }
  }

  /** Tras el primer mensaje de datos de cada conexión, reenvía lo que quedó sin confirmar. */
  #afterSync() {
    if (!this.#synced) {
      this.#synced = true;
      this.#attempt = 0;
      for (const { opId, op } of this.#replica?.pending ?? []) this.#send({ type: "op", opId, op });
    }
    this.#update({ status: "online" });
  }

  #markTouched(change: { type: string }, by: string | undefined, seq: number) {
    const person = this.#state.people.find((p) => p.connectionId === by);
    if (!person || by === this.#state.selfId) return;
    const cardId =
      "cardId" in change ? (change.cardId as string)
      : "card" in change ? (change.card as { id: string }).id
      : null;
    if (!cardId) return;
    const touched = { ...this.#state.touched, [cardId]: { color: person.color, seq } };
    this.#state = { ...this.#state, touched };
  }

  #reject(rejection: Rejection) {
    // Con las tres últimas basta: más avisos a la vez no se leen.
    this.#update({ rejections: [...this.#state.rejections, rejection].slice(-3) });
  }

  #resync() {
    this.#detach();
    this.connect();
  }

  #disconnected(code: number) {
    this.#detach();
    if (code === CLOSE.noAccess) return this.#finish("no_access");
    if (code === CLOSE.boardDeleted) return this.#finish("deleted");
    this.#update({ status: "offline", people: [] });
    this.#retryTimer = setTimeout(
      () => this.connect(),
      (this.#options.retryDelay ?? backoff)(this.#attempt++),
    );
  }

  #finish(status: "no_access" | "deleted") {
    this.close();
    this.#update({ status, people: [] });
  }

  #detach() {
    clearTimeout(this.#silenceTimer);
    const socket = this.#socket;
    this.#socket = null;
    this.#synced = false;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  }

  #watchSilence() {
    clearTimeout(this.#silenceTimer);
    this.#silenceTimer = setTimeout(
      () => this.#disconnected(1006),
      this.#options.silenceMs ?? 45_000,
    );
  }

  #send(message: ClientMessage) {
    this.#socket?.send(JSON.stringify(message));
  }

  #update(patch: Partial<SessionState>) {
    this.#state = {
      ...this.#state,
      ...patch,
      board: this.#replica && viewOf(this.#replica),
      pendingCount: this.#replica?.pending.length ?? 0,
    };
    for (const listener of this.#listeners) listener();
  }
}
