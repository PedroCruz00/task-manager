import {
  applyChange,
  type Board,
  type BoardEvent,
  type BoardLink,
  type Card,
  Change,
  type Column,
  decide,
  type Op,
  type RejectReason,
} from "@tm/shared";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { type Client, type Pool, transaction } from "./db.ts";

export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest();

/** Lo que una conexión demuestra tener: se comprueba en la base con cada mensaje. */
export interface Access {
  boardId: string;
  secretHash: Buffer;
}
export const accessFrom = (link: BoardLink): Access => ({
  boardId: link.id,
  secretHash: hashSecret(link.secret),
});

interface BoardRow {
  title: string;
  seq: string;
  is_demo: boolean;
}

/** La posesión del secreto va en el WHERE: sin él, el tablero simplemente no existe. */
async function findBoard(client: Client, access: Access, lock: "FOR UPDATE" | "FOR SHARE") {
  const { rows } = await client.query<BoardRow>(
    `SELECT title, seq, is_demo FROM boards WHERE id = $1 AND secret_hash = $2 ${lock}`,
    [access.boardId, access.secretHash],
  );
  return rows[0];
}

export async function hasAccess(pool: Pool, access: Access): Promise<boolean> {
  const { rowCount } = await pool.query(
    "SELECT 1 FROM boards WHERE id = $1 AND secret_hash = $2",
    [access.boardId, access.secretHash],
  );
  return rowCount === 1;
}

async function loadBoard(client: Client, id: string, row: BoardRow): Promise<Board> {
  const columns = await client.query<Column>(
    "SELECT id, title, position FROM columns WHERE board_id = $1",
    [id],
  );
  const cards = await client.query<Card>(
    `SELECT id, column_id AS "columnId", title, description, position,
            content_version AS "contentVersion"
       FROM cards WHERE board_id = $1`,
    [id],
  );
  return {
    id,
    title: row.title,
    isDemo: row.is_demo,
    columns: Object.fromEntries(columns.rows.map((c) => [c.id, c])),
    cards: Object.fromEntries(cards.rows.map((c) => [c.id, c])),
  };
}

export async function createBoard(pool: Pool, title: string): Promise<BoardLink> {
  const link = { id: randomUUID(), secret: randomBytes(16).toString("base64url") };
  await transaction(pool, async (client) => {
    await client.query("INSERT INTO boards (id, secret_hash, title) VALUES ($1, $2, $3)", [
      link.id,
      hashSecret(link.secret),
      title,
    ]);
    let board: Board = { id: link.id, title, isDemo: false, columns: {}, cards: {} };
    for (const name of ["Pendiente", "En curso", "Hecho"]) {
      board = await commit(client, board, {
        type: "column.create",
        columnId: randomUUID(),
        title: name,
      });
    }
  });
  return link;
}

/** Aplica una operación que se sabe válida; la usan el tablero nuevo y la demo. */
export async function commit(client: Client, board: Board, op: Op): Promise<Board> {
  const decision = decide(board, op);
  if (!decision.ok) throw new Error(`Operación interna rechazada: ${decision.reason}`);
  await persist(client, board.id, decision.change);
  return applyChange(board, decision.change);
}

export type OpResult =
  | { kind: "applied"; event: BoardEvent }
  | { kind: "duplicate"; event: BoardEvent }
  | { kind: "rejected"; reason: RejectReason }
  | { kind: "no_access" };

/**
 * Punto único por el que pasa todo cambio.
 *
 * El FOR UPDATE sobre la fila del tablero pone las operaciones en fila: cada una decide
 * sobre el resultado de la anterior y `seq` no tiene huecos. Tableros distintos no se
 * esperan entre sí.
 */
export function executeOp(pool: Pool, access: Access, opId: string, op: Op): Promise<OpResult> {
  return transaction(pool, async (client): Promise<OpResult> => {
    const { boardId } = access;
    const row = await findBoard(client, access, "FOR UPDATE");
    if (!row) return { kind: "no_access" };

    const known = await client.query<{ seq: string; change: unknown }>(
      "SELECT seq, change FROM board_events WHERE board_id = $1 AND op_id = $2",
      [boardId, opId],
    );
    if (known.rows[0]) {
      const { seq, change } = known.rows[0];
      return {
        kind: "duplicate",
        event: { seq: Number(seq), opId, change: Change.parse(change) },
      };
    }

    const decision = decide(await loadBoard(client, boardId, row), op);
    if (!decision.ok) return { kind: "rejected", reason: decision.reason };

    const event = { seq: Number(row.seq) + 1, opId, change: decision.change };
    if (decision.change.type !== "board.deleted") {
      await client.query(
        "INSERT INTO board_events (board_id, seq, op_id, change) VALUES ($1, $2, $3, $4)",
        [boardId, event.seq, opId, decision.change],
      );
      await client.query("UPDATE boards SET seq = $2 WHERE id = $1", [boardId, event.seq]);
    }
    // El filtro por tablero va también en cada escritura: defensa en profundidad.
    await persist(client, boardId, decision.change);
    return { kind: "applied", event };
  });
}

