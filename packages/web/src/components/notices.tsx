import type { Board, Op } from "@tm/shared";
import type { Rejection } from "../lib/session.ts";
import type { Draft } from "./card-dialog.tsx";

type Edit = Extract<Op, { type: "card.edit" }>;

function explain({ op, reason }: Rejection): string {
  if (reason === "stale") return "Otra persona guardó esa tarjeta antes que tú.";
  if (reason === "queue_full") {
    return "Hay demasiados cambios sin enviar. Espera a que vuelva la conexión.";
  }
  if (reason === "limit") {
    return op.type === "card.create"
      ? "El tablero ya tiene el máximo de tarjetas."
      : "El tablero ya tiene el máximo de columnas.";
  }
  if (reason === "not_found") {
    return op.type.startsWith("card")
      ? "Esa tarjeta o su columna ya no existe. Se ha deshecho tu cambio."
      : "Esa columna ya no existe. Se ha deshecho tu cambio.";
  }
  return "No se pudo aplicar ese cambio. Se ha deshecho.";
}

export function Notices(props: {
  board: Board;
  rejections: readonly Rejection[];
  onDismiss: (id: string) => void;
  onRecover: (cardId: string, draft: Draft) => void;
}) {
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-20 grid justify-items-center gap-2"
    >
      {props.rejections.map((r) => {
        const edit = r.op.type === "card.edit" && props.board.cards[r.op.cardId] ? r.op : null;
        return (
          <div
            key={r.id}
            className="pointer-events-auto flex flex-wrap items-center gap-3 rounded border border-ink bg-surface px-3 py-2 shadow-lg"
          >
            <span>{explain(r)}</span>
            {edit && (
              <button
                className="btn"
                onClick={() => {
                  const { cardId, title, description }: Edit = edit;
                  props.onDismiss(r.id);
                  props.onRecover(cardId, { title, description });
                }}
              >
                Recuperar mi texto
              </button>
            )}
            <button className="btn" onClick={() => props.onDismiss(r.id)}>
              Cerrar
            </button>
          </div>
        );
      })}
    </div>
  );
}
