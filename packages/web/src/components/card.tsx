import { useDraggable } from "@dnd-kit/core";
import type { Card, Person } from "@tm/shared";
import type { CSSProperties } from "react";

export const personStyle = (color: number) =>
  ({ "--person": `var(--p${color})` }) as CSSProperties;

export type Direction = "up" | "down" | "left" | "right";
const ARROWS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

export function CardItem(props: {
  card: Card;
  editors: Person[];
  touched: { color: number; seq: number } | undefined;
  onOpen: () => void;
  onNudge: (direction: Direction) => void;
}) {
  const { card, editors, touched } = props;
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: card.id });

  return (
    <li ref={setNodeRef} data-card-id={card.id} className={isDragging ? "opacity-35" : ""}>
      <button
        {...listeners}
        aria-describedby="card-help"
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
        className="block w-full rounded text-left select-none [-webkit-touch-callout:none]"
        onClick={props.onOpen}
        onKeyDown={(e) => {
          const direction = ARROWS[e.key];
          if (!e.altKey || !direction) return;
          e.preventDefault();
          props.onNudge(direction);
        }}
      >
        {/* Cambiar la clave reinicia el destello con cada cambio ajeno. */}
        <CardFace key={touched?.seq} card={card} editors={editors} touched={touched} />
      </button>
    </li>
  );
}

export function CardFace(props: {
  card: Card;
  editors?: Person[];
  touched?: { color: number } | undefined;
  lifted?: boolean;
}) {
  const { card, editors = [], touched } = props;
  const color = editors[0]?.color ?? touched?.color;
  return (
    <span
      style={color === undefined ? undefined : personStyle(color)}
      className={[
        "block rounded border bg-surface px-3 py-2.5",
        editors.length ? "border-(--person)" : "border-line hover:border-muted",
        touched ? "touched" : "",
        props.lifted ? "rotate-1 shadow-lg" : "",
      ].join(" ")}
    >
      <span className="block font-medium wrap-anywhere">{card.title}</span>
      {card.description && (
        <span className="mt-1 line-clamp-2 text-sm wrap-anywhere text-muted">
          {card.description}
        </span>
      )}
      {editors.length > 0 && (
        <span className="mt-2 block text-sm font-medium text-(--person)">
          {editors.map((p) => p.name).join(", ")} {editors.length > 1 ? "editan" : "edita"} ahora
        </span>
      )}
    </span>
  );
}
