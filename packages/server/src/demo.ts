import type { Board, BoardLink } from "@tm/shared";
import { randomUUID } from "node:crypto";
import { commit, hashSecret } from "./boards.ts";
import { type Pool, transaction } from "./db.ts";

/** El enlace de la demo es público a propósito: esto no es un secreto. */
export const DEMO: BoardLink = {
  id: "de300000-0000-4000-8000-000000000001",
  secret: "demo-publica-no-secret",
};

const TITLE = "Mudanza de la oficina";
const SEED: [column: string, cards: [title: string, description: string][]][] = [
  [
    "Pendiente",
    [
      ["Contratar el internet del local nuevo", "Pedir fecha de instalación antes de firmar."],
      ["Avisar a los clientes del cambio de dirección", ""],
      ["Repartir los puestos", "Quien trabaja con audio, lejos de la entrada."],
    ],
  ],
  [
    "En curso",
    [
      ["Comparar tres empresas de mudanzas", "Faltan los precios de la tercera."],
      ["Inventario de equipos", "Monitores y sillas listos. Queda el cuarto de redes."],
    ],
  ],
  [
    "En revisión",
    [["Plano de la sala de reuniones", "¿Cabe la mesa grande sin tapar la salida?"]],
  ],
  ["Hecho", [["Firmar el contrato de alquiler", ""], ["Elegir la fecha: un viernes", ""]]],
];

/**
 * Restablece la demo si le toca. La hora vive en la base, no en un temporizador:
 * funciona igual si el servidor estuvo apagado o si hay dos instancias a la vez.
 */
export function resetDemoIfDue(pool: Pool, everyMinutes: number): Promise<boolean> {
  return transaction(pool, async (client) => {
    await client.query(
      `INSERT INTO boards (id, secret_hash, title, is_demo) VALUES ($1, $2, $3, true)
       ON CONFLICT (id) DO NOTHING`,
      [DEMO.id, hashSecret(DEMO.secret), TITLE],
    );
    const { rowCount } = await client.query(
      `UPDATE boards SET title = $2, seq = seq + 1, reset_at = now()
        WHERE id = $1 AND (reset_at IS NULL OR reset_at <= now() - make_interval(secs => $3))`,
      [DEMO.id, TITLE, everyMinutes * 60],
    );
    if (rowCount === 0) return false;

    await client.query("DELETE FROM columns WHERE board_id = $1", [DEMO.id]);
    await client.query("DELETE FROM board_events WHERE board_id = $1", [DEMO.id]);
    let board: Board = { id: DEMO.id, title: TITLE, isDemo: true, columns: {}, cards: {} };
    for (const [title, cards] of SEED) {
      const columnId = randomUUID();
      board = await commit(client, board, { type: "column.create", columnId, title });
      for (const [cardTitle, description] of cards) {
        const cardId = randomUUID();
        board = await commit(client, board, {
          type: "card.create",
          cardId,
          columnId,
          title: cardTitle,
        });
        if (!description) continue;
        board = await commit(client, board, {
          type: "card.edit",
          cardId,
          baseVersion: 1,
          title: cardTitle,
          description,
        });
      }
    }
    return true;
  });
}
