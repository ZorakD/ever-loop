import type { Asked } from "./node/http.ts";
import { ask, NoAnswer } from "./way.ts";

/**
 * Service worker that forwards `/api/*`, `/files/*`, and `/google` (Google Calendar OAuth
 * callback) to the active shared office worker (`worker.ts`).
 */

interface WorkerScope extends EventTarget {
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
    matchAll(o: { type: "window"; includeUncontrolled: boolean }): Promise<Array<{ postMessage(message: unknown): void }>>;
  };
}
interface FetchEvent extends Event {
  request: Request;
  respondWith(r: Promise<Response>): void;
  waitUntil(p: Promise<unknown>): void;
}
const me = self as unknown as WorkerScope;

me.addEventListener("install", (e) => (e as FetchEvent).waitUntil(me.skipWaiting()));
me.addEventListener("activate", (e) => (e as FetchEvent).waitUntil(me.clients.claim()));

let way: MessagePort | null = null;
let arrived = (): void => {};

me.addEventListener("message", (e) => {
  const { data, ports, source } = e as MessageEvent<"way" | "claim">;
  if (data === "claim") return void me.clients.claim();
  way = ports[0]!;
  arrived();
  (source as unknown as { postMessage(m: unknown): void } | null)?.postMessage("taken");
});

async function another(): Promise<MessagePort | null> {
  const pages = await me.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (!pages.length) return null;
  way = null;
  const come = new Promise<void>((r) => (arrived = r));
  for (const page of pages) page.postMessage("way?");
  await Promise.race([come, new Promise((r) => setTimeout(r, 3_000))]);
  return way;
}

const CLOSED = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>EverLoop Studio</title>
<style>:root{color-scheme:light dark}body{display:grid;place-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;font:17px/1.5 system-ui,sans-serif;background:light-dark(#dde3e6,#171412);color:light-dark(#191e26,#f6f1ea)}h1{margin:0 0 6px;font-size:28px;line-height:1.2;letter-spacing:-.02em}p{margin:0;max-width:36ch}a{color:inherit}</style>
<h1>El estudio está cerrado</h1><p><a href="/">Ábrelo aquí</a> y vuelve a intentarlo.</p></html>`;

async function answer(request: Request): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const asked: Asked = {
    method: request.method,
    url: pathname + search,
    headers: Object.fromEntries(request.headers),
    body: request.method === "GET" ? null : await request.blob(),
  };
  for (const find of [async () => way, another]) {
    const port = await find();
    if (!port) continue;
    try {
      return await ask((what, back) => port.postMessage(what, [back]), asked, request.signal);
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
    }
  }
  return new Response(CLOSED, {
    status: 503,
    headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });
}

const CLOUD_API = /^\/api\/(google-oauth|qr-relay|email-auth)(?:\/|$)/;

me.addEventListener("fetch", (event) => {
  const e = event as FetchEvent;
  const { pathname, origin } = new URL(e.request.url);
  if (origin !== location.origin || CLOUD_API.test(pathname) || !/^\/(api\/|files\/|google$)/.test(pathname)) return;
  if (e.request.mode === "navigate" && e.request.method !== "GET") return;
  e.respondWith(answer(e.request));
});
