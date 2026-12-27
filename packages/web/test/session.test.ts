import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOSE, type Op } from "@tm/shared";
import { id, sampleBoard } from "../../shared/test/helpers.ts";
import { BoardSession } from "../src/lib/session.ts";
import { LocalServer } from "./local-server.ts";

const sessions: BoardSession[] = [];
function join(server: LocalServer, name = "Ana") {
  const session = new BoardSession({
    link: { id: server.board.id, secret: "A".repeat(22) },
    name,
    createSocket: server.createSocket,
    retryDelay: () => 5,
  });
  sessions.push(session);
  session.connect();
  return session;
}
afterEach(() => sessions.splice(0).forEach((s) => s.close()));

const online = (s: BoardSession) =>
  vi.waitFor(() => expect(s.getState().status).toBe("online"), { interval: 2 });
const move: Op = { type: "card.move", cardId: id(11), toColumnId: id(2), afterCardId: null };
const columnOf = (s: BoardSession) => s.getState().board?.cards[id(11)]?.columnId;

describe("BoardSession", () => {
  it("pinta el cambio en el acto y la otra persona lo recibe", async () => {
    const server = new LocalServer(sampleBoard());
    const [ana, luis] = [join(server), join(server, "Luis")];
    await Promise.all([online(ana), online(luis)]);
    ana.dispatch(move);
    expect(columnOf(ana)).toBe(id(2));
    expect(ana.getState().pendingCount).toBe(1);
    await vi.waitFor(() => expect(columnOf(luis)).toBe(id(2)));
    expect(ana.getState().pendingCount).toBe(0);
    expect(luis.getState().touched[id(11)]).toBeDefined();
    expect(ana.getState().touched[id(11)]).toBeUndefined();
  });

  it("revierte y avisa cuando el servidor rechaza", async () => {
    const server = new LocalServer(sampleBoard());
    const ana = join(server);
    await online(ana);
    // El servidor pierde la tarjeta sin que Ana lo sepa todavía.
    const { [id(11)]: _gone, ...cards } = server.board.cards;
    server.board = { ...server.board, cards };
    ana.dispatch(move);
    expect(columnOf(ana)).toBe(id(2));
    await vi.waitFor(() => expect(ana.getState().rejections).toHaveLength(1));
    expect(columnOf(ana)).toBe(id(1));
    expect(ana.getState().rejections[0]!.reason).toBe("not_found");
  });

  it("trabaja sin conexión y al volver sincroniza sin duplicar", async () => {
    const server = new LocalServer(sampleBoard());
    const [ana, luis] = [join(server), join(server, "Luis")];
    await Promise.all([online(ana), online(luis)]);
    server.drop();
    expect(ana.getState().status).toBe("offline");
    ana.dispatch(move);
    luis.dispatch({ type: "card.create", cardId: id(20), columnId: id(2), title: "De Luis" });
    await vi.waitFor(() => {
      expect(ana.getState().board).toEqual(server.board);
      expect(luis.getState().board).toEqual(server.board);
      expect(server.events).toHaveLength(2);
    });
    expect(ana.getState().pendingCount).toBe(0);
  });

  it("si se pierde solo la confirmación, reenviar no repite la acción", async () => {
    const server = new LocalServer(sampleBoard());
    const ana = join(server);
    await online(ana);
    ana.dispatch({ type: "card.create", cardId: id(21), columnId: id(1), title: "Única" });
    await Promise.resolve(); // el servidor ya la procesó; la respuesta sigue en vuelo
    expect(server.events).toHaveLength(1);
    expect(ana.getState().pendingCount).toBe(1);
    server.drop();
    await online(ana);
    await vi.waitFor(() => expect(ana.getState().pendingCount).toBe(0));
    expect(server.events).toHaveLength(1);
    expect(ana.getState().rejections).toEqual([]);
  });

  it("no reintenta si el enlace no da acceso", async () => {
    const server = new LocalServer(sampleBoard());
    const ana = join(server);
    await online(ana);
    server.drop(CLOSE.noAccess);
    await new Promise((r) => setTimeout(r, 20));
    expect(ana.getState().status).toBe("no_access");
  });
});
