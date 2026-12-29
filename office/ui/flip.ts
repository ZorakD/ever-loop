import { useCallback, useRef } from "react";

/**
 * Animación FLIP ligera (GPU `translate`) para que al soltar un post-it o misión,
 * las demás tarjetas se deslicen suavemente hacia su nueva posición en 0ms — y si
 * falla el guardado, se devuelvan con la misma animación suave.
 */
export function useFlipContainer<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const rects = useRef(new Map<string, DOMRect>());
  const pending = useRef(false);

  const snapshot = useCallback(() => {
    const root = ref.current;
    rects.current.clear();
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>("[data-flip-id]")) {
      const id = el.dataset.flipId;
      if (id) rects.current.set(id, el.getBoundingClientRect());
    }
    pending.current = true;
  }, []);

  const play = useCallback(() => {
    if (!pending.current) return;
    pending.current = false;
    const root = ref.current;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>("[data-flip-id]")) {
      const id = el.dataset.flipId;
      const prev = id ? rects.current.get(id) : undefined;
      if (!prev || typeof el.animate !== "function") continue;
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) continue;
      el.animate(
        [{ translate: `${dx.toFixed(1)}px ${dy.toFixed(1)}px` }, { translate: "0px 0px" }],
        { duration: 230, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
    rects.current.clear();
  }, []);

  return { ref, snapshot, play };
}
