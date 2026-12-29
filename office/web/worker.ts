import "./node/globals.ts";
import { mkdirSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createClient } from "../../src/anthropic/client.ts";
import { ROLES } from "../../src/anthropic/resources.ts";
import { loadEnvFile } from "../../src/cli/commands.ts";
import { paths } from "../../src/paths.ts";
import { ensureRules } from "../../src/rules.ts";
import { handler } from "../server/http.ts";
import { Office } from "../server/office.ts";
import { browser } from "./browser.ts";
import { folder, isOurs } from "./folder.ts";
import { keep, put, save, type Keeper, type Kept } from "./node/fs.ts";
import { ROOT } from "./node/globals.ts";
import { landed, serve, type Asked, type Sink } from "./node/http.ts";
import { onClosed, openPlace, pageClosed, pages, used, type FromPage, type Page, type ToPage } from "./pages.ts";
import type { Asking, Told } from "./way.ts";

/**
 * EverLoop Studio server running inside the visitor's own browser (SharedWorker),
 * backed by IndexedDB persistence and 1-click private GitHub Vault restoration.
 */

declare const BUILT: number;

const PORT = 4310;
const HOST = `localhost:${PORT}`;

const boot = (async (): Promise<RequestListener> => {
  await alone();
  const [, db] = await Promise.all([bring(), database()]);
  await keep(db, isOurs);
  const p = paths(ROOT);
  for (const dir of [p.topics, p.builds, p.rules, p.state]) mkdirSync(dir, { recursive: true });
  for (const role of ROLES) ensureRules(p, role);
  loadEnvFile(p.root);
  await save();
  const office = new Office({
    client: createClient(),
    createClient,
    paths: p,
    openPath: openPlace,
    ...browser.office?.(p),
  });
  await browser.ready?.(p, office);
  return handler({ office, port: () => PORT, page: (req, res) => void folder(req, res) });
})();
boot.catch(() => {});

let release = (): void => {};
function alone(): Promise<void> {
  const soon = AbortSignal.timeout(15_000);
  return new Promise((done, failed) => {
    navigator.locks
      .request("everloop", { signal: soon }, () => (done(), new Promise<void>((r) => (release = r))))
      .catch(() =>
        failed(new Error("El estudio ya está abierto en otra pestaña con otra versión. Cierra una de ellas y recarga.")),
      );
  });
}

async function bring(): Promise<void> {
  const r = await fetch("/office.bin");
  if (!r.ok || !r.body) throw new Error("no se pudieron cargar los recursos iniciales. Revisa tu conexión y recarga la página");
  const all = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const start = 4 + new DataView(all).getUint32(0, true);
  let at = start;
  for (const [path, size] of JSON.parse(new TextDecoder().decode(new Uint8Array(all, 4, start - 4))) as Array<[string, number]>) {
    put(`${ROOT}/${path}`, new Uint8Array(all, at, size));
    at += size;
  }
}

async function database(): Promise<Keeper> {
  const answer = <T>(r: IDBRequest<T>) =>
    new Promise<T>((done, failed) => ((r.onsuccess = () => done(r.result)), (r.onerror = () => failed(r.error))));
  const asked = indexedDB.open("everloop", 1);
  asked.onupgradeneeded = () => void asked.result.createObjectStore("files");
  const db = await answer(asked).catch(() =>
    Promise.reject(
      new Error("este navegador no permite guardar datos locales. Autoriza el almacenamiento para este sitio o usa una ventana normal"),
    ),
  );
  const write = (changes: Array<[string, Kept | null]>) =>
    new Promise<void>((done, failed) => {
      const t = db.transaction("files", "readwrite", { durability: "strict" });
      t.oncomplete = () => done();
      t.onabort = () =>
        failed(
          new Error(
            t.error?.name === "QuotaExceededError"
              ? "El navegador se quedó sin espacio de almacenamiento. Libera espacio y vuelve a intentarlo"
              : `El navegador no pudo guardar los cambios (${t.error?.message ?? "sin detalle"})`,
          ),
        );
      for (const [path, kept] of changes) {
        if (kept) t.objectStore("files").put(kept, path);
        else t.objectStore("files").delete(path);
      }
    });
  const blobs = await write([
    ["", { data: new Blob(["?"]), at: 0, mode: 0 }],
    ["", null],
  ]).then(
    () => true,
    () => false,
  );
  return {
    async load() {
      const files = db.transaction("files").objectStore("files");
      const [names, all] = await Promise.all([answer(files.getAllKeys()), answer(files.getAll())]);
      return names.map((name, i) => [String(name), all[i] as Kept]);
    },
    store: write,
    blobs,
  };
}

