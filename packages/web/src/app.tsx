import { BoardLink } from "@tm/shared";
import { useEffect, useState } from "react";
import { BoardScreen } from "./components/board-screen.tsx";
import { Home } from "./components/home.tsx";
import { Message } from "./components/ui.tsx";

/** Dos pantallas no justifican una librería de rutas. */
export function App() {
  const [url, setUrl] = useState(() => location.href);

  useEffect(() => {
    const sync = () => setUrl(location.href);
    addEventListener("popstate", sync);
    addEventListener("hashchange", sync);
    return () => {
      removeEventListener("popstate", sync);
      removeEventListener("hashchange", sync);
    };
  }, []);

  const navigate = (to: string) => {
    history.pushState(null, "", to);
    setUrl(location.href);
  };

  const { pathname, hash } = new URL(url);
  if (pathname === "/") return <Home navigate={navigate} />;

  const link = BoardLink.safeParse({
    id: /^\/b\/([^/]+)$/.exec(pathname)?.[1],
    secret: hash.slice(1),
  });
  if (link.success) return <BoardScreen key={link.data.id} link={link.data} navigate={navigate} />;

  return (
    <Message title="Este enlace no está completo">
      <p>Pide a quien te lo envió que lo copie de nuevo con el botón «Compartir».</p>
      <button className="btn" onClick={() => navigate("/")}>
        Ir al inicio
      </button>
    </Message>
  );
}
