import type { Asked } from "./node/http.ts";

/** Active tabs in which EverLoop Studio is open. */

export type FromPage =
  | { page: string }
  | { ask: Asked }
  | { serve: MessagePort }
  | { clicked: true }
  | { leave: true };

export type ToPage = { built: number } | { open: string } | { left: true } | { reload: true };

export interface Page {
  tell(m: ToPage): void;
}

export const pages = new Set<Page>();
const gone = new Set<(page: Page) => void>();

export function pageClosed(page: Page): void {
  pages.delete(page);
  for (const tell of gone) tell(page);
}

export const onClosed = (tell: (page: Page) => void): void => void gone.add(tell);

export function used(page: Page): void {
  if (!pages.delete(page)) return;
  pages.add(page);
}

export const inUse = (): Page | null => [...pages].at(-1) ?? null;

export function openPlace(path: string): void {
  inUse()?.tell({
    open: /^https?:/.test(path) ? path : `/files${path.split("/").map(encodeURIComponent).join("/")}`,
  });
}
