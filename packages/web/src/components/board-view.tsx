import {
  type CollisionDetection,
  DndContext,
  type DragMoveEvent,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  applyChange,
  type Board,
  type Card,
  cardsIn,
  columnsOf,
  decide,
  type Op,
  type Person,
} from "@tm/shared";
import { useLayoutEffect, useRef, useState } from "react";
import { reducedMotion, useFlip } from "../lib/flip.ts";
import type { SessionState } from "../lib/session.ts";
import { uuid } from "../lib/uuid.ts";
import { CardFace, CardItem, type Direction } from "./card.tsx";
import { ColumnView } from "./column.tsx";
import { InlineForm } from "./ui.tsx";

type Move = Extract<Op, { type: "card.move" }>;

/** La columna bajo el puntero; si está fuera de todas, la más cercana en horizontal. */
const columnUnderPointer: CollisionDetection = ({ droppableContainers, pointerCoordinates }) => {
  if (!pointerCoordinates) return [];
  const { x } = pointerCoordinates;
  return droppableContainers
    .flatMap(({ id, rect }) => {
      if (!rect.current) return [];
      const { left, right } = rect.current;
      return [{ id, distance: x < left ? left - x : x > right ? x - right : 0 }];
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 1)
    .map(({ id }) => ({ id }));
};

function preview(board: Board, move: Move | null): Board {
  const decision = move && decide(board, move);
  return decision?.ok ? applyChange(board, decision.change) : board;
}

const anchorOf = (board: Board, card: Card) => {
  const siblings = cardsIn(board, card.columnId);
  return siblings[siblings.findIndex((c) => c.id === card.id) - 1]?.id ?? null;
};

export function BoardView(props: {
  board: Board;
  others: Person[];
  touched: SessionState["touched"];
  dispatch: (op: Op) => boolean;
  onOpenCard: (cardId: string) => void;
}) {
  const { board, dispatch } = props;
  const container = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [addingColumn, setAddingColumn] = useState(false);
  const refocus = useRef<string | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // En táctil hay que mantener pulsado: si no, no se podría desplazar el tablero.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
  );

  // Mientras se arrastra se pinta el resultado que tendría soltar ahí mismo.
  const shown = preview(board, move);
  const columns = columnsOf(shown);
  const draggedCard = dragging ? board.cards[dragging] : undefined;
  useFlip(container);

  // Al cambiar de columna React crea otro botón: hay que devolverle el foco.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const selector = `[data-card-id="${refocus.current}"] button`;
    refocus.current = null;
    const button = container.current?.querySelector<HTMLElement>(selector);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  const onDragMove = ({ active, over }: DragMoveEvent) => {
    const rect = active.rect.current.translated;
    const list = over && document.querySelector<HTMLElement>(`[data-column-id="${over.id}"]`);
    if (!rect || !list) return;
    const center = rect.top + rect.height / 2 - list.getBoundingClientRect().top;
    // Se compara con el centro de las demás tarjetas, sin contar la arrastrada: así el
    // hueco que esta deja no cambia el resultado y la lista no oscila.
    const above = [...list.querySelectorAll<HTMLElement>("[data-card-id]")].filter(
      (el) =>
        el.dataset.cardId !== active.id &&
        el.offsetTop - list.offsetTop + el.offsetHeight / 2 < center,
    );
    const next: Move = {
      type: "card.move",
      cardId: String(active.id),
      toColumnId: String(over.id),
      afterCardId: above.at(-1)?.dataset.cardId ?? null,
    };
    if (next.toColumnId !== move?.toColumnId || next.afterCardId !== move.afterCardId) {
      setMove(next);
    }
  };

  const endDrag = () => {
    setDragging(null);
    setMove(null);
  };

  const nudge = (card: Card, direction: Direction) => {
    const order = columnsOf(board);
    const columnIndex = order.findIndex((c) => c.id === card.columnId);
    const siblings = cardsIn(board, card.columnId);
    const index = siblings.findIndex((c) => c.id === card.id);

    let column = order[columnIndex]!;
    let target = index;
    if (direction === "up") target--;
    else if (direction === "down") target++;
    else {
      const next = order[columnIndex + (direction === "left" ? -1 : 1)];
      if (!next) return setAnnouncement("No hay más columnas en esa dirección.");
      column = next;
    }
    const others = cardsIn(board, column.id).filter((c) => c.id !== card.id);
    if (target < 0 || (column.id === card.columnId && target > others.length)) {
      return setAnnouncement("La tarjeta ya está en el extremo de la columna.");
    }
    target = Math.min(target, others.length);
    const afterCardId = others[target - 1]?.id ?? null;
    refocus.current = card.id;
    dispatch({ type: "card.move", cardId: card.id, toColumnId: column.id, afterCardId });
    setAnnouncement(
      `${card.title}: ${column.title}, posición ${target + 1} de ${others.length + 1}.`,
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={columnUnderPointer}
      // El teclado va por Alt + flechas, con sus propios avisos.
      accessibility={{ announcements: SILENT, screenReaderInstructions: { draggable: "" } }}
      onDragStart={({ active }) => setDragging(String(active.id))}
      onDragMove={onDragMove}
      onDragCancel={endDrag}
      onDragEnd={() => {
        const card = move && board.cards[move.cardId];
        const changed =
          card && (card.columnId !== move.toColumnId || anchorOf(board, card) !== move.afterCardId);
        if (changed) dispatch(move);
        endDrag();
      }}
    >
      <p id="card-help" hidden>
        Intro abre la tarjeta. Alt más flechas la mueve.
      </p>
      <p aria-live="assertive" className="sr-only">
        {announcement}
      </p>
      <main
        className={`min-h-0 flex-1 overflow-auto ${dragging ? "" : "snap-x snap-proximity sm:snap-none"}`}
      >
        <div ref={container} className="relative flex min-h-full w-max min-w-full">
          {columns.map((column, i) => {
            const cards = cardsIn(shown, column.id);
            return (
              <ColumnView
                key={column.id}
                column={column}
                cards={cards}
                isFirst={i === 0}
                isLast={i === columns.length - 1}
                onRename={(title) =>
                  dispatch({ type: "column.rename", columnId: column.id, title })
                }
                onMove={(direction) =>
                  dispatch({
                    type: "column.move",
                    columnId: column.id,
                    afterColumnId: columns[direction === 1 ? i + 1 : i - 2]?.id ?? null,
                  })
                }
                onDelete={() => dispatch({ type: "column.delete", columnId: column.id })}
                onAddCard={(title) =>
                  dispatch({ type: "card.create", cardId: uuid(), columnId: column.id, title })
                }
              >
                {cards.map((card) => (
                  <CardItem
                    key={card.id}
                    card={card}
                    editors={props.others.filter((p) => p.editingCardId === card.id)}
                    touched={props.touched[card.id]}
                    onOpen={() => props.onOpenCard(card.id)}
                    onNudge={(direction) => nudge(card, direction)}
                  />
                ))}
              </ColumnView>
            );
          })}

          <div className="w-[min(82vw,18.5rem)] shrink-0 px-3 pt-2.5">
            {columns.length === 0 && !addingColumn && (
              <p className="mb-3 text-muted">
                El tablero está vacío. Empieza por una columna, por ejemplo «Pendiente».
              </p>
            )}
            {addingColumn ? (
              <InlineForm
                label="Nombre de la columna nueva"
                placeholder="Nombre de la columna"
                submit="Añadir"
                onSubmit={(title) => dispatch({ type: "column.create", columnId: uuid(), title })}
                onCancel={() => setAddingColumn(false)}
              />
            ) : (
              <button
                className="min-h-9 rounded text-muted hover:text-ink"
                onClick={() => setAddingColumn(true)}
              >
                + Añadir columna
              </button>
            )}
          </div>
        </div>
      </main>
      <DragOverlay dropAnimation={reducedMotion() ? null : { duration: 160 }}>
        {draggedCard && <CardFace card={draggedCard} lifted />}
      </DragOverlay>
    </DndContext>
  );
}

const SILENT = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};
