import type { Person } from "@tm/shared";
import { useState } from "react";
import { personStyle } from "./card.tsx";
import { Dialog, InlineForm } from "./ui.tsx";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((word) => [...word][0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

const MAX_SHOWN = 5;

export function People(props: {
  people: readonly Person[];
  selfId: string | null;
  name: string;
  onRename: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const self = props.people.find((p) => p.connectionId === props.selfId);
  const sorted = [...props.people].sort((a, b) => Number(b === self) - Number(a === self));
  const hidden = sorted.length - MAX_SHOWN;

  return (
    <>
      <button
        className="flex min-h-9 items-center rounded px-1"
        onClick={() => setOpen(true)}
      >
        <span className="sr-only">
          {props.people.length} en línea. Ver personas y cambiar tu nombre
        </span>
        {sorted.slice(0, MAX_SHOWN).map((p) => (
          <Avatar key={p.connectionId} person={p} />
        ))}
        {hidden > 0 && <span aria-hidden="true" className="ml-2 text-sm text-muted">+{hidden}</span>}
      </button>
      {open && (
        <Dialog label="Personas en el tablero" onClose={() => setOpen(false)}>
          <div className="grid gap-5">
            <h2 className="text-lg font-semibold">En el tablero ahora</h2>
            <ul className="grid gap-2">
              {sorted.map((p) => (
                <li key={p.connectionId} className="flex items-center gap-3">
                  <Avatar person={p} />
                  <span className="wrap-anywhere">
                    {p.name} {p === self && <span className="text-muted">(tú)</span>}
                  </span>
                </li>
              ))}
            </ul>
            <div className="grid gap-1">
              <p className="text-sm text-muted">Tu nombre, tal como lo ven los demás</p>
              <InlineForm
                label="Tu nombre"
                initial={props.name}
                submit="Guardar nombre"
                onSubmit={(name) => props.onRename(name.slice(0, 40))}
                onCancel={() => setOpen(false)}
              />
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Avatar({ person }: { person: Person }) {
  return (
    <span
      aria-hidden="true"
      title={person.name}
      style={personStyle(person.color)}
      className="[&+&]:-ml-1.5 grid size-8 shrink-0 place-items-center rounded-full border-2 border-ground bg-(--person) text-xs font-semibold text-(--on-person)"
    >
      {initials(person.name)}
    </span>
  );
}
