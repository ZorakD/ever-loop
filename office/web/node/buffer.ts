import { Buffer as Plain } from "buffer/index.js";

/** Browser Buffer shim with `base64url` support. */

type Encoding = BufferEncoding | undefined;
const toString = Plain.prototype.toString as (this: Buffer, encoding?: string, start?: number, end?: number) => string;
Plain.prototype.toString = function (this: Buffer, encoding?: Encoding, start?: number, end?: number): string {
  if (encoding !== "base64url") return toString.call(this, encoding, start, end);
  return toString.call(this, "base64", start, end).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
} as typeof Plain.prototype.toString;

const from = Plain.from as unknown as (value: unknown, encoding?: unknown, length?: unknown) => Buffer;
Plain.from = ((value: unknown, encoding?: unknown, length?: unknown) =>
  from(value, encoding === "base64url" ? "base64" : encoding, length)) as unknown as typeof Plain.from;

export const Buffer = Plain as unknown as typeof globalThis.Buffer;
export type Buffer = globalThis.Buffer;
