/**
 * Cómo luce el edificio por fuera (con calle y peatones), el estilo de los personajes,
 * el tablero de la pared y las lámparas ambientales de piso.
 */
export const DESIGNS = {
  brick: { name: "Ladrillo industrial" },
  timber: { name: "Casa de madera" },
  bronze: { name: "Torre de bronce" },
  stone: { name: "Salón de piedra" },
} as const;

export const STYLES = {
  film: { name: "Película animada" },
  toys: { name: "Art toys" },
  oversized: { name: "Estilizados" },
  wooden: { name: "Figuras de madera" },
  clankers: { name: "Robots (Clankers)" },
} as const;

export const BOARDS = {
  flaps: { name: "Tablero mecánico (Split-Flap)" },
  screen: { name: "Pantalla moderna" },
} as const;

export type DesignId = keyof typeof DESIGNS;
export type StyleId = keyof typeof STYLES;
export type BoardId = keyof typeof BOARDS;

const chosen = <T extends object>(from: T, id: unknown): keyof T =>
  (typeof id === "string" && Object.hasOwn(from, id) ? id : Object.keys(from)[0]) as keyof T;

export const designOf = (id: unknown): DesignId => chosen(DESIGNS, id);
export const styleOf = (id: unknown): StyleId => chosen(STYLES, id);
export const boardOf = (id: unknown): BoardId => chosen(BOARDS, id);
