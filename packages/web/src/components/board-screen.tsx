import type { BoardLink } from "@tm/shared";
import { useEffect, useState, useSyncExternalStore } from "react";
import { keepServerAwake, openSocket } from "../lib/api.ts";
import { BoardSession } from "../lib/session.ts";
import { forgetBoard, loadName, rememberBoard, saveName } from "../lib/storage.ts";
import { BoardView } from "./board-view.tsx";
import { CardDialog, type Draft } from "./card-dialog.tsx";
import { Notices } from "./notices.tsx";
import { People } from "./people.tsx";
import { ConfirmButton, InlineForm, Message, ThemeButton } from "./ui.tsx";

export function BoardScreen(props: { link: BoardLink; navigate: (to: string) => void }) {
  const { link, navigate } = props;
  const [name, setName] = useState(loadName);
  const [session] = useState(() => new BoardSession({ link, name, createSocket: openSocket }));
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [openCard, setOpenCard] = useState<{ id: string; draft?: Draft } | null>(null);
  const { board, status } = state;

  useEffect(() => {
    session.connect();
    addEventListener("online", session.retryNow);
    const letItSleep = keepServerAwake();
    return () => {
      letItSleep();
      removeEventListener("online", session.retryNow);
      session.close();
    };
  }, [session]);

  const title = board?.title;
  useEffect(() => {
    if (title === undefined) return;
    document.title = `${title} · task-manager`;
    if (!board?.isDemo) rememberBoard({ ...link, title });
    return () => void (document.title = "task-manager");
  }, [title, board?.isDemo, link]);

  useEffect(() => {
    if (status === "deleted" || status === "no_access") forgetBoard(link.id);
  }, [status, link.id]);

  const open = (id: string, draft?: Draft) => {
    setOpenCard(draft ? { id, draft } : { id });
    session.setPresence({ editingCardId: id });
  };
  const close = () => {
    setOpenCard(null);
    session.setPresence({ editingCardId: null });
  };

  const goHome = (
    <button className="btn" onClick={() => navigate("/")}>
      Ir al inicio
    </button>
  );
  if (status === "no_access") {
    return (
      <Message title="No encontramos este tablero">
        <p>El enlace no es correcto o alguien borró el tablero.</p>
        {goHome}
      </Message>
    );
  }
  if (status === "deleted") {
    return (
      <Message title="Este tablero se ha borrado">
        <p>Una persona con el enlace lo eliminó. No se puede recuperar.</p>
        {goHome}
      </Message>
    );
  }
  if (!board) {
    return status === "offline" ? (
      <Message title="No hay conexión con el servidor">
        <p>Seguimos intentándolo. El tablero se abrirá solo en cuanto responda.</p>
        <div className="flex gap-2">
          <button className="btn btn-primary" onClick={session.retryNow}>
            Reintentar ahora
          </button>
          {goHome}
        </div>
      </Message>
    ) : (
      <Skeleton />
    );
  }

  return (
    <div className="flex h-full flex-col">
      <Header
        title={board.title}
        isDemo={board.isDemo}
        onHome={() => navigate("/")}
        onRename={(t) => session.dispatch({ type: "board.rename", title: t })}
        onDelete={() => session.dispatch({ type: "board.delete" })}
      >
        <People
          people={state.people}
          selfId={state.selfId}
          name={name}
          onRename={(next) => {
            saveName(next);
            setName(next);
            session.setPresence({ name: next });
          }}
        />
      </Header>
      {status === "offline" && (
        <p role="status" className="flex flex-wrap items-center gap-3 bg-ink px-4 py-2 text-ground">
          <span>
            Sin conexión. Puedes seguir trabajando
            {state.pendingCount > 0
              ? `: ${state.pendingCount} ${state.pendingCount === 1 ? "cambio" : "cambios"} por enviar. No cierres la pestaña.`
              : "; los cambios se enviarán al volver."}
          </span>
          <button className="underline underline-offset-2" onClick={session.retryNow}>
            Reintentar ahora
          </button>
        </p>
      )}
      <BoardView
        board={board}
        others={state.people.filter((p) => p.connectionId !== state.selfId)}
        touched={state.touched}
        dispatch={(op) => session.dispatch(op)}
        onOpenCard={open}
      />
      {openCard && (
        <CardDialog
          key={openCard.id}
          board={board}
          cardId={openCard.id}
          draft={openCard.draft}
          dispatch={(op) => session.dispatch(op)}
          onClose={close}
        />
      )}
      <Notices
        board={board}
        rejections={state.rejections}
        onDismiss={(id) => session.dismiss(id)}
        onRecover={open}
      />
    </div>
  );
}

function Header(props: {
  title: string;
  isDemo: boolean;
  onHome: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("Copia el enlace del tablero:", location.href);
    }
  };

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-3 py-2.5">
      <button
        className="rounded text-muted hover:text-ink"
        title="Ir al inicio"
        onClick={props.onHome}
      >
        task-manager /
      </button>
      {editing ? (
        <InlineForm
          label="Nombre del tablero"
          initial={props.title}
          submit="Guardar"
          onSubmit={(t) => t !== props.title && props.onRename(t)}
          onCancel={() => setEditing(false)}
        >
          {!props.isDemo && (
            <ConfirmButton
              label="Borrar tablero"
              confirm="Borrar para todos"
              onConfirm={props.onDelete}
            />
          )}
        </InlineForm>
      ) : (
        <h1 className="min-w-0">
          <button
            className="rounded text-left text-lg leading-tight font-semibold wrap-anywhere"
            title="Editar tablero"
            onClick={() => setEditing(true)}
          >
            {props.title}
          </button>
        </h1>
      )}
      {props.isDemo && <span className="text-sm text-muted">Demo: se restablece sola</span>}
      <div className="ml-auto flex items-center gap-2">
        {props.children}
        <button className="btn" onClick={share}>
          <span aria-live="polite">{copied ? "Enlace copiado" : "Compartir"}</span>
        </button>
        <ThemeButton />
      </div>
    </header>
  );
}

function Skeleton() {
  return (
    <div className="flex h-full flex-col" role="status" aria-label="Cargando el tablero">
      <div className="h-14 border-b border-line" />
      <div className="flex flex-1 overflow-hidden">
        {[3, 2, 1].map((cards) => (
          <div key={cards} className="w-[min(82vw,18.5rem)] shrink-0 border-r border-line p-3 pt-4">
            <div className="mb-4 h-5 w-24 rounded bg-line" />
            {Array.from({ length: cards }, (_, i) => (
              <div key={i} className="mb-2 h-12 rounded border border-line" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