const sentence = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e);
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const utf8 = (text: string) => new TextEncoder().encode(text);

let clicked = 0;
const CLICK_MS = 15_000;

async function answer(asked: Asked, port: MessagePort): Promise<void> {
  const tell = (m: Told, take: Transferable[] = []) => port.postMessage(m, take);
  let wanted = 0;
  let more = (): void => {};
  let over = false;
  let stop = (): void => {};
  port.onmessage = ({ data }: MessageEvent<Asking>) => {
    if (data === "more") wanted++;
    else {
      over = true;
      stop();
    }
    more();
  };
  tell({ got: true });
  const say = (status: number, error: string) => {
    tell({ status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    tell({ chunk: utf8(JSON.stringify({ error })) });
    tell({ end: true });
  };
  let listener: RequestListener;
  try {
    listener = await boot;
  } catch (e) {
    return say(503, `No se pudo abrir el estudio. ${sentence(e)}`);
  }
  if (over) return;
  const { pathname } = new URL(asked.url, location.origin);
  if (pathname === "/google") {
    const back = await landed(asked);
    await save().catch(() => {});
    tell({ status: back?.status ?? 404, headers: back?.headers ?? { "content-type": "text/plain; charset=utf-8" } });
    tell({ chunk: new Uint8Array(back?.body ?? utf8("Vuelve a EverLoop Studio e inicia sesión desde allí.")) });
    return tell({ end: true });
  }
  const own = pathname !== "/api/google" || Date.now() - clicked < CLICK_MS;
  const headers = {
    ...asked.headers,
    host: HOST,
    origin: `http://${HOST}`,
    "sec-fetch-site": own ? "same-origin" : "cross-site",
  };
  let failed = false;
  const sink: Sink = {
    async head(status, headers) {
      if (asked.method !== "GET") {
        try {
          await save();
        } catch (e) {
          failed = true;
          return say(507, sentence(e));
        }
      }
      tell({ status, headers });
    },
    async chunk(bytes) {
      if (failed) return;
      const copy = new Uint8Array(bytes);
      tell({ chunk: copy }, [copy.buffer]);
      while (!wanted && !over) await new Promise<void>((r) => (more = r));
      wanted--;
    },
    async end() {
      if (failed) return;
      if (asked.method !== "GET") await save().catch(() => {});
      tell({ end: true });
    },
    broken: () => void (failed || over || tell({ broken: true })),
  };
  stop = serve(listener, { ...asked, headers }, sink);
}

function connect(port: MessagePort): void {
  const page: Page = { tell: (m: ToPage) => port.postMessage(m) };
  port.onmessage = ({ data, ports }: MessageEvent<FromPage>) => {
    if ("ask" in data) {
      if (data.ask.method === "POST") used(page);
      void answer(data.ask, ports[0]!);
    } else if ("serve" in data) {
      data.serve.onmessage = (m: MessageEvent<Asked>) => void answer(m.data, m.ports[0]!);
    } else if ("clicked" in data) {
      clicked = Date.now();
    } else if ("page" in data) {
      pages.add(page);
      void navigator.locks.request(data.page, () => pageClosed(page));
      page.tell({ built: BUILT });
    } else {
      void leave(page);
    }
  };
}

async function leave(to: Page): Promise<void> {
  await boot.catch(() => {});
  await save().catch(() => {});
  release();
  to.tell({ left: true });
  for (const page of pages) if (page !== to) page.tell({ reload: true });
  self.close();
}

if ("SharedWorkerGlobalScope" in self) {
  (self as unknown as { onconnect: (e: MessageEvent) => void }).onconnect = (e) => connect(e.ports[0]!);
} else {
  self.onmessage = (e: MessageEvent) => connect(e.ports[0]!);
  onClosed(() => void (pages.size || self.close()));
}