async function persist(client: Client, boardId: string, change: Change): Promise<void> {
  switch (change.type) {
    case "board.renamed":
      await client.query("UPDATE boards SET title = $2 WHERE id = $1", [boardId, change.title]);
      return;
    case "board.deleted":
      await client.query("DELETE FROM boards WHERE id = $1", [boardId]);
      return;
    case "column.created": {
      const { id, title, position } = change.column;
      await client.query(
        "INSERT INTO columns (id, board_id, title, position) VALUES ($1, $2, $3, $4)",
        [id, boardId, title, position],
      );
      return;
    }
    case "column.renamed":
      await client.query("UPDATE columns SET title = $3 WHERE board_id = $1 AND id = $2", [
        boardId,
        change.columnId,
        change.title,
      ]);
      return;
    case "column.moved":
      await client.query("UPDATE columns SET position = $3 WHERE board_id = $1 AND id = $2", [
        boardId,
        change.columnId,
        change.position,
      ]);
      return;
    case "column.deleted":
      await client.query("DELETE FROM columns WHERE board_id = $1 AND id = $2", [
        boardId,
        change.columnId,
      ]);
      return;
    case "card.created": {
      const { id, columnId, title, description, position, contentVersion } = change.card;
      await client.query(
        `INSERT INTO cards (id, board_id, column_id, title, description, position, content_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, boardId, columnId, title, description, position, contentVersion],
      );
      return;
    }
    case "card.edited":
      await client.query(
        `UPDATE cards SET title = $3, description = $4, content_version = $5
          WHERE board_id = $1 AND id = $2`,
        [boardId, change.cardId, change.title, change.description, change.contentVersion],
      );
      return;
    case "card.moved":
      await client.query(
        "UPDATE cards SET column_id = $3, position = $4 WHERE board_id = $1 AND id = $2",
        [boardId, change.cardId, change.columnId, change.position],
      );
      return;
    case "card.deleted":
      await client.query("DELETE FROM cards WHERE board_id = $1 AND id = $2", [
        boardId,
        change.cardId,
      ]);
      return;
  }
}

export type SyncResult =
  | { type: "snapshot"; seq: number; board: Board }
  | { type: "events"; events: BoardEvent[] };

/** Por encima de esto un snapshot suele pesar menos que los eventos. */
const MAX_REPLAY = 500;

/** Lo que le falta a un cliente que iba por `lastSeq`: eventos si se puede, o todo. */
export function sync(
  pool: Pool,
  access: Access,
  lastSeq: number | null,
): Promise<SyncResult | null> {
  return transaction(pool, async (client): Promise<SyncResult | null> => {
    const row = await findBoard(client, access, "FOR SHARE");
    if (!row) return null;
    const seq = Number(row.seq);
    const missing = lastSeq === null ? Infinity : seq - lastSeq;

    if (missing >= 0 && missing <= MAX_REPLAY) {
      const { rows } = await client.query<{ seq: string; op_id: string; change: unknown }>(
        "SELECT seq, op_id, change FROM board_events WHERE board_id = $1 AND seq > $2 ORDER BY seq",
        [access.boardId, lastSeq],
      );
      // Si falta alguno (purgado por antigüedad o demo restablecida) no sirve reproducir.
      if (rows.length === missing) {
        return {
          type: "events",
          events: rows.map((r) => ({
            seq: Number(r.seq),
            opId: r.op_id,
            change: Change.parse(r.change),
          })),
        };
      }
    }
    return { type: "snapshot", seq, board: await loadBoard(client, access.boardId, row) };
  });
}

export async function currentSeq(pool: Pool, boardId: string): Promise<number | null> {
  const { rows } = await pool.query<{ seq: string }>("SELECT seq FROM boards WHERE id = $1", [
    boardId,
  ]);
  return rows[0] ? Number(rows[0].seq) : null;
}

/** Solo afecta a la reconexión: quien falte más tiempo recibe un snapshot. */
export const pruneEvents = (pool: Pool) =>
  pool.query("DELETE FROM board_events WHERE created_at < now() - interval '7 days'");
