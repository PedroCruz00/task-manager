import { describe, expect, it } from "vitest";
import { applyChange, type Board, cardsIn, decide, LIMITS, type Op } from "../src/index.ts";
import { id, sampleBoard } from "./helpers.ts";

function run(board: Board, ...ops: Op[]): Board {
  return ops.reduce((current, op) => {
    const decision = decide(current, op);
    if (!decision.ok) throw new Error(`rechazada: ${decision.reason}`);
    return applyChange(current, decision.change);
  }, board);
}
const titles = (board: Board, column: number) => cardsIn(board, id(column)).map((c) => c.title);
const move = (card: number, column: number, after: number | null): Op => ({
  type: "card.move",
  cardId: id(card),
  toColumnId: id(column),
  afterCardId: after === null ? null : id(after),
});

describe("mover tarjetas", () => {
  it("reordena dentro de la columna y entre columnas", () => {
    const board = run(sampleBoard(), move(13, 1, null), move(11, 2, null));
    expect(titles(board, 1)).toEqual(["Tarjeta 13", "Tarjeta 12"]);
    expect(titles(board, 2)).toEqual(["Tarjeta 11"]);
  });

  it("solo cambia la tarjeta movida", () => {
    const before = sampleBoard();
    const after = run(before, move(13, 1, 11));
    expect(after.cards[id(11)]).toBe(before.cards[id(11)]);
    expect(after.cards[id(12)]).toBe(before.cards[id(12)]);
  });

  it("dos movimientos de la misma tarjeta: manda el último en llegar", () => {
    const board = run(sampleBoard(), move(11, 2, null), move(11, 1, 13));
    expect(titles(board, 1)).toEqual(["Tarjeta 12", "Tarjeta 13", "Tarjeta 11"]);
    expect(titles(board, 2)).toEqual([]);
  });

  it("si el ancla se fue a otra columna, la tarjeta va al final", () => {
    const board = run(sampleBoard(), move(12, 2, null), move(11, 1, 12));
    expect(titles(board, 1)).toEqual(["Tarjeta 13", "Tarjeta 11"]);
  });

  it("rechaza mover una tarjeta borrada o hacia una columna borrada", () => {
    const noCard = run(sampleBoard(), { type: "card.delete", cardId: id(11) });
    expect(decide(noCard, move(11, 2, null))).toEqual({ ok: false, reason: "not_found" });
    const noColumn = run(sampleBoard(), { type: "column.delete", columnId: id(2) });
    expect(decide(noColumn, move(11, 2, null))).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("editar tarjetas", () => {
  const edit = (title: string, baseVersion: number): Op => ({
    type: "card.edit",
    cardId: id(11),
    baseVersion,
    title,
    description: "",
  });

  it("rechaza la segunda edición si partía de un texto antiguo", () => {
    const board = run(sampleBoard(), edit("De Ana", 1));
    expect(decide(board, edit("De Luis", 1))).toEqual({ ok: false, reason: "stale" });
    expect(board.cards[id(11)]!.title).toBe("De Ana");
  });

  it("mover la tarjeta no invalida una edición en curso", () => {
    const board = run(sampleBoard(), move(11, 2, null), edit("Nuevo", 1));
    expect(board.cards[id(11)]).toMatchObject({ title: "Nuevo", columnId: id(2) });
  });
});

describe("columnas y límites", () => {
  it("borrar una columna borra sus tarjetas", () => {
    const board = run(sampleBoard(), { type: "column.delete", columnId: id(1) });
    expect(board.cards).toEqual({});
  });

  it("mueve columnas", () => {
    const board = run(sampleBoard(), {
      type: "column.move",
      columnId: id(2),
      afterColumnId: null,
    });
    expect(board.columns[id(2)]!.position < board.columns[id(1)]!.position).toBe(true);
  });

  it("aplica el máximo de columnas", () => {
    let board = sampleBoard();
    for (let n = 3; n <= LIMITS.columns; n++) {
      board = run(board, { type: "column.create", columnId: id(n), title: `C${n}` });
    }
    const extra: Op = { type: "column.create", columnId: id(99), title: "Una más" };
    expect(decide(board, extra)).toEqual({ ok: false, reason: "limit" });
  });

  it("no permite borrar el tablero de demostración", () => {
    const demo = { ...sampleBoard(), isDemo: true };
    expect(decide(demo, { type: "board.delete" }).ok).toBe(false);
  });
});
