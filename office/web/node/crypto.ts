import { sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Buffer } from "./buffer.ts";

/** Synchronous SHA-256 / SHA-1 and WebCrypto random helpers for PKCE Google OAuth and GitHub Vault blob SHAs. */

type Data = string | Uint8Array;
const bytes = (data: Data): Uint8Array =>
  typeof data === "string" ? Buffer.from(data, "utf8") : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

export function createHash(kind: "sha256" | "sha1") {
  const h = { sha256, sha1 }[kind].create();
  const hash = {
    update(data: Data) {
      h.update(bytes(data));
      return hash;
    },
    digest(encoding?: BufferEncoding): any {
      const b = Buffer.from(h.digest());
      return encoding ? b.toString(encoding) : b;
    },
  };
  return hash;
}

export const randomBytes = (n: number): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const randomUUID = (): string => crypto.randomUUID();
