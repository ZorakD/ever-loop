export type BoardId = "flaps" | "screen";

/** The board of a classic train station / airport: letters per row, and rows. */
export const COLUMNS = 22;
export const ROWS = 6;
/** Not a letter: a flap lit in the amber color of active work. */
export const LIT = "\u0001";
/** What a flap shows on the way to its letter (including Spanish letters). */
export const LETTERS = "ABCDEFGHIJKLMNÑOPQRSTUVWXYZÁÉÍÓÚ0123456789";

function linesOf(text: string): string[] {
  const words = text
    .toUpperCase()
    .replace(/[^\p{L}\p{N}.,:;!?'’"%$€£&/+()#–—-]/gu, " ")
    .split(" ")
    .filter(Boolean);
  const lines: string[] = [];
  for (const word of words.flatMap((w) => w.match(new RegExp(`.{1,${COLUMNS}}`, "gu"))!)) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (!lines.length || longer.length > COLUMNS) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  return lines;
}

/**
 * Every letter of the board, row after row: when and on what in the first one, below it what was said.
 * What does not fit is on further pages.
 */
export function flapsFor({ lit, when, title, text }: { lit: boolean; when: string; title: string; text: string }): string[] {
  const left = `${lit ? `${LIT} ` : ""}${when.toUpperCase()}`;
  let name = linesOf(title).join(" ");
  while (name && left.length + 1 + name.length > COLUMNS) name = name.includes(" ") ? name.slice(0, name.lastIndexOf(" ")) : "";
  const first = left + name.padStart(Math.max(0, COLUMNS - left.length));
  const lines = linesOf(text);
  const gap = lines.length === ROWS - 1 ? [] : [""];
  const each = ROWS - 1 - gap.length;
  return Array.from({ length: Math.max(1, Math.ceil(lines.length / each)) }, (_, page) => {
    const rows = [first, ...gap, ...lines.slice(page * each, (page + 1) * each)];
    return Array.from({ length: ROWS }, (_, i) => (rows[i] ?? "").slice(0, COLUMNS).padEnd(COLUMNS)).join("");
  });
}
