process.env.NEXT_TELEMETRY_DISABLED ??= "1";

import { createServer } from "node:http";
import next from "next";
import { createClient } from "../src/anthropic/client.ts";
import { loadEnvFile } from "../src/cli/commands.ts";
import { openPath } from "../src/cli/ui.ts";
import { paths } from "../src/paths.ts";
import { activeTopic } from "../src/topics.ts";
import { syncAllMobile } from "./server/content.ts";
import { handler, isOwnHost } from "./server/http.ts";
import { Office } from "./server/office.ts";

const dev = process.argv.includes("--dev");
const autoClose = process.argv.includes("--auto-close");
const port = Number(process.env.PORT) || 4310;
const p = paths();
loadEnvFile(p.root);

const server = createServer();
const app = next({ dev, dir: import.meta.dirname, hostname: "localhost", port, httpServer: server });
await app.prepare();

const page = app.getRequestHandler();
const office = new Office({ client: createClient(), createClient, paths: p, openPath });
let lastBrowserSeenAt = Date.now();
let openWindows = 0;
let shutdownTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAutoShutdown(delayMs: number): void {
  if (!autoClose) return;
  if (shutdownTimer) clearTimeout(shutdownTimer);
  shutdownTimer = setTimeout(() => {
    if (openWindows > 0) return;
    if (Date.now() - lastBrowserSeenAt < 10_000) {
      scheduleAutoShutdown(12_000);
      return;
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1_500).unref();
  }, delayMs);
  shutdownTimer.unref();
}

function cancelAutoShutdown(): void {
  if (shutdownTimer) {
    clearTimeout(shutdownTimer);
    shutdownTimer = null;
  }
}

const apiHandler = handler({ office, port: () => port, page: (req, res) => void page(req, res), dev });
server.on("request", (req, res) => {
  if (req.url?.startsWith("/api/")) lastBrowserSeenAt = Date.now();
  if (req.method === "GET" && req.url?.startsWith("/api/presence")) {
    if (!isOwnHost(req.headers.host, port)) {
      res.writeHead(403).end();
      return;
    }
    openWindows++;
    cancelAutoShutdown();
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(":ok\n\n");
    const keepAlive = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(":\n\n");
    }, 25_000);
    keepAlive.unref();
    let closed = false;
    const onGone = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepAlive);
      openWindows = Math.max(0, openWindows - 1);
      if (openWindows === 0) scheduleAutoShutdown(12_000);
    };
    res.on("close", onGone);
    return;
  }
  apiHandler(req, res);
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `El puerto ${port} ya está en uso. ¿Ya está abierta la oficina? Si no, usa otro puerto: PORT=4311 npm start` : e.message);
  process.exit(1);
});
// Only this computer can reach it.
server.listen(port, "127.0.0.1", () => {
  console.log(`The office is open at http://localhost:${port}\nCtrl-C closes it. A running session goes on.`);
  if (autoClose) scheduleAutoShutdown(60_000);
  // Sincroniza automáticamente al prender EverLoop Office (y cada 90 s mientras haya navegador activo) con el celular.
  const syncPhone = () => {
    if (Date.now() - lastBrowserSeenAt > 3 * 60_000) return;
    const topic = activeTopic(p);
    if (!topic) return;
    void syncAllMobile(office, topic).catch(() => {});
  };
  setTimeout(syncPhone, 1500).unref();
  setInterval(syncPhone, 90_000).unref();
});
