import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyChange,
  type Board,
  type BoardEvent,
  createReplica,
  decide,
  dropPending,
  enqueue,
  type Op,
  type PendingOp,
  receive,
  type Replica,
  viewOf,
} from "../src/index.ts";
import { id, sampleBoard } from "./helpers.ts";

const moveTo = (column: number): Op => ({
  type: "card.move",
  cardId: id(11),
  toColumnId: id(column),
  afterCardId: null,
});

describe("réplica optimista", () => {
  it("muestra el cambio de inmediato y lo revierte al rechazarse", () => {
    const start = createReplica(0, sampleBoard());
    const moved = enqueue(start, { opId: id(900), op: moveTo(2) });
    expect(viewOf(moved).cards[id(11)]!.columnId).toBe(id(2));
    expect(viewOf(dropPending(moved, id(900)))).toEqual(start.confirmed);
  });

  it("detecta un hueco y no aplica nada", () => {
    const start = createReplica(3, sampleBoard());
    const event: BoardEvent = {
      seq: 5,
      opId: id(901),
      change: { type: "board.renamed", title: "X" },
    };
    expect(receive(start, event)).toEqual({ replica: start, gap: true });
  });

  it("un evento repetido limpia la pendiente sin aplicarse dos veces", () => {
    const start = enqueue(createReplica(5, sampleBoard()), { opId: id(902), op: moveTo(2) });
    const { replica } = receive(start, {
      seq: 5,
      opId: id(902),
      change: { type: "board.renamed", title: "No debe verse" },
    });
    expect(replica.pending).toEqual([]);
    expect(replica.confirmed.title).toBe("Tablero");
  });
});

/** Modelo mínimo del servidor: un orden único, y cada opId se aplica una sola vez. */
class ModelServer {
  events: BoardEvent[] = [];
  board: Board = sampleBoard();
  handle({ opId, op }: PendingOp): { event: BoardEvent } | { rejected: string } {
    const known = this.events.find((e) => e.opId === opId);
    if (known) return { event: known };
    const decision = decide(this.board, op);
    if (!decision.ok) return { rejected: opId };
    const event = { seq: this.events.length + 1, opId, change: decision.change };
    this.events.push(event);
    this.board = applyChange(this.board, decision.change);
    return { event };
  }
}

/** Cliente con canales FIFO en cada sentido, como TCP, que un corte vacía de golpe. */
class ModelClient {
  replica: Replica = createReplica(0, sampleBoard());
  outbox: PendingOp[] = [];
  inbox: ReturnType<ModelServer["handle"]>[] = [];
  submit(pending: PendingOp) {
    this.replica = enqueue(this.replica, pending);
    this.outbox.push(pending);
  }
  read() {
    const message = this.inbox.shift();
    if (!message) return;
    if ("rejected" in message) this.replica = dropPending(this.replica, message.rejected);
    else {
      const result = receive(this.replica, message.event);
      expect(result.gap).toBe(false);
      this.replica = result.replica;
    }
  }
  reconnect(server: ModelServer) {
    this.inbox = server.events.slice(this.replica.seq).map((event) => ({ event }));
    while (this.inbox.length) this.read();
    this.outbox = [...this.replica.pending];
  }
}

describe("convergencia", () => {
  const cardId = fc.integer({ min: 11, max: 14 }).map(id);
  const columnId = fc.integer({ min: 1, max: 3 }).map(id);
  const op: fc.Arbitrary<Op> = fc.oneof(
    {
      weight: 5,
      arbitrary: fc.record({
        type: fc.constant("card.move" as const),
        cardId,
        toColumnId: columnId,
        afterCardId: fc.option(cardId),
      }),
    },
    fc.record({
      type: fc.constant("card.edit" as const),
      cardId,
      baseVersion: fc.integer({ min: 1, max: 3 }),
      title: fc.constantFrom("A", "B"),
      description: fc.constant(""),
    }),
    fc.record({
      type: fc.constant("card.create" as const),
      cardId,
      columnId,
      title: fc.constant("Nueva"),
    }),
    fc.record({ type: fc.constant("card.delete" as const), cardId }),
    fc.record({ type: fc.constant("column.delete" as const), columnId }),
    fc.record({
      type: fc.constant("column.create" as const),
      columnId,
      title: fc.constant("Columna"),
    }),
  );
  const client = fc.nat({ max: 2 });
  const step = fc.oneof(
    { weight: 4, arbitrary: fc.record({ do: fc.constant("submit" as const), client, op }) },
    { weight: 4, arbitrary: fc.record({ do: fc.constant("serve" as const), client }) },
    { weight: 6, arbitrary: fc.record({ do: fc.constant("read" as const), client }) },
    { weight: 1, arbitrary: fc.record({ do: fc.constant("cut" as const), client }) },
  );

  it("todos los clientes acaban igual, con retrasos, cortes y reenvíos", async () => {
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 120 }), (steps) => {
        const server = new ModelServer();
        const clients = [new ModelClient(), new ModelClient(), new ModelClient()];
        const serve = (from: ModelClient) => {
          const pending = from.outbox.shift();
          if (!pending) return;
          const before = server.events.length;
          const result = server.handle(pending);
          // Un evento nuevo va a todos; un rechazo o una repetición, solo al autor.
          const isNew = server.events.length > before;
          for (const c of isNew ? clients : [from]) c.inbox.push(result);
        };

        steps.forEach((s, i) => {
          const target = clients[s.client]!;
          if (s.do === "submit") target.submit({ opId: id(1000 + i), op: s.op });
          else if (s.do === "serve") serve(target);
          else if (s.do === "read") target.read();
          else target.reconnect(server);
        });

        // Vuelve la calma: se entrega todo lo que quedaba en vuelo.
        for (const c of clients) while (c.outbox.length) serve(c);
        for (const c of clients) while (c.inbox.length) c.read();

        const opIds = server.events.map((e) => e.opId);
        expect(new Set(opIds).size).toBe(opIds.length);
        for (const c of clients) {
          expect(c.replica.pending).toEqual([]);
          expect(viewOf(c.replica)).toEqual(server.board);
        }
      }),
      { numRuns: 500 },
    );
  });
});
