/**
 * Claves de orden fraccionarias.
 *
 * Cada clave es la parte decimal de un número en base 62 dentro de (0, 1): "V" es 0.V.
 * Entre dos claves siempre cabe otra, así que mover un elemento solo cambia su clave.
 *
 * El alfabeto está en orden ASCII: comparar con `<` en JavaScript y con COLLATE "C"
 * en PostgreSQL da el mismo resultado. Ninguna clave termina en "0", porque "V" y "V0"
 * serían el mismo número y no cabría nada entre ellas.
 */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

const digitAt = (key: string, i: number) => (i < key.length ? DIGITS.indexOf(key[i]!) : 0);

/** Clave estrictamente entre `before` y `after`; `null` significa sin límite por ese lado. */
export function keyBetween(before: string | null, after: string | null): string {
  if (before !== null && after !== null && before >= after) {
    throw new RangeError(`Límites de orden no válidos: "${before}" >= "${after}"`);
  }
  return between(before ?? "", after);
}

function between(a: string, b: string | null): string {
  if (b !== null) {
    let common = 0;
    while (common < b.length && digitAt(a, common) === digitAt(b, common)) common++;
    if (common > 0) return b.slice(0, common) + between(a.slice(common), b.slice(common));
  }

  const low = digitAt(a, 0);
  const high = b === null ? BASE : digitAt(b, 0);

  if (high - low > 1) {
    // En los extremos avanzamos de uno en uno en vez de partir por la mitad: añadir
    // al final es lo más habitual y así la clave crece mucho más despacio.
    if (a === "" && b === null) return DIGITS[BASE >> 1]!;
    if (b === null) return DIGITS[low + 1]!;
    if (a === "") return DIGITS[high - 1]!;
    return DIGITS[(low + high) >> 1]!;
  }
  // Dígitos contiguos: si `b` tiene más cifras, su primera cifra sola ya es menor que `b`.
  if (b !== null && b.length > 1) return b[0]!;
  return DIGITS[low]! + between(a.slice(1), null);
}

export interface Positioned {
  id: string;
  position: string;
}

/** Orden total: el id desempata, para que todos los clientes ordenen igual pase lo que pase. */
export function byPosition(a: Positioned, b: Positioned): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Posición para colocar un elemento justo detrás de `afterId` (`null` = al principio).
 * Si el ancla ya no está, porque otra persona la movió o la borró, va al final.
 * `siblings` no debe incluir el elemento que se mueve.
 */
export function positionAfter(siblings: readonly Positioned[], afterId: string | null): string {
  const sorted = [...siblings].sort(byPosition);
  let index = sorted.length - 1;
  if (afterId === null) index = -1;
  else {
    const found = sorted.findIndex((s) => s.id === afterId);
    if (found !== -1) index = found;
  }
  return keyBetween(sorted[index]?.position ?? null, sorted[index + 1]?.position ?? null);
}
