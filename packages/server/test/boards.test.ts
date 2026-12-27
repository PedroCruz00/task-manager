import { type Board, cardsIn, columnsOf, type Op } from "@tm/shared";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Access, accessFrom, createBoard, executeOp, sync } from "../src/boards.ts";
import { migrate, type Pool } from "../src/db.ts";
import { DEMO, resetDemoIfDue } from "../src/demo.ts";
import { createTestDatabase } from "./database.ts";

let pool: Pool;
let url: string;
let access: Access;
let columns: string[];

beforeAll(async () => ({ pool, url } = await createTestDatabase()));
afterAll(() => pool.end());

async function snapshot(of = access): Promise<{ seq: number; board: Board }> {
  const result = await sync(pool, of, null);
  if (result?.type !== "snapshot") throw new Error("se esperaba un snapshot");
  return result;
}
const run = (op: Op, opId: string = randomUUID()) => executeOp(pool, access, opId, op);
async function addCard(title: string, column = 0) {
  const cardId = randomUUID();
  await run({ type: "card.create", cardId, columnId: columns[column]!, title });
  return cardId;
}
const move = (cardId: string, column: number, afterCardId: string | null = null): Op => ({
  type: "card.move",
  cardId,
  toColumnId: columns[column]!,
  afterCardId,
});

beforeEach(async () => {
  access = accessFrom(await createBoard(pool, "Prueba"));
  columns = columnsOf((await snapshot()).board).map((c) => c.id);
});

describe("migraciones", () => {
  it("se pueden ejecutar dos veces sin efecto", async () => {
    await expect(migrate(url)).resolves.toBeUndefined();
  });

  it('PostgreSQL ordena las posiciones igual que JavaScript (COLLATE "C")', async () => {
    const keys = ["a", "Z", "9", "V", "z", "Vz", "VV", "0V"];
    const { rows } = await pool.query<{ k: string }>(
      'SELECT k FROM unnest($1::text[]) AS k ORDER BY k COLLATE "C"',
      [keys],
    );
    expect(rows.map((r) => r.k)).toEqual([...keys].sort((a, b) => (a < b ? -1 : 1)));
  });
});

