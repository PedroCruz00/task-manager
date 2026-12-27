import { LIMITS } from "@tm/shared";
import { useState } from "react";
import { boardPath, createBoard, getDemo } from "../lib/api.ts";
import { loadRecents } from "../lib/storage.ts";
import { ThemeButton } from "./ui.tsx";

export function Home({ navigate }: { navigate: (to: string) => void }) {
  const [recents] = useState(loadRecents);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async (getLink: () => ReturnType<typeof getDemo>) => {
    setBusy(true);
    setError(null);
    try {
      navigate(boardPath(await getLink()));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo ha fallado. Inténtalo otra vez.");
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto grid max-w-xl gap-10 px-5 py-6 sm:py-10">
      <div className="flex items-center justify-between">
        <span className="font-semibold">task-manager</span>
        <ThemeButton />
      </div>

      <div className="grid gap-3 sm:pt-8">
        <h1 className="text-4xl leading-[1.1] font-semibold tracking-tight text-balance">
          Un tablero, un enlace y todos al mismo tiempo
        </h1>
        <p className="max-w-prose text-lg text-muted">
          Crea un tablero, comparte el enlace y organicen las tareas juntos. Sin registro.
        </p>
      </div>

      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const title = String(new FormData(e.currentTarget).get("title")).trim();
          if (title) void go(() => createBoard(title));
        }}
      >
        <label htmlFor="title" className="font-medium">
          Nombre del tablero
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="title"
            name="title"
            className="field min-h-11 flex-1 basis-56"
            placeholder="Lanzamiento de marzo"
            maxLength={LIMITS.title}
            required
          />
          <button className="btn btn-primary min-h-11" disabled={busy}>
            {busy ? "Abriendo…" : "Crear tablero"}
          </button>
        </div>
        <p className="text-sm text-muted">
          Quien tenga el enlace podrá ver, editar y borrar el tablero.
        </p>
        {error && (
          <p role="alert" className="border-l-2 border-danger pl-3">
            {error}
          </p>
        )}
      </form>

      <div className="grid justify-items-start gap-2 border-t border-line pt-6">
        <h2 className="font-medium">¿Solo quieres probar?</h2>
        <p className="text-muted">
          La demo es pública y se restablece cada cierto tiempo. No escribas nada privado.
        </p>
        <button className="btn" disabled={busy} onClick={() => void go(getDemo)}>
          Abrir la demo
        </button>
      </div>

      {recents.length > 0 && (
        <nav className="grid gap-2 border-t border-line pt-6" aria-labelledby="recents">
          <h2 id="recents" className="font-medium">
            Abiertos en este navegador
          </h2>
          <ul>
            {recents.map((r) => (
              <li key={r.id}>
                <a
                  className="block rounded py-1.5 wrap-anywhere underline decoration-line underline-offset-4 hover:decoration-ink"
                  href={boardPath(r)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    navigate(boardPath(r));
                  }}
                >
                  {r.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </main>
  );
}
