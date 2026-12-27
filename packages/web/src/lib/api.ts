import { BoardLink } from "@tm/shared";
import type { Socket } from "./session.ts";

async function request(path: string, init?: RequestInit): Promise<BoardLink> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Error("No hay conexión con el servidor. Revisa tu red e inténtalo de nuevo.");
  }
  if (response.status === 429) {
    throw new Error("Has creado muchos tableros seguidos. Espera un minuto y vuelve a intentarlo.");
  }
  if (!response.ok) throw new Error("El servidor no ha podido responder. Inténtalo de nuevo.");
  return BoardLink.parse(await response.json());
}

export const createBoard = (title: string) =>
  request("/api/boards", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
export const getDemo = () => request("/api/demo");

/** El secreto va en el fragmento: el navegador no lo envía en ninguna petición HTTP. */
export const boardPath = ({ id, secret }: BoardLink) => `/b/${id}#${secret}`;

export const openSocket = (): Socket =>
  new WebSocket(`${location.origin.replace(/^http/, "ws")}/ws`) as Socket;

/**
 * Azure Container Apps apaga la instancia según las peticiones HTTP recientes y no cuenta
 * los WebSockets abiertos. Una petición por minuto evita que lo haga con gente mirando;
 * con la pestaña oculta no se envía, y así el servidor puede dormir.
 */
export function keepServerAwake(): () => void {
  const timer = setInterval(() => {
    if (!document.hidden) fetch("/health").catch(() => undefined);
  }, 60_000);
  return () => clearInterval(timer);
}
