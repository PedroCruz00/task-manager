import { type ReactNode, useEffect, useRef, useState } from "react";
import { saveTheme } from "../lib/storage.ts";

export function Message({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="grid h-full place-items-center p-6">
      <div className="grid max-w-sm justify-items-start gap-4">
        <h1 className="text-2xl leading-tight font-semibold">{title}</h1>
        <div className="grid justify-items-start gap-4 text-muted">{children}</div>
      </div>
    </main>
  );
}

export function ThemeButton() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme);
  const next = theme === "dark" ? "light" : "dark";
  const label = next === "dark" ? "Usar tema oscuro" : "Usar tema claro";
  return (
    <button
      className="btn w-9 px-0"
      aria-label={label}
      title={label}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        saveTheme(next);
        setTheme(next);
      }}
    >
      <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" />
      </svg>
    </button>
  );
}

/** Borrar pide una segunda pulsación en el mismo sitio, sin abrir otra ventana. */
export function ConfirmButton(props: { label: string; confirm: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-danger"
      onBlur={() => setArmed(false)}
      onClick={() => (armed ? props.onConfirm() : setArmed(true))}
    >
      {armed ? props.confirm : props.label}
    </button>
  );
}

/** <dialog> nativo: atrapa el foco, cierra con Escape y devuelve el foco al salir. */
export function Dialog(props: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={props.label}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-auto rounded-lg border border-line bg-surface p-5 text-ink"
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      {props.children}
    </dialog>
  );
}

/** Texto que se edita en el sitio: Intro guarda, Escape cancela. */
export function InlineForm(props: {
  label: string;
  initial?: string;
  submit: string;
  placeholder?: string;
  keepOpen?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const value = input.current!.value.trim();
        if (value) props.onSubmit(value);
        if (value && props.keepOpen) input.current!.value = "";
        else props.onCancel();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        props.onCancel();
      }}
    >
      <input
        ref={input}
        autoFocus
        className="field"
        aria-label={props.label}
        placeholder={props.placeholder}
        defaultValue={props.initial}
        maxLength={200}
      />
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary">{props.submit}</button>
        <button type="button" className="btn" onClick={props.onCancel}>
          Cancelar
        </button>
        {props.children}
      </div>
    </form>
  );
}
