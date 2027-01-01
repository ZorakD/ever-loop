import type { Asked } from "./node/http.ts";
import { type FromPage, type ToPage } from "./pages.ts";
import { ask } from "./way.ts";

/**
 * Browser boot script injected into index.html for web/Vercel builds:
 * connects to the shared office worker (`office.js`) and service worker (`sw.js`),
 * routing `/api/*` and `/files/*` requests directly inside the visitor's browser.
 */

declare const BUILT: number;

function start(): MessagePort {
  if ("SharedWorker" in window) return new SharedWorker("/office.js", "everloop").port;
  const { port1, port2 } = new MessageChannel();
  new Worker("/office.js", { name: "everloop" }).postMessage("page", [port2]);
  return port1;
}

function again(why: string): boolean {
  if (sessionStorage.getItem("everloop again") === why) return false;
  sessionStorage.setItem("everloop again", why);
  location.reload();
  return true;
}

let tell: (m: FromPage, ports?: Transferable[]) => void = () => {};

function told(m: ToPage): void {
  if ("open" in m) show(m.open);
  else if ("reload" in m) location.reload();
}

async function connect(): Promise<void> {
  const page = crypto.randomUUID();
  await new Promise<void>((held) => void navigator.locks.request(page, () => (held(), new Promise(() => {}))));
  for (;;) {
    const port = start();
    const built = await new Promise<number>((done, failed) => {
      const late = setTimeout(() => failed(new Error("El estudio no arrancó en este navegador. Recarga la página.")), 20_000);
      port.onmessage = ({ data }: MessageEvent<ToPage>) => {
        if (!("built" in data)) return told(data);
        clearTimeout(late);
        done(data.built);
      };
      port.postMessage({ page } satisfies FromPage);
    });
    if (built >= BUILT) {
      tell = (m, ports = []) => port.postMessage(m, ports);
      if (built > BUILT) again(`page of ${BUILT}`);
      return;
    }
    await new Promise<void>((left) => {
      port.onmessage = ({ data }: MessageEvent<ToPage>) => void ("left" in data && left());
      port.postMessage({ leave: true } satisfies FromPage);
    });
  }
}

async function addresses(): Promise<void> {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  const give = () =>
    new Promise<void>((taken) => {
      const { port1, port2 } = new MessageChannel();
      tell({ serve: port1 }, [port1]);
      workers.addEventListener("message", function here({ data }) {
        if (data !== "taken") return;
        workers.removeEventListener("message", here);
        taken();
      });
      workers.controller?.postMessage("way", [port2]);
    });
  const registration = await workers.register("/sw.js", { updateViaCache: "none" });
  const controlled = new Promise<void>((done) =>
    workers.controller ? done() : workers.addEventListener("controllerchange", () => done(), { once: true }),
  );
  if (!workers.controller) {
    const { active } = registration;
    active?.postMessage("claim");
    if (active) setTimeout(() => void (workers.controller || again("without a service worker")), 1_500);
  }
  await controlled;
  await give();
  workers.addEventListener("message", ({ data }) => void (data === "way?" && give()));
  workers.addEventListener("controllerchange", () => void give());
}

const soon = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ready = (async () => {
  if (!navigator.locks || !window.indexedDB) {
    throw new Error("Este navegador es demasiado antiguo para EverLoop Studio. Usa una versión reciente de Chrome, Edge, Firefox o Safari.");
  }
  if (localStorage.getItem("everloop_guest_mode") === "1" && sessionStorage.getItem("everloop_guest_active") !== "1") {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {}
    await new Promise<void>((done) => {
      const req = indexedDB.deleteDatabase("everloop");
      const timer = setTimeout(done, 1500);
      req.onsuccess = req.onerror = req.onblocked = () => {
        clearTimeout(timer);
        done();
      };
    }).catch(() => {});
  }
  await connect();
  await Promise.race([addresses().catch((e) => console.error(e)), soon(6_000)]);
})();
ready.catch(() => {});

const CLOUD_API = /^\/api\/(google-oauth|qr-relay|email-auth)(?:\/|$)/;
const plain = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (url.origin !== location.origin || CLOUD_API.test(url.pathname) || !/^\/(api|files)\//.test(url.pathname)) return plain(input, init);
  const request = new Request(url, { ...(input instanceof Request ? input : {}), ...init, signal: null });
  const asked: Asked = {
    method: request.method,
    url: url.pathname + url.search,
    headers: Object.fromEntries(request.headers),
    body: request.method === "GET" ? null : await bodyOf(request, init),
  };
  const say = (error: string) =>
    new Response(JSON.stringify({ error }), { status: 503, headers: { "content-type": "application/json" } });
  try {
    await ready;
  } catch (e) {
    return say((e as Error).message);
  }
  if (asked.method === "POST") void navigator.storage?.persist?.().catch(() => {});
  try {
    return await ask((what, port) => tell({ ask: what }, [port]), asked, init?.signal);
  } catch (e) {
    if ((e as Error).name === "AbortError" || init?.signal?.aborted) throw e;
    return say("El estudio no responde en esta pestaña. Recarga la página.");
  }
};

const bodyOf = async (request: Request, init?: RequestInit): Promise<Blob> =>
  init?.body instanceof Blob ? init.body : request.blob();

addEventListener("click", (e) => void ((e.target as Element | null)?.closest?.('a[href^="/api/google"]') && tell({ clicked: true })), true);
addEventListener("pageshow", (e) => void (e.persisted && location.reload()));

function show(url: string): void {
  const tab = window.open(url, "_blank");
  if (tab) {
    if (!url.startsWith("/")) tab.opener = null;
    return;
  }
  document.querySelector("#everloop-open")?.remove();
  const a = Object.assign(document.createElement("a"), {
    id: "everloop-open",
    href: url,
    target: "_blank",
    rel: "noopener",
    textContent: "Listo. Abrir en nueva pestaña",
  });
  a.style.cssText =
    "position:fixed;left:50%;bottom:104px;translate:-50% 0;z-index:1000;padding:12px 20px;border-radius:12px;background:#191e26;color:#fff;font-weight:560;text-decoration:none;box-shadow:0 12px 32px rgb(0 0 0/.28)";
  a.onclick = () => a.remove();
  setTimeout(() => a.remove(), 20_000);
  document.body.append(a);
}
