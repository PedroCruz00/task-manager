/** Mide cuánto crecen las claves de orden. Uso: npx tsx scripts/key-growth.ts */
import { keyBetween } from "../packages/shared/src/position.ts";

const MOVES = 1000;

let last = keyBetween(null, null);
for (let i = 1; i < MOVES; i++) last = keyBetween(last, null);

let high = "W";
for (let i = 0; i < MOVES; i++) high = keyBetween("V", high);

// Peor caso: cada inserción cae entre las dos anteriores, alternando de lado.
let [low, top] = ["V", "W"];
let longest = 0;
for (let i = 0; i < MOVES; i++) {
  const middle = keyBetween(low, top);
  if (i % 2) low = middle;
  else top = middle;
  longest = Math.max(longest, middle.length);
}

console.log(`Longitud de la clave tras ${MOVES} inserciones`);
console.log(`  siempre al final:            ${last.length}`);
console.log(`  siempre en el mismo hueco:   ${high.length}`);
console.log(`  peor caso, alternando lados: ${longest}`);
