import type { Board } from "../src/index.ts";

/** UUID v4 válido y legible: id(1) -> 00000000-0000-4000-8000-000000000001 */
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Columnas 1 y 2; tarjetas 11, 12 y 13 en la primera. */
export function sampleBoard(): Board {
  const card = (n: number, position: string) => ({
    id: id(n),
    columnId: id(1),
    title: `Tarjeta ${n}`,
    description: "",
    position,
    contentVersion: 1,
  });
  return {
    id: id(100),
    title: "Tablero",
    isDemo: false,
    columns: {
      [id(1)]: { id: id(1), title: "Pendiente", position: "V" },
      [id(2)]: { id: id(2), title: "Hecho", position: "W" },
    },
    cards: { [id(11)]: card(11, "V"), [id(12)]: card(12, "W"), [id(13)]: card(13, "X") },
  };
}
