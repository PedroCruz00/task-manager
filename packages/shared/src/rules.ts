import { type Board, type Card, LIMITS } from "./model.ts";
import { byPosition, positionAfter } from "./position.ts";
import type { Change, Op, RejectReason } from "./protocol.ts";

export type Decision = { ok: true; change: Change } | { ok: false; reason: RejectReason };

const accept = (change: Change): Decision => ({ ok: true, change });
const reject = (reason: RejectReason): Decision => ({ ok: false, reason });

export const cardsIn = (board: Board, columnId: string): Card[] =>
  Object.values(board.cards)
    .filter((c) => c.columnId === columnId)
    .sort(byPosition);

export const columnsOf = (board: Board) => Object.values(board.columns).sort(byPosition);

/**
 * Reglas del tablero. Es una función pura que ejecutan los dos lados:
 * el cliente para anticipar el resultado y el servidor para decidirlo de verdad.
 */
export function decide(board: Board, op: Op): Decision {
  switch (op.type) {
    case "board.rename":
      return accept({ type: "board.renamed", title: op.title });

    case "board.delete":
      return board.isDemo ? reject("invalid") : accept({ type: "board.deleted" });

    case "column.create": {
      if (board.columns[op.columnId]) return reject("invalid");
      const columns = columnsOf(board);
      if (columns.length >= LIMITS.columns) return reject("limit");
      const position = positionAfter(columns, columns.at(-1)?.id ?? null);
      return accept({
        type: "column.created",
        column: { id: op.columnId, title: op.title, position },
      });
    }

    case "column.rename":
      if (!board.columns[op.columnId]) return reject("not_found");
      return accept({ type: "column.renamed", columnId: op.columnId, title: op.title });

    case "column.move": {
      if (!board.columns[op.columnId]) return reject("not_found");
      if (op.afterColumnId === op.columnId) return reject("invalid");
      const others = columnsOf(board).filter((c) => c.id !== op.columnId);
      const position = positionAfter(others, op.afterColumnId);
      return accept({ type: "column.moved", columnId: op.columnId, position });
    }

    case "column.delete":
      if (!board.columns[op.columnId]) return reject("not_found");
      return accept({ type: "column.deleted", columnId: op.columnId });

    case "card.create": {
      if (board.cards[op.cardId]) return reject("invalid");
      if (!board.columns[op.columnId]) return reject("not_found");
      if (Object.keys(board.cards).length >= LIMITS.cards) return reject("limit");
      const siblings = cardsIn(board, op.columnId);
      return accept({
        type: "card.created",
        card: {
          id: op.cardId,
          columnId: op.columnId,
          title: op.title,
          description: "",
          position: positionAfter(siblings, siblings.at(-1)?.id ?? null),
          contentVersion: 1,
        },
      });
    }

    case "card.edit": {
      const card = board.cards[op.cardId];
      if (!card) return reject("not_found");
      // Alguien guardó otro texto entretanto: sobrescribirlo lo perdería en silencio.
      if (card.contentVersion !== op.baseVersion) return reject("stale");
      return accept({
        type: "card.edited",
        cardId: op.cardId,
        title: op.title,
        description: op.description,
        contentVersion: card.contentVersion + 1,
      });
    }

    case "card.move": {
      if (!board.cards[op.cardId] || !board.columns[op.toColumnId]) return reject("not_found");
      if (op.afterCardId === op.cardId) return reject("invalid");
      const siblings = cardsIn(board, op.toColumnId).filter((c) => c.id !== op.cardId);
      return accept({
        type: "card.moved",
        cardId: op.cardId,
        columnId: op.toColumnId,
        position: positionAfter(siblings, op.afterCardId),
      });
    }

    case "card.delete":
      if (!board.cards[op.cardId]) return reject("not_found");
      return accept({ type: "card.deleted", cardId: op.cardId });
  }
}

/** Aplica un cambio ya decidido. No muta el tablero recibido. */
export function applyChange(board: Board, change: Change): Board {
  switch (change.type) {
    case "board.renamed":
      return { ...board, title: change.title };
    case "board.deleted":
      return board;
    case "column.created":
      return { ...board, columns: { ...board.columns, [change.column.id]: change.column } };
    case "column.renamed":
      return patchColumn(board, change.columnId, { title: change.title });
    case "column.moved":
      return patchColumn(board, change.columnId, { position: change.position });
    case "column.deleted": {
      const { [change.columnId]: _removed, ...columns } = board.columns;
      const cards = Object.fromEntries(
        Object.entries(board.cards).filter(([, c]) => c.columnId !== change.columnId),
      );
      return { ...board, columns, cards };
    }
    case "card.created":
      return { ...board, cards: { ...board.cards, [change.card.id]: change.card } };
    case "card.edited": {
      const { title, description, contentVersion } = change;
      return patchCard(board, change.cardId, { title, description, contentVersion });
    }
    case "card.moved": {
      const { columnId, position } = change;
      return patchCard(board, change.cardId, { columnId, position });
    }
    case "card.deleted": {
      const { [change.cardId]: _removed, ...cards } = board.cards;
      return { ...board, cards };
    }
  }
}

function patchColumn(board: Board, id: string, patch: Partial<Board["columns"][string]>): Board {
  const column = board.columns[id];
  if (!column) return board;
  return { ...board, columns: { ...board.columns, [id]: { ...column, ...patch } } };
}

function patchCard(board: Board, id: string, patch: Partial<Card>): Board {
  const card = board.cards[id];
  if (!card) return board;
  return { ...board, cards: { ...board.cards, [id]: { ...card, ...patch } } };
}
