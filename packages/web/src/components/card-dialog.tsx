import { type Board, type Card, cardsIn, columnsOf, LIMITS, type Op } from "@tm/shared";
import { useState } from "react";
import { ConfirmButton, Dialog } from "./ui.tsx";

export interface Draft {
  title: string;
  description: string;
}

export function CardDialog(props: {
  board: Board;
  cardId: string;
  /** Texto rescatado de una edición que el servidor rechazó. */
  draft?: Draft | undefined;
  dispatch: (op: Op) => boolean;
  onClose: () => void;
}) {
  const { board, cardId, dispatch, onClose } = props;
  const live = board.cards[cardId];
  // Se conserva la última versión vista para no perder el texto si otra persona la borra.
  const [base, setBase] = useState<Card | undefined>(live);
  const [draft, setDraft] = useState<Draft>(
    props.draft ?? { title: live?.title ?? "", description: live?.description ?? "" },
  );
  const [recovered, setRecovered] = useState(Boolean(props.draft));

  const dirty = draft.title !== base?.title || draft.description !== base.description;
  const changedByOther = live && live.contentVersion !== base?.contentVersion;

  if (changedByOther && !dirty) {
    // Aún no has escrito nada: basta con mostrarte la versión nueva.
    setBase(live);
    setDraft({ title: live.title, description: live.description });
  }
  const conflict = live && (recovered || (changedByOther && dirty));

  const save = (baseVersion: number) => {
    const title = draft.title.trim();
    if (!title) return;
    if (dirty || recovered) {
      const { description } = draft;
      if (!dispatch({ type: "card.edit", cardId, baseVersion, title, description })) return;
    }
    onClose();
  };

  const columns = columnsOf(board);
  const siblings = live ? cardsIn(board, live.columnId) : [];
  const index = siblings.findIndex((c) => c.id === cardId);

  return (
    <Dialog label="Editar tarjeta" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (live && !conflict) save(live.contentVersion);
        }}
      >
        {!live && (
          <p role="alert" className="border-l-2 border-danger pl-3">
            Otra persona borró esta tarjeta. Tu texto sigue aquí por si quieres copiarlo.
          </p>
        )}
        {conflict && (
          <div role="alert" className="grid gap-3 border-l-2 border-ink pl-3">
            <p className="font-medium">Otra persona guardó cambios mientras escribías.</p>
            <div className="text-sm text-muted">
              <p>Su versión:</p>
              <p className="font-medium wrap-anywhere text-ink">{live.title}</p>
              <p className="wrap-anywhere whitespace-pre-wrap">{live.description}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setBase(live);
                  setDraft({ title: live.title, description: live.description });
                  setRecovered(false);
                }}
              >
                Quedarme con la suya
              </button>
              <button type="button" className="btn" onClick={() => save(live.contentVersion)}>
                Guardar la mía encima
              </button>
            </div>
          </div>
        )}

        <label className="grid gap-1">
          <span className="text-sm text-muted">Título</span>
          <input
            className="field text-lg font-semibold"
            value={draft.title}
            maxLength={LIMITS.title}
            required
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </label>
        <label className="grid gap-1">
          <span className="text-sm text-muted">Descripción</span>
          <textarea
            className="field min-h-32 resize-y"
            value={draft.description}
            maxLength={LIMITS.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          />
        </label>

        {live && (
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1">
              <span className="text-sm text-muted">Columna</span>
              <select
                className="field"
                value={live.columnId}
                onChange={(e) => {
                  const toColumnId = e.target.value;
                  const afterCardId = cardsIn(board, toColumnId).at(-1)?.id ?? null;
                  dispatch({ type: "card.move", cardId, toColumnId, afterCardId });
                }}
              >
                {columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-sm text-muted">Posición</span>
              <select
                className="field"
                value={index}
                onChange={(e) => {
                  const others = siblings.filter((c) => c.id !== cardId);
                  const afterCardId = others[Number(e.target.value) - 1]?.id ?? null;
                  dispatch({ type: "card.move", cardId, toColumnId: live.columnId, afterCardId });
                }}
              >
                {siblings.map((c, i) => (
                  <option key={c.id} value={i}>
                    {i + 1} de {siblings.length}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {live && !conflict && <button className="btn btn-primary">Guardar</button>}
          <button type="button" className="btn" onClick={onClose}>
            {dirty ? "Descartar" : "Cerrar"}
          </button>
          {live && (
            <span className="ml-auto">
              <ConfirmButton
                label="Borrar tarjeta"
                confirm="Sí, borrar"
                onConfirm={() => {
                  dispatch({ type: "card.delete", cardId });
                  onClose();
                }}
              />
            </span>
          )}
        </div>
      </form>
    </Dialog>
  );
}
