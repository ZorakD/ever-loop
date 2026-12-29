import { Buffer } from "./buffer.ts";

/** Node globals & CORS-safe Anthropic fetch adapter for browser worker execution. */

export const ROOT = "/ever-loop";

const nothing = () => {};
const terminal = { isTTY: false, columns: 110, write: () => true, on: nothing, once: nothing, off: nothing };
const process = {
  pid: 1,
  env: { EVERLOOP_SITE: location.origin } as Record<string, string | undefined>,
  argv: ["node", "everloop"],
  platform: "linux",
  versions: { node: "24.0.0" },
  version: "v24.0.0",
  execArgv: [],
  cwd: () => ROOT,
  exit: nothing,
  on: nothing,
  once: nothing,
  off: nothing,
  emitWarning: nothing,
  nextTick: (run: (...a: unknown[]) => void, ...a: unknown[]) => queueMicrotask(() => run(...a)),
  stdin: terminal,
  stdout: terminal,
  stderr: terminal,
};

Object.assign(globalThis, { Buffer, process, global: globalThis });
Object.defineProperty(Number.prototype, "unref", {
  value(this: number) {
    return Number(this);
  },
  configurable: true,
});

const ANTHROPIC = "https://api.anthropic.com";
const DIRECT = /^\/v1\/(messages|models)(\/|$)/;

const plain = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const asked = input instanceof Request ? input : null;
  let url = new URL(asked?.url ?? String(input), location.origin);
  const headers = new Headers(init?.headers ?? asked?.headers);
  headers.delete("user-agent");
  if (url.origin === ANTHROPIC) {
    headers.set("anthropic-dangerous-direct-browser-access", "true");
    if (!DIRECT.test(url.pathname)) url = new URL(`/anthropic${url.pathname}${url.search}`, location.origin);
  }
  return plain(asked ? new Request(url, asked) : url, {
    ...init,
    headers,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    ...(url.origin === location.origin && !url.pathname.startsWith("/anthropic") ? {} : { cache: "no-store" }),
  });
};