describe("executeOp", () => {
  it("guarda crear, editar, mover y borrar", async () => {
    const [a, b] = [await addCard("A"), await addCard("B")];
    await run({ type: "card.edit", cardId: a, baseVersion: 1, title: "A2", description: "x" });
    await run(move(b, 1));
    let { board } = await snapshot();
    expect(board.cards[a]).toMatchObject({ title: "A2", description: "x", contentVersion: 2 });
    expect(board.cards[b]!.columnId).toBe(columns[1]);
    await run({ type: "column.delete", columnId: columns[1]! });
    ({ board } = await snapshot());
    expect(Object.keys(board.cards)).toEqual([a]);
  });

  it("mover una tarjeta escribe una sola fila", async () => {
    const ids = [await addCard("A"), await addCard("B"), await addCard("C")];
    const versions = async () => {
      const { rows } = await pool.query<{ id: string; xmin: string }>(
        "SELECT id, xmin::text FROM cards WHERE board_id = $1",
        [access.boardId],
      );
      return new Map(rows.map((r) => [r.id, r.xmin]));
    };
    const before = await versions();
    await run(move(ids[2]!, 0));
    const after = await versions();
    expect(ids.filter((id) => before.get(id) !== after.get(id))).toEqual([ids[2]]);
  });

  it("aplica una sola vez la misma operación, aunque llegue a la vez", async () => {
    const opId = randomUUID();
    const op: Op = {
      type: "card.create",
      cardId: randomUUID(),
      columnId: columns[0]!,
      title: "Una",
    };
    const results = await Promise.all([run(op, opId), run(op, opId), run(op, opId)]);
    expect(results.map((r) => r.kind).sort()).toEqual(["applied", "duplicate", "duplicate"]);
    expect(Object.keys((await snapshot()).board.cards)).toHaveLength(1);
  });

  it("ordena los movimientos simultáneos: seq sin huecos y gana el último", async () => {
    const card = await addCard("Disputada");
    const { seq: start } = await snapshot();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => run(move(card, i % 3))),
    );
    const events = results
      .flatMap((r) => (r.kind === "applied" ? [r.event] : []))
      .sort((a, b) => a.seq - b.seq);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => start + i + 1));
    expect(events).toHaveLength(20);

    const { board, seq } = await snapshot();
    expect(seq).toBe(start + 20);
    const { columnId, position } = board.cards[card]!;
    expect(events.at(-1)!.change).toMatchObject({ type: "card.moved", columnId, position });
  });

  it("de dos ediciones simultáneas del mismo texto acepta una y rechaza la otra", async () => {
    const cardId = await addCard("Original");
    const edit = (title: string): Op => ({
      type: "card.edit",
      cardId,
      baseVersion: 1,
      title,
      description: "",
    });
    const results = await Promise.all([run(edit("Ana")), run(edit("Luis"))]);
    expect(results.map((r) => r.kind).sort()).toEqual(["applied", "rejected"]);
  });

  it("no deja pasar con un secreto equivocado ni tocar otro tablero", async () => {
    const card = await addCard("Privada");
    const wrong = accessFrom({ id: access.boardId, secret: "A".repeat(22) });
    const attack: Op = { type: "card.delete", cardId: card };
    expect(await executeOp(pool, wrong, randomUUID(), attack)).toEqual({ kind: "no_access" });
    expect(await sync(pool, wrong, null)).toBeNull();

    const other = accessFrom(await createBoard(pool, "Ajeno"));
    expect(await executeOp(pool, other, randomUUID(), attack)).toEqual({
      kind: "rejected",
      reason: "not_found",
    });
    expect((await snapshot()).board.cards[card]).toBeDefined();
  });

  it("borrar el tablero borra todo y cierra el acceso", async () => {
    await addCard("A");
    await run({ type: "board.delete" });
    expect(await sync(pool, access, null)).toBeNull();
    const { rows } = await pool.query("SELECT 1 FROM cards WHERE board_id = $1", [access.boardId]);
    expect(rows).toEqual([]);
  });

  it("dos tableros pueden usar el mismo id de tarjeta sin mezclarse", async () => {
    const cardId = await addCard("Mía");
    const other = accessFrom(await createBoard(pool, "Otro"));
    const columnId = columnsOf((await snapshot(other)).board)[0]!.id;
    const create: Op = { type: "card.create", cardId, columnId, title: "Suya" };
    expect((await executeOp(pool, other, randomUUID(), create)).kind).toBe("applied");
    await executeOp(pool, other, randomUUID(), { type: "card.delete", cardId });
    expect((await snapshot()).board.cards[cardId]!.title).toBe("Mía");
  });
});

describe("sync", () => {
  it("devuelve solo lo que falta", async () => {
    const { seq } = await snapshot();
    await addCard("A");
    await addCard("B");
    const result = await sync(pool, access, seq);
    expect(result?.type === "events" && result.events.map((e) => e.seq)).toEqual([seq + 1, seq + 2]);
  });

  it("si los eventos ya se purgaron, manda el tablero entero", async () => {
    await addCard("A");
    await addCard("B");
    await pool.query("DELETE FROM board_events WHERE board_id = $1 AND seq = 1", [access.boardId]);
    expect((await sync(pool, access, 0))?.type).toBe("snapshot");
  });

  it("si el cliente va por delante del servidor, manda el tablero entero", async () => {
    expect((await sync(pool, access, 999))?.type).toBe("snapshot");
  });
});

describe("demo", () => {
  it("se restablece solo cuando toca, y obliga a recargar a quien estaba dentro", async () => {
    const demo = accessFrom(DEMO);
    expect(await resetDemoIfDue(pool, 30)).toBe(true);
    expect(await resetDemoIfDue(pool, 30)).toBe(false);

    const { board, seq } = await snapshot(demo);
    const first = columnsOf(board)[0]!;
    expect(cardsIn(board, first.id).length).toBeGreaterThan(0);
    await executeOp(pool, demo, randomUUID(), { type: "column.delete", columnId: first.id });

    await pool.query("UPDATE boards SET reset_at = now() - interval '31 minutes' WHERE id = $1", [
      DEMO.id,
    ]);
    expect(await resetDemoIfDue(pool, 30)).toBe(true);
    const after = await sync(pool, demo, seq);
    expect(after?.type).toBe("snapshot");
    expect(after?.type === "snapshot" && columnsOf(after.board).map((c) => c.title)).toContain(
      first.title,
    );
  });
});
