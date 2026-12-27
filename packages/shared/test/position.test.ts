import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { byPosition, keyBetween, positionAfter } from "../src/index.ts";

describe("keyBetween", () => {
  it("genera claves a ambos lados y en medio", () => {
    const first = keyBetween(null, null);
    expect(keyBetween(null, first) < first).toBe(true);
    expect(keyBetween(first, null) > first).toBe(true);
  });

  it("rechaza límites invertidos o iguales", () => {
    expect(() => keyBetween("W", "V")).toThrow(RangeError);
    expect(() => keyBetween("V", "V")).toThrow(RangeError);
  });

  it("mantiene el orden para cualquier secuencia de inserciones", async () => {
    await fc.assert(
      fc.property(fc.array(fc.nat(), { maxLength: 200 }), (choices) => {
        const keys: string[] = [];
        for (const choice of choices) {
          const at = choice % (keys.length + 1);
          keys.splice(at, 0, keyBetween(keys[at - 1] ?? null, keys[at] ?? null));
        }
        expect(keys).toEqual([...keys].sort((a, b) => (a < b ? -1 : 1)));
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys.every((k) => !k.endsWith("0"))).toBe(true);
      }),
    );
  });

  it("añadir 500 veces al final mantiene claves cortas", () => {
    let last = keyBetween(null, null);
    for (let i = 1; i < 500; i++) last = keyBetween(last, null);
    expect(last.length).toBeLessThanOrEqual(20);
  });

  it("insertar 500 veces en el mismo hueco crece de forma lineal y acotada", () => {
    const low = "V";
    let high = "W";
    for (let i = 0; i < 500; i++) high = keyBetween(low, high);
    expect(high > low).toBe(true);
    expect(high.length).toBeLessThanOrEqual(20);
  });
});

describe("positionAfter", () => {
  const siblings = [
    { id: "a", position: "V" },
    { id: "b", position: "W" },
  ];

  it("coloca al principio, en medio y al final", () => {
    expect(positionAfter(siblings, null) < "V").toBe(true);
    const middle = positionAfter(siblings, "a");
    expect(middle > "V" && middle < "W").toBe(true);
    expect(positionAfter(siblings, "b") > "W").toBe(true);
  });

  it("va al final si el ancla ya no existe", () => {
    expect(positionAfter(siblings, "borrada") > "W").toBe(true);
  });

  it("funciona en una lista vacía", () => {
    expect(positionAfter([], null)).toBe(keyBetween(null, null));
  });

  it("desempata por id si dos posiciones coinciden", () => {
    const tied = [{ id: "b", position: "V" }, { id: "a", position: "V" }];
    expect(tied.sort(byPosition).map((t) => t.id)).toEqual(["a", "b"]);
  });
});
