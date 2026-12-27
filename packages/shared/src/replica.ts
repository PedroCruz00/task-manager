import type { Board } from "./model.ts";
import type { BoardEvent, Op } from "./protocol.ts";
import { applyChange, decide } from "./rules.ts";

/**
 * Copia del tablero en un cliente.
 *
 * Nunca se mezcla lo confirmado con lo optimista: `confirmed` solo avanza con eventos
 * del servidor y lo que se pinta es `confirmed` + `pending`. Por eso revertir no necesita
 * una operación inversa: basta con quitar la pendiente y volver a calcular la vista.
 */
export interface Replica {
  seq: number;
  confirmed: Board;
  pending: readonly PendingOp[];
}

export interface PendingOp {
  opId: string;
  op: Op;
}

export const createReplica = (seq: number, board: Board): Replica => ({
  seq,
  confirmed: board,
  pending: [],
});

export function viewOf(replica: Replica): Board {
  return replica.pending.reduce((board, { op }) => {
    const decision = decide(board, op);
    // Una pendiente puede dejar de tener sentido (otra persona borró la tarjeta).
    // Se omite en la vista; el rechazo definitivo lo comunicará el servidor.
    return decision.ok ? applyChange(board, decision.change) : board;
  }, replica.confirmed);
}

export const enqueue = (replica: Replica, pending: PendingOp): Replica => ({
  ...replica,
  pending: [...replica.pending, pending],
});

export const dropPending = (replica: Replica, opId: string): Replica => ({
  ...replica,
  pending: replica.pending.filter((p) => p.opId !== opId),
});

/** Un `snapshot` sustituye lo confirmado y conserva lo pendiente, que se reenviará. */
export const resetTo = (replica: Replica, seq: number, board: Board): Replica => ({
  ...replica,
  seq,
  confirmed: board,
});

/**
 * Incorpora un evento. Los ya vistos solo limpian su pendiente (el servidor repite el
 * evento original si recibe dos veces el mismo opId). `gap` indica que falta alguno.
 */
export function receive(replica: Replica, event: BoardEvent): { replica: Replica; gap: boolean } {
  if (event.seq > replica.seq + 1) return { replica, gap: true };
  const next = dropPending(replica, event.opId);
  if (event.seq <= replica.seq) return { replica: next, gap: false };
  return {
    replica: { ...next, seq: event.seq, confirmed: applyChange(next.confirmed, event.change) },
    gap: false,
  };
}
