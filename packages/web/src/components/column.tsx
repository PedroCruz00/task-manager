import { useDroppable } from "@dnd-kit/core";
import type { Card, Column } from "@tm/shared";
import { type ReactNode, useState } from "react";
import { ConfirmButton, InlineForm } from "./ui.tsx";

export function ColumnView(props: {
  column: Column;
  cards: Card[];
  isFirst: boolean;
  isLast: boolean;
  onRename: (title: string) => void;
  onMove: (direction: -1 | 1) => void;
  onDelete: () => void;
  onAddCard: (title: string) => void;
  children: ReactNode;
}) {
  const { column, cards } = props;
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const { setNodeRef } = useDroppable({ id: column.id });
  const count = cards.length === 1 ? "1 tarjeta" : `${cards.length} tarjetas`;

  return (
    <section
      ref={setNodeRef}
      aria-label={`${column.title}, ${count}`}
      className="w-[min(82vw,18.5rem)] shrink-0 snap-start border-r border-line px-3 pb-6"
    >
      <header className="sticky top-0 z-10 bg-ground pt-4 pb-3">
        {editing ? (
          <InlineForm
            label="Nombre de la columna"
            initial={column.title}
            submit="Guardar"
            onSubmit={(title) => title !== column.title && props.onRename(title)}
            onCancel={() => setEditing(false)}
          >
            <button
              type="button"
              className="btn w-9 px-0"
              aria-label="Mover columna a la izquierda"
              disabled={props.isFirst}
              onClick={() => props.onMove(-1)}
            >
              ←
            </button>
            <button
              type="button"
              className="btn w-9 px-0"
              aria-label="Mover columna a la derecha"
              disabled={props.isLast}
              onClick={() => props.onMove(1)}
            >
              →
            </button>
            <ConfirmButton
              label="Borrar"
              confirm={cards.length ? `Borrar con ${count}` : "Sí, borrar"}
              onConfirm={props.onDelete}
            />
          </InlineForm>
        ) : (
          <h2>
            <button
              className="flex w-full items-baseline justify-between gap-3 rounded text-left font-semibold"
              title="Editar columna"
              onClick={() => setEditing(true)}
            >
              <span className="wrap-anywhere">{column.title}</span>
              <span className="font-normal text-muted tabular-nums">{cards.length}</span>
            </button>
          </h2>
        )}
      </header>

      <ul data-column-id={column.id} className="grid gap-2">
        {props.children}
      </ul>
      {cards.length === 0 && !adding && (
        <p className="rounded border border-dashed border-line px-3 py-4 text-sm text-muted">
          Sin tarjetas. Arrastra una aquí o añade la primera.
        </p>
      )}

      <div className="mt-2">
        {adding ? (
          <InlineForm
            label="Título de la tarjeta"
            placeholder="¿Qué hay que hacer?"
            submit="Añadir"
            keepOpen
            onSubmit={props.onAddCard}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <button
            className="min-h-9 w-full rounded px-3 text-left text-muted hover:text-ink"
            onClick={() => setAdding(true)}
          >
            + Añadir tarjeta
          </button>
        )}
      </div>
    </section>
  );
}
