import { type RefObject, useLayoutEffect, useRef } from "react";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Anima cada tarjeta desde donde estaba hasta donde está (técnica FLIP).
 * Sirve igual para los movimientos propios y para los de otras personas.
 * Mide con offsetTop/offsetLeft, que ignoran el scroll y las animaciones en curso.
 */
export function useFlip(container: RefObject<HTMLElement | null>) {
  const previous = useRef(new Map<string, { x: number; y: number }>());

  useLayoutEffect(() => {
    const current = new Map<string, { x: number; y: number }>();
    const animate = !reducedMotion();
    for (const el of container.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? []) {
      const id = el.dataset.cardId!;
      const now = { x: el.offsetLeft, y: el.offsetTop };
      current.set(id, now);
      const before = previous.current.get(id);
      if (!animate || !before || (before.x === now.x && before.y === now.y)) continue;
      el.animate(
        [{ transform: `translate(${before.x - now.x}px, ${before.y - now.y}px)` }, {}],
        { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
    }
    previous.current = current;
  });
}
