process.env.NEXT_TELEMETRY_DISABLED ??= "1";

import { createServer } from "node:http";
import next from "next";
import { createClient } from "../src/anthropic/client.ts";
import { loadEnvFile } from "../src/cli/commands.ts";
import { openPath } from "../src/cli/ui.ts";
import { paths } from "../src/paths.ts";
import { activeTopic } from "../src/topics.ts";
import { syncAllMobile } from "./server/content.ts";
import { handler } from "./server/http.ts";
import { Office } from "./server/office.ts";

const dev = process.argv.includes("--dev");
const port = Number(process.env.PORT) || 4310;
const p = paths();
loadEnvFile(p.root);

const server = createServer();
const app = next({ dev, dir: import.meta.dirname, hostname: "localhost", port, httpServer: server });
await app.prepare();

const page = app.getRequestHandler();
const office = new Office({ client: createClient(), createClient, paths: p, openPath });
let lastBrowserSeenAt = Date.now();
const apiHandler = handler({ office, port: () => port, page: (req, res) => void page(req, res), dev });
server.on("request", (req, res) => {
  if (req.url?.startsWith("/api/")) lastBrowserSeenAt = Date.now();
  apiHandler(req, res);
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `El puerto ${port} ya está en uso. ¿Ya está abierta la oficina? Si no, usa otro puerto: PORT=4311 npm start` : e.message);
  process.exit(1);
});
// Only this computer can reach it.
server.listen(port, "127.0.0.1", () => {
  console.log(`The office is open at http://localhost:${port}\nCtrl-C closes it. A running session goes on.`);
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
