import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PLACES } from "../../src/cli/live/menu.ts";
import { loadProject } from "../../src/config/load.ts";
import { provision } from "../../src/anthropic/provision.ts";
import { paths } from "../../src/paths.ts";
import { addRule, listRules } from "../../src/rules.ts";
import { setActiveTopic } from "../../src/topics.ts";
import { fakeClient, fakeSession } from "../../tests/fake-client.ts";
import { copyWorkspace } from "../../tests/helpers.ts";
import { handler } from "../server/http.ts";
import { appendCreatorBibleNote, applyCuration, autoCategorize, CREATOR_BIBLE_MEMORY_PATH, parseMobileInbox, pushMobileAgenda, readCreatorBible, readStudio, renderIdeaBankMarkdown, syncMobileCommands, syncMobileInbox } from "../server/content.ts";
import { GCAL_SCOPE, parseDesktopKey, saveGCalKey, syncGoogleCalendar } from "../server/gcal.ts";
import { listStudioFloors, renameStudioFloor, setFloorArchived, visibleContentChannels } from "../server/floors.ts";
import { Office } from "../server/office.ts";
import { checkGeminiKey, generateCoverSketch, readCoverSketch, SKETCH_MODEL } from "../server/sketch.ts";
import { backupPrivateVault, gitBlobSha, gitBlobShaBuffer, isSafeVaultRelPath, restorePrivateVault, vaultStatus } from "../server/vault.ts";
import { cleanMemoryPath, extractMemoryDocs, normalizeVoiceTranscript, stepTextEs } from "../ui/es.ts";
import type { Action } from "../server/actions.ts";
import type { OfficeState } from "../server/types.ts";

const MINE = { managed_by: "everloop", everloop_topic: "video-upscaling" };
const now = () => new Date().toISOString();
const say = (text: string) => [{ type: "text", text }];

interface Answer {
  status: number;
  body: any;
  headers: Record<string, unknown>;
}

/** The office of a copied workspace, with a team in a pretend account. The limits are $10 a session and $10 a day. */
async function office(t: TestContext) {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  setActiveTopic(p, "video-upscaling");
  f.calls.length = 0;
  const commands: string[][] = [];
  const o = new Office({ client: f.client, paths: p, command: async (argv) => void commands.push(argv), openPath: () => {} });
  const server = createServer();
  const port = () => (server.address() as AddressInfo).port;
  server.on("request", handler({ office: o, port, page: (_, res) => res.end("the page") }));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => server.close());
  const own = `localhost:${port()}`;

  /** Not `fetch`, which does not let anyone choose the Host header. */
  const ask = (path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<Answer>((resolve, reject) => {
      const r = request({ port: port(), host: "127.0.0.1", path, method: options.method ?? "GET", headers: { Host: own, ...options.headers } }, async (res) => {
        const text = Buffer.concat(await Array.fromAsync(res)).toString();
        resolve({ status: res.statusCode!, headers: res.headers, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text });
      });
      r.on("error", reject).end(options.body);
    });
  const act = (action: Action) => ask("/api/do", { method: "POST", headers: { Origin: `http://${own}`, "X-EverLoop": "office" }, body: JSON.stringify(action) });
  const state = async (query = "") => (await ask(`/api/state${query}`)).body as OfficeState;
  /** A session that spent $3 of $6. */
  const session = (status: "running" | "idle") => {
    const s = fakeSession({ id: "sesn_1", metadata: MINE, status, created_at: now(), budget: { max_list_cost: { amount: "600" } }, usage: { list_cost: { amount: "300" }, active_seconds: 60 } });
    f.sessions.push(s);
    f.threads.push({ id: "t0", parent_thread_id: null, agent: { name: "everloop-video-upscaling-manager" }, status: "running", created_at: now(), updated_at: now(), usage: {} });
    f.history.push({ id: "a", type: "session.status_running", processed_at: now() }, { id: "b", type: "agent.message", content: say("Noise \x1b[2Jcomes first.\n\nThen compression."), processed_at: now() });
    return s;
  };
  return { p, f, o, own, ask, act, state, session, commands };
}

test("only the office itself gets in", async (t) => {
  const { own, ask, f } = await office(t);
  assert.equal((await ask("/", { headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await ask("/api/state", { headers: { Host: `evil.example:${own.split(":")[1]}` } })).status, 403);

  const body = JSON.stringify({ action: "start", topic: "video-upscaling", usd: 2 } satisfies Action);
  const post = (headers: Record<string, string>) => ask("/api/do", { method: "POST", headers, body });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ Origin: `http://${own}` })).status, 403);
  assert.equal((await post({ Origin: "https://evil.example", "X-EverLoop": "office" })).status, 403);
  assert.ok(!f.ops().includes("sessions.create"));

  const page = await ask("/");
  assert.equal(page.body, "the page");
  assert.match(String(page.headers["content-security-policy"]), /img-src 'self' data: blob:;.*frame-ancestors 'none'/);
});

test("the state shows the running session, and what is new after that", async (t) => {
  const { state, session, f, o } = await office(t);
  assert.equal((await state()).session, null);
  // Nothing to load now: the office must still look again later.
  await state();
  session("running");
  await o.reload();
  const first = await state();
  assert.equal(first.session?.running, true);
  assert.equal(first.money?.todayUsd, 3);
  assert.deepEqual(first.session?.people.map((x) => x.name), ["Manager"]);
  const message = first.feed.find((x) => x.headline);
  assert.equal(message?.headline, "Noise comes first.");
  assert.doesNotMatch(message!.text, /\x1b/);

  f.history.push({ id: "c", type: "agent.message", content: say("Compression is next."), processed_at: now() });
  await o.reload();
  const later = await state(`?session=sesn_1&seq=${first.feed.at(-1)!.seq}`);
  assert.deepEqual(later.feed.map((x) => x.text), ["Compression is next."]);
});

test("the computers show pictures, files and commands of the team, and nothing else", async (t) => {
  const { state, session, f, o, ask, own } = await office(t);
  session("running");
  f.threads.push({ id: "t1", parent_thread_id: "t0", agent: { name: "everloop-video-upscaling-developer" }, status: "running", created_at: now(), updated_at: now(), usage: {} });
  const png = Buffer.from("not really a png");
  let n = 0;
  const step = (name: string, input: object, content?: object[], is_error = false) => {
    const id = `s${++n}`;
    const use = { id, type: "agent.tool_use", name, input, processed_at: now() };
    return content ? [use, { id: `r${n}`, type: "agent.tool_result", tool_use_id: id, content, is_error, processed_at: now() }] : [use];
  };
  const image = (media_type: string) => [{ type: "image", source: { type: "base64", media_type, data: png.toString("base64") } }];
  const steps = [
    ...step("write", { file_path: "/w/a.ts", content: "const a = 1;\nconst b = 2;" }, say("ok")),
    ...step("edit", { file_path: "/w/a.ts", old_string: "b = 2", new_string: "b = $&3" }, say("ok")),
    ...step("edit", { file_path: "/w/a.ts", old_string: "gone", new_string: "x" }, say("not found"), true),
    ...step("edit", { file_path: "/w/other.ts", old_string: "one", new_string: "two" }, say("ok")),
    ...step("read", { file_path: "/w/home.png" }, image("image/png")),
    ...step("read", { file_path: "/w/evil.svg" }, image("image/svg+xml")),
    ...step("read", { file_path: "/w/a.ts" }, say("const a = 1;")),
    ...step("bash", { command: "npm test" }),
  ];
  f.threadEvents.set("t1", steps);
  await o.reload();
  // The steps come a moment after the session itself.
  let screens = (await state()).screens;
  for (let i = 0; i < 50 && screens.length < 5; i++) screens = (await state()).screens;
  assert.deepEqual(screens.map((s) => [s.who, s.kind, s.title]), [
    ["Developer", "file", "/w/a.ts"],
    ["Developer", "file", "/w/a.ts"],
    ["Developer", "file", "/w/other.ts"],
    ["Developer", "picture", "/w/home.png"],
    ["Developer", "command", "npm test"],
  ]);
  const text = async (i: number) => (await ask(`/api/list?name=screen&session=sesn_1&id=${screens[i]!.id}`)).body;
  assert.deepEqual(await text(1), { text: "const a = 1;\nconst b = $&3;", change: { from: "b = 2", to: "b = $&3" } });
  assert.deepEqual(await text(2), { text: null, change: { from: "one", to: "two" } });
  assert.deepEqual(await text(4), { text: "npm test" });

  // The command is done. The same page of steps is read again, and nothing shows up twice.
  steps.push({ id: "r8", type: "agent.tool_result", tool_use_id: "s8", content: say("\x1b[31m2 failed\x1b[0m"), is_error: true, processed_at: now() } as never);
  await o.reload();
  for (let i = 0; i < 50 && !(await text(4)).output; i++);
  assert.deepEqual(await text(4), { text: "npm test", output: "2 failed", failed: true });
  assert.deepEqual((await state(`?session=sesn_1&screens=${screens.length}`)).screens, []);

  const picture = await ask(`/api/picture?session=sesn_1&id=${screens[3]!.id}`);
  assert.equal(picture.body, png.toString());
  assert.equal(picture.headers["content-type"], "image/png");
  assert.equal(picture.headers["x-content-type-options"], "nosniff");
  assert.equal(picture.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal((await ask("/api/picture?session=sesn_1&id=s6")).status, 404);
  assert.equal((await ask(`/api/picture?session=sesn_1&id=${screens[3]!.id}`, { headers: { Host: `evil.example:${own.split(":")[1]}` } })).status, 403);
});

test("a preview without a key says how to get one, and sends nothing", async (t) => {
  const before = process.env.EVERLOOP_VERCEL_TOKEN;
  delete process.env.EVERLOOP_VERCEL_TOKEN;
  t.after(() => before === undefined || (process.env.EVERLOOP_VERCEL_TOKEN = before));
  const { act, ask } = await office(t);
  await act({ action: "new-build", name: "bakery", goal: "A small website for a bakery.", askFirst: false });
  const { key, state, keyName } = (await ask("/api/list?name=preview&of=bakery")).body;
  assert.deepEqual([key, state, keyName], [false, "none", "EVERLOOP_VERCEL_TOKEN"]);
  assert.match((await act({ action: "preview", build: "bakery" })).body.error, /key from Vercel/);
  assert.match((await act({ action: "open-preview", build: "bakery" })).body.error, /no preview of this build yet/);
});

test("starting keeps to the limits, and to one session at a time", async (t) => {
  const { act, session, f } = await office(t);
  assert.match((await act({ action: "start", topic: "video-upscaling", usd: 50 })).body.error, /\$10/);
  assert.equal((await act({ action: "start", topic: "video-upscaling", usd: 4 })).status, 200);
  assert.equal(f.calls.find((c) => c.op === "sessions.create")!.params.budget.max_list_cost.amount, "400");

  session("running");
  f.calls.length = 0;
  await act({ action: "sync" }); // reads the sessions again
  const second = await act({ action: "start", topic: "video-upscaling", usd: 2 });
  assert.equal(second.status, 400);
  assert.match(second.body.error, /solo puede correr una jornada a la vez/);
  assert.ok(!f.ops().includes("sessions.create"));
});

test("going over today's limit needs its own yes", async (t) => {
  const { act, session, state, f } = await office(t);
  session("running").usage.list_cost!.amount = "550";
  await state();
  const raise = { action: "raise", session: "sesn_1", usd: 9 } as const;
  assert.equal((await act(raise)).status, 400);
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")));
  assert.equal((await act({ ...raise, overDaily: true })).body.said, "Ahora la jornada puede gastar hasta $15.00.");
  assert.equal(f.calls.find((c) => c.op === "sessions.update sesn_1")!.params.budget.max_list_cost.amount, "1500");
});

test("messages go only to the session that was on the screen", async (t) => {
  const { act, session, state, f } = await office(t);
  session("running");
  await state();
  assert.match((await act({ action: "tell", session: "sesn_0", text: "Hello", now: false })).body.error, /ya no está corriendo/);
  assert.equal((await act({ action: "tell", session: "sesn_1", text: "Test 60 fps too", now: false })).status, 200);
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "events.send sesn_1")!.params), /Test 60 fps too/);
});

test("a rule is only removed if it is still the one that was shown", async (t) => {
  const { act, p } = await office(t);
  addRule(p, "tester", "Test on a phone.");
  assert.match((await act({ action: "remove-rule", role: "tester", index: 0, rule: "Another one." })).body.error, /no se eliminó nada/);
  assert.deepEqual(listRules(p, "tester"), ["Test on a phone."]);
  await act({ action: "remove-rule", role: "tester", index: 0, rule: "Test on a phone." });
  assert.deepEqual(listRules(p, "tester"), []);
});

test("saving a build starts nothing", async (t) => {
  const { act, ask, f } = await office(t);
  const saved = await act({ action: "new-build", name: "bakery-site", goal: "A small website for a bakery.", askFirst: true });
  assert.equal(saved.body.said, "bakery-site quedó guardado. Todavía no ha arrancado nada.");
  assert.deepEqual(f.ops().filter((op) => /create|update|send/.test(op)), []);
  assert.equal((await ask("/api/list?name=build&of=bakery-site")).body.needsApproval, true);
});

test("errors name places in the menus, not commands to type", async (t) => {
  const { act } = await office(t);
  const { error } = (await act({ action: "start", topic: "exploration", usd: 2 })).body;
  assert.doesNotMatch(error, /everloop /);
});

test("everything the CLI can do has its place here", () => {
  const code = ["Panel.tsx", "builds.tsx"].map((file) => readFileSync(join(import.meta.dirname, "../ui", file), "utf8")).join("");
  // `build` is the menu itself, `results` shows the experiments, and the offline demo needs no office.
  const elsewhere = ["build", "results", "demo"];
  assert.deepEqual(Object.keys(PLACES).filter((key) => !elsewhere.includes(key) && !code.includes(`PLACES.${key}.`) && !code.includes(`PLACES["${key}"]`)), []);
});

test("keys and tokens save to .env without returning secrets to the browser", async (t) => {
  const saved = {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    EVERLOOP_GITHUB_TOKEN: process.env.EVERLOOP_GITHUB_TOKEN,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    EVERLOOP_VERCEL_TOKEN: process.env.EVERLOOP_VERCEL_TOKEN,
  };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.EVERLOOP_GITHUB_TOKEN;
  delete process.env.GEMINI_API_KEY;
  delete process.env.EVERLOOP_VERCEL_TOKEN;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const { p, ask, act } = await office(t);
  const secret = "sk-ant-api03-super-secret-value-9876";
  const ghSecret = "github_pat_11ABCDEFGH_secret_4321";

  const res = await act({ action: "set-env", name: "ANTHROPIC_API_KEY", value: secret });
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.body.said, /super-secret/);
  assert.equal(process.env.ANTHROPIC_API_KEY, secret);

  const ghRes = await act({ action: "set-env", name: "EVERLOOP_GITHUB_TOKEN", value: ghSecret });
  assert.equal(ghRes.status, 200);
  assert.equal(process.env.EVERLOOP_GITHUB_TOKEN, ghSecret);

  const geminiSecret = "AIzaSyD_super_secret_gemini_key_7788";
  const geminiRes = await act({ action: "set-env", name: "GEMINI_API_KEY", value: geminiSecret });
  assert.equal(geminiRes.status, 200);
  assert.equal(process.env.GEMINI_API_KEY, geminiSecret);

  const list = (await ask("/api/list?name=env")).body as Array<{ name: string; source: string; inFile: boolean; preview: string | null }>;
  assert.deepEqual(list.map((k) => k.name), ["ANTHROPIC_API_KEY", "EVERLOOP_GITHUB_TOKEN", "GEMINI_API_KEY", "EVERLOOP_VERCEL_TOKEN"]);
  const api = list.find((k) => k.name === "ANTHROPIC_API_KEY")!;
  const gh = list.find((k) => k.name === "EVERLOOP_GITHUB_TOKEN")!;
  assert.deepEqual([api.source, api.inFile, api.preview], ["file", true, "••••9876"]);
  assert.deepEqual([gh.source, gh.inFile, gh.preview], ["file", true, "••••4321"]);
  assert.doesNotMatch(JSON.stringify(list), /super-secret|11ABCDEFGH/);

  // Reject multiline injection and non-allowlisted names.
  assert.equal((await act({ action: "set-env", name: "ANTHROPIC_API_KEY", value: "good\nNODE_OPTIONS=--evil" })).status, 400);
  assert.equal((await act({ action: "set-env", name: "PATH" as never, value: "/tmp" })).status, 400);

  // Removing clears .env and process.env.
  assert.equal((await act({ action: "clear-env", name: "EVERLOOP_GITHUB_TOKEN" })).status, 200);
  assert.equal(process.env.EVERLOOP_GITHUB_TOKEN, undefined);
  assert.doesNotMatch(readFileSync(join(p.root, ".env"), "utf8"), /EVERLOOP_GITHUB_TOKEN/);
});

test("studio idea bank, 4 milestone dates and cadence goal sync to pipeline.md", async (t) => {
  const { p, ask, act } = await office(t);
  const added = await act({ action: "add-idea", topic: "video-upscaling", title: "Idea de prueba", note: "Memoria selectiva", group: "Prioridad", toPipeline: true });
  assert.equal(added.status, 200);

  const board = (await ask("/api/list?name=studio&topic=video-upscaling")).body as { items: Array<{ id: string; title: string; dates: Record<string, string> }> };
  assert.equal(board.items[0]!.title, "Idea de prueba");
  const id = board.items[0]!.id;

  const updated = await act({
    action: "update-idea",
    topic: "video-upscaling",
    id,
    stage: "script",
    dates: { script: "2026-12-26", shoot: "2026-12-28", edit: "2026-12-29", publish: "2026-12-30" },
  });
  assert.equal(updated.status, 200);

  const cad = await act({ action: "set-cadence", topic: "video-upscaling", current: "1 video al mes", target: "1 video semanal", horizon: "En 4 meses" });
  assert.equal(cad.status, 200);

  const pipelineMd = readFileSync(join(p.topics, "video-upscaling", "memory-seed", "state", "pipeline.md"), "utf8");
  assert.match(pipelineMd, /1 video semanal/);
  assert.match(pipelineMd, /2026-12-26.*2026-12-28.*2026-12-29.*2026-12-30/);
});

test("mobile inbox parses channel tags, notes, deduplicates and clears GitHub inbox", async (t) => {
  const sample = [
    "# Bandeja de ideas",
    "",
    "## Nuevas ideas",
    "",
    "- Idea rápida de calle :: grabarlo con el celular",
    "- [exploration] Tema profundo de archivo :: ángulo largo",
    "- [unknown-channel] Debería conservar corchetes en el canal por defecto",
    "- [ ] Idea con checkbox",
  ].join("\n");

  const parsed = parseMobileInbox(sample, "video-upscaling", ["video-upscaling", "exploration"]);
  assert.deepEqual(parsed, [
    { topic: "video-upscaling", channels: [], title: "Idea rápida de calle", note: "grabarlo con el celular" },
    { topic: "exploration", channels: ["exploration"], title: "Tema profundo de archivo", note: "ángulo largo" },
    { topic: "video-upscaling", channels: [], title: "[unknown-channel] Debería conservar corchetes en el canal por defecto", note: "" },
    { topic: "video-upscaling", channels: [], title: "Idea con checkbox", note: "" },
  ]);

  assert.equal(autoCategorize("Crónica de un viaje largo en tren nocturno"), "Viajes y crónicas");
  assert.equal(autoCategorize("Por qué funciona así la memoria selectiva"), "Psicología y curiosidades");
  assert.equal(autoCategorize("Comparando un smartphone actual con una cámara dedicada"), "Tecnología");
  assert.equal(autoCategorize("Un pensamiento totalmente abstracto sin pistas"), "Por clasificar");
  assert.equal(autoCategorize("Lo que sea", "", "Mi categoría nueva"), "Mi categoría nueva");

  const savedToken = process.env.EVERLOOP_GITHUB_TOKEN;
  process.env.EVERLOOP_GITHUB_TOKEN = "ghp_test_sync_token";
  t.after(() => {
    if (savedToken === undefined) delete process.env.EVERLOOP_GITHUB_TOKEN;
    else process.env.EVERLOOP_GITHUB_TOKEN = savedToken;
  });

  const { o, p } = await office(t);
  appendFileSync(join(p.root, "lab.yaml"), "\nresults_repository:\n  url: https://github.com/ZorakD/ever-loop-results\n  branch: main\n  token_env: EVERLOOP_GITHUB_TOKEN\n");
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const inboxMd = "# Bandeja\n\n## Nuevas ideas\n\n- Paradoja de la espera en fila :: punto de entrada cotidiano\n- Paradoja de la espera en fila\n- [exploration] Historia de los CRT :: nostalgia + ingeniería\n";

  const mockFetch = (async (url: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(url), method, body: typeof init?.body === "string" ? init.body : undefined });
    if (method === "GET") {
      return new Response(JSON.stringify({ sha: "abc123", content: Buffer.from(inboxMd, "utf8").toString("base64") }), { status: 200 });
    }
    return new Response(JSON.stringify({ content: { sha: "def456" } }), { status: 200 });
  }) as unknown as typeof fetch;

  const result = await syncMobileInbox(o, "video-upscaling", mockFetch);
  assert.equal(result.added, 2);
  assert.deepEqual(result.topics.sort(), ["exploration", "video-upscaling"]);

  const mainItems = readStudio(p, "video-upscaling").items;
  assert.equal(mainItems.filter((i) => i.title === "Paradoja de la espera en fila").length, 1);
  assert.equal(mainItems[0]!.group, "Psicología y curiosidades");
  assert.match(mainItems[0]!.note, /punto de entrada cotidiano/);

  const otherItems = readStudio(p, "exploration").items;
  assert.equal(otherItems[0]!.title, "Historia de los CRT");

  const putCall = calls.find((c) => c.method === "PUT");
  assert.ok(putCall);
  const payload = JSON.parse(putCall.body!) as { sha: string; content: string };
  assert.equal(payload.sha, "abc123");
  assert.doesNotMatch(Buffer.from(payload.content, "base64").toString("utf8"), /Paradoja de la espera/);
});

test("bank curation proposal loads from curaduria.json and applies in 1 click without losing original notes", async (t) => {
  const { p, ask, act } = await office(t);
  await act({ action: "add-idea", topic: "video-upscaling", title: "Espejos en ascensores", note: "Idea rápida del ascensor", group: "" });

  const initial = (await ask("/api/list?name=studio&topic=video-upscaling")).body as { items: Array<{ id: string }>; curation: unknown };
  assert.equal(initial.curation, null);
  const ideaId = initial.items[0]!.id;

  const ideasDir = join(p.topics, "video-upscaling", "memory-seed", "ideas");
  mkdirSync(ideasDir, { recursive: true });
  writeFileSync(
    join(ideasDir, "curaduria.json"),
    JSON.stringify({
      generatedAt: "2026-12-24",
      summary: "Perfiladas 1 idea y 1 sinergia nueva.",
      topPicks: [{ title: "Espejos en ascensores", channels: ["video-upscaling"], why: "Gancho cotidiano muy claro." }],
      updates: [
        {
          id: ideaId,
          title: "Espejos en ascensores",
          group: "Psicología y curiosidades",
          note: "Entrada: Mirarte al espejo mientras esperas el piso. Fondo: Percepción del tiempo y diseño.",
          questions: ["¿Tienes una anécdota específica en un ascensor lento?"],
          pillars: { curiosity: "yes", pace: "skip", takeaway: "yes" },
        },
      ],
      branches: [
        {
          fromId: ideaId,
          title: "Arquitectura psicológica de los edificios",
          group: "Psicología y curiosidades",
          note: "Entrada: Ascensores, pasillos y hoteles. Fondo: Cómo diseñan nuestra paciencia.",
          reason: "Da para una pieza larga independiente.",
        },
      ],
      synergies: [
        {
          title: "Diseño invisible de la espera",
          fromIds: [ideaId],
          group: "Psicología y curiosidades",
          note: "Entrada: Ascensores y filas lentas. Fondo: Ingeniería de la percepción del tiempo.",
          reason: "Une observaciones cotidianas en una pieza más fuerte.",
        },
      ],
    }),
  );

  const pending = (await ask("/api/list?name=studio&topic=video-upscaling")).body as { curation: { updates: unknown[]; branches: unknown[]; synergies: unknown[] } | null };
  assert.ok(pending.curation);
  assert.equal(pending.curation.updates.length, 1);
  assert.equal(pending.curation.branches.length, 1);
  assert.equal(pending.curation.synergies.length, 1);

  const applied = await act({ action: "apply-curation", topic: "video-upscaling", dismiss: false });
  assert.equal(applied.status, 200);
  assert.match(applied.body.said, /1 idea perfilada, 1 ramificación, 1 sinergia/);

  const after = (await ask("/api/list?name=studio&topic=video-upscaling")).body as {
    items: Array<{ id: string; title: string; group: string; note: string; parentId?: string; questions?: string[]; pillars?: Record<string, string> }>;
    curation: unknown;
  };
  assert.equal(after.curation, null);
  const profiled = after.items.find((i) => i.id === ideaId)!;
  assert.equal(profiled.group, "Psicología y curiosidades");
  assert.match(profiled.note, /Entrada: Mirarte al espejo/);
  assert.match(profiled.note, /Nota original: Idea rápida del ascensor/);
  assert.deepEqual(profiled.questions, ["¿Tienes una anécdota específica en un ascensor lento?"]);
  assert.equal(profiled.pillars?.curiosity, "yes");
  assert.equal(profiled.pillars?.pace, "skip");
  assert.ok(after.items.some((i) => i.title === "Arquitectura psicológica de los edificios" && i.parentId === ideaId));
  assert.ok(after.items.some((i) => i.title === "Diseño invisible de la espera"));
});

test("team config reads available models/skills and saves per-agent updates to everloop.yaml", async (t) => {
  const { ask, act } = await office(t);
  const before = (await ask("/api/list?name=team&topic=video-upscaling")).body as {
    members: Array<{ role: string; model: string; effort: string; skills: string[] }>;
    models: Array<{ id: string }>;
    skills: Array<{ id: string }>;
  };
  assert.ok(before.models.some((m) => m.id === "claude-haiku-5-5"));
  assert.ok(before.members.some((m) => m.role === "researcher"));

  const updated = await act({
    action: "update-member",
    topic: "video-upscaling",
    role: "researcher",
    model: "claude-haiku-5-5",
    effort: "low",
    skills: ["copywriting", "content-strategy"],
  });
  assert.equal(updated.status, 200);

  const after = (await ask("/api/list?name=team&topic=video-upscaling")).body as {
    members: Array<{ role: string; model: string; effort: string; skills: string[] }>;
  };
  const researcher = after.members.find((m) => m.role === "researcher")!;
  assert.equal(researcher.model, "claude-haiku-5-5");
  assert.equal(researcher.effort, "low");
  assert.deepEqual(researcher.skills, ["copywriting", "content-strategy"]);
});

test("mobile commands apply date edits, filmed status, Showrunner steer and push agenda.json", async (t) => {
  const savedToken = process.env.EVERLOOP_GITHUB_TOKEN;
  process.env.EVERLOOP_GITHUB_TOKEN = "ghp_test_mobile_cmds";
  t.after(() => {
    if (savedToken === undefined) delete process.env.EVERLOOP_GITHUB_TOKEN;
    else process.env.EVERLOOP_GITHUB_TOKEN = savedToken;
  });

  const { o, p, act } = await office(t);
  await act({ action: "add-idea", topic: "video-upscaling", title: "Idea sincronizada", note: "Borrador inicial", group: "" });
  const ideaId = readStudio(p, "video-upscaling").items[0]!.id;
  appendFileSync(join(p.root, "lab.yaml"), "\nresults_repository:\n  url: https://github.com/ZorakD/ever-loop-results\n  branch: main\n  token_env: EVERLOOP_GITHUB_TOKEN\n");

  const puts: Array<{ url: string; content: string }> = [];
  const mockFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.includes("mobile/comandos.json")) {
      const body = JSON.stringify({
        commands: [
          {
            id: "c1",
            type: "update-idea",
            itemId: ideaId,
            note: "Borrador inicial\n\nPulida desde celular:\n• Ángulo de memoria selectiva",
            group: "Psicología y curiosidades",
            questions: [],
            dates: { shoot: "2026-12-30", publish: "2027-01-02" },
            status: "filmed",
            stage: "edit",
          },
          { id: "c2", type: "steer", channels: ["video-upscaling"], text: "Prioriza Idea sincronizada esta semana" },
        ],
      });
      return new Response(JSON.stringify({ sha: "cmdsha1", content: Buffer.from(body, "utf8").toString("base64") }), { status: 200 });
    }
    if (method === "GET" && url.includes("mobile/agenda.json")) {
      return new Response("Not found", { status: 404 });
    }
    if (method === "PUT") {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { content: string };
      puts.push({ url, content: Buffer.from(parsed.content, "base64").toString("utf8") });
      return new Response(JSON.stringify({ content: { sha: "newsha" } }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;

  const applied = await syncMobileCommands(o, "video-upscaling", mockFetch);
  assert.equal(applied.updatedIdeas, 1);
  assert.equal(applied.steered, 1);

  const updated = readStudio(p, "video-upscaling").items.find((i) => i.id === ideaId)!;
  assert.equal(updated.status, "filmed");
  assert.equal(updated.stage, "edit");
  assert.equal(updated.dates.shoot, "2026-12-30");
  assert.equal(updated.dates.publish, "2027-01-02");

  const pushed = await pushMobileAgenda(o, "video-upscaling", mockFetch);
  assert.equal(pushed, true);
  const agendaPut = puts.find((x) => x.url.includes("mobile/agenda.json"));
  assert.ok(agendaPut);
  assert.match(agendaPut.content, /Idea sincronizada/);
  assert.match(agendaPut.content, /2026-12-30/);
});

test("private vault blocks public repos, detects formatted PC, backs up incrementally and restores studio", async (t) => {
  assert.equal(isSafeVaultRelPath("BIBLIA-CONCEPTUAL.md"), true);
  assert.equal(isSafeVaultRelPath("topics/shared-ideas.json"), true);
  assert.equal(isSafeVaultRelPath("rules/manager.md"), true);
  assert.equal(isSafeVaultRelPath(".everloop/topics/video-upscaling/state.json"), true);
  assert.equal(isSafeVaultRelPath(".env"), false);
  assert.equal(isSafeVaultRelPath(".everloop/connect-phone.html"), false);
  assert.equal(isSafeVaultRelPath("../secret.txt"), false);

  const savedToken = process.env.EVERLOOP_GITHUB_TOKEN;
  process.env.EVERLOOP_GITHUB_TOKEN = "ghp_vault_test_token";
  t.after(() => {
    if (savedToken === undefined) delete process.env.EVERLOOP_GITHUB_TOKEN;
    else process.env.EVERLOOP_GITHUB_TOKEN = savedToken;
  });

  const { p } = await office(t);
  appendFileSync(join(p.root, "lab.yaml"), "\nresults_repository:\n  url: https://github.com/ZorakD/ever-loop-results\n  branch: main\n  token_env: EVERLOOP_GITHUB_TOKEN\n");
  writeFileSync(join(p.root, "BIBLIA-CONCEPTUAL.md"), "# Biblia Conceptual de Prueba\n");
  addRule(p, "manager", "Regla editorial privada de respaldo.");

  // 1. Refuse backup if target repo is public!
  const publicFetch = (async () => new Response(JSON.stringify({ private: false }), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(() => backupPrivateVault(p, publicFetch), /NO es un repositorio privado/);

  // 2. In-memory mock Git Data API for private repo
  const blobs = new Map<string, string>();
  let headTree = new Map<string, string>();
  let commitCount = 0;

  const vaultFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url.endsWith("/repos/ZorakD/ever-loop-results")) {
      return new Response(JSON.stringify({ private: true }), { status: 200 });
    }
    if (url.includes("/git/ref/heads/main") && method === "GET") {
      return new Response(JSON.stringify({ object: { sha: `commit_${commitCount}` } }), { status: 200 });
    }
    if (url.includes("/git/commits/") && method === "GET") {
      return new Response(JSON.stringify({ tree: { sha: `tree_${commitCount}` } }), { status: 200 });
    }
    if (url.includes("/git/trees/") && method === "GET") {
      const tree = [...headTree.entries()].map(([path, sha]) => ({ path, type: "blob", sha }));
      return new Response(JSON.stringify({ tree }), { status: 200 });
    }
    if (url.endsWith("/git/blobs") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { content: string };
      const sha = gitBlobSha(body.content);
      blobs.set(sha, Buffer.from(body.content, "utf8").toString("base64"));
      return new Response(JSON.stringify({ sha }), { status: 201 });
    }
    if (url.includes("/git/blobs/") && method === "GET") {
      const sha = url.split("/git/blobs/")[1]!;
      return new Response(JSON.stringify({ content: blobs.get(sha) ?? "", encoding: "base64" }), { status: 200 });
    }
    if (url.endsWith("/git/trees") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { tree: Array<{ path: string; sha: string | null }> };
      const next = new Map(headTree);
      for (const item of body.tree) {
        if (item.sha === null) next.delete(item.path);
        else next.set(item.path, item.sha);
      }
      headTree = next;
      commitCount++;
      return new Response(JSON.stringify({ sha: `tree_${commitCount}` }), { status: 201 });
    }
    if (url.endsWith("/git/commits") && method === "POST") {
      return new Response(JSON.stringify({ sha: `commit_${commitCount}` }), { status: 201 });
    }
    if (url.includes("/git/refs/heads/main") && method === "PATCH") {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;

  const firstBackup = await backupPrivateVault(p, vaultFetch);
  assert.ok(firstBackup.backedUp >= 5);
  assert.equal(firstBackup.changed, firstBackup.backedUp + 1); // +1 for root BIBLIA-CONCEPTUAL.md
  assert.equal(commitCount, 1);

  // Second backup with no edits makes 0 commits!
  const secondBackup = await backupPrivateVault(p, vaultFetch);
  assert.equal(secondBackup.changed, 0);
  assert.equal(commitCount, 1);

  // 3. Simulate formatting the PC: delete topics/, rules/, BIBLIA-CONCEPTUAL.md and .everloop/
  rmSync(p.topics, { recursive: true, force: true });
  rmSync(p.builds, { recursive: true, force: true });
  rmSync(p.rules, { recursive: true, force: true });
  rmSync(join(p.root, "BIBLIA-CONCEPTUAL.md"), { force: true });
  rmSync(p.state, { recursive: true, force: true });

  delete process.env.EVERLOOP_GITHUB_TOKEN;
  const freshNoToken = vaultStatus(p);
  assert.deepEqual(freshNoToken, {
    repoSlug: "ZorakD/ever-loop-results",
    tokenEnv: "EVERLOOP_GITHUB_TOKEN",
    hasToken: false,
    needsRestore: true,
  });

  // Check Office state prompts in Spanish to connect GitHub on a formatted PC
  const freshOffice = new Office({ client: fakeClient().client, paths: p, openPath: () => {} });
  const freshState = await freshOffice.state({ session: null, seq: 0, screens: 0 });
  assert.equal(freshState.vault?.needsRestore, true);
  assert.match(freshState.attention ?? "", /conecta tu token de GitHub para restaurar automáticamente/);

  // 4. Connect token and restore!
  process.env.EVERLOOP_GITHUB_TOKEN = "ghp_vault_test_token";
  const restored = await restorePrivateVault(p, vaultFetch);
  assert.ok(restored.restored >= 5);
  assert.ok(restored.topics.includes("video-upscaling"));
  assert.equal(existsSync(join(p.root, "BIBLIA-CONCEPTUAL.md")), true);
  assert.deepEqual(listRules(p, "manager"), ["Regla editorial privada de respaldo."]);
  assert.equal(vaultStatus(p)?.needsRestore, false);
});

test("Google Calendar uses calendar.app.created secondary calendar, sets 5PM/7AM reminders, and syncs 2-way without touching primary", async (t) => {
  assert.equal(GCAL_SCOPE, "https://www.googleapis.com/auth/calendar.app.created");
  assert.throws(() => parseDesktopKey(JSON.stringify({ web: { client_id: "x" } })), /Aplicación de escritorio/);

  const { o, p, act } = await office(t);
  const sampleKey = JSON.stringify({
    installed: {
      client_id: "123456789-abc.apps.googleusercontent.com",
      client_secret: "GOCSPX-test-secret",
      project_id: "everloop-personal-test",
    },
  });
  saveGCalKey(p, sampleKey);
  // Seed a mock refresh token in .everloop/gcal.json
  writeFileSync(
    join(p.state, "gcal.json"),
    JSON.stringify({ key: parseDesktopKey(sampleKey), refresh: "1//mock-refresh-token" }, null, 2),
  );

  const added = await act({
    action: "add-idea",
    topic: "video-upscaling",
    title: "Crónica de prueba",
    note: "B-roll de calle",
    group: "Tecnología",
    toPipeline: true,
  });
  assert.equal(added.status, 200);
  const ideaId = readStudio(p, "video-upscaling").items[0]!.id;
  await act({
    action: "update-idea",
    topic: "video-upscaling",
    id: ideaId,
    dates: { shoot: "2026-12-29", publish: "2026-12-31" },
  });

  const remoteEvents = new Map<string, any>();
  const touchedUrls: string[] = [];
  let nextEventNum = 1;

  const gcalMockFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    touchedUrls.push(`${method} ${url}`);
    assert.ok(!url.includes("/calendars/primary"), "MUST NEVER touch primary calendar!");

    if (url === "https://oauth2.googleapis.com/token") {
      return new Response(
        JSON.stringify({ access_token: "ya29.mock-access", expires_in: 3600, scope: GCAL_SCOPE }),
        { status: 200 },
      );
    }
    if (url.endsWith("/calendar/v3/calendars") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}"));
      assert.equal(body.summary, "EverLoop · Contenidos");
      return new Response(JSON.stringify({ id: "sec_cal_123@group.calendar.google.com", summary: body.summary }), { status: 200 });
    }
    if (url.includes("/calendars/sec_cal_123%40group.calendar.google.com") && !url.includes("/events") && method === "GET") {
      return new Response(JSON.stringify({ id: "sec_cal_123@group.calendar.google.com", summary: "EverLoop · Contenidos" }), { status: 200 });
    }
    if (url.includes("/events") && method === "GET") {
      return new Response(JSON.stringify({ items: [...remoteEvents.values()] }), { status: 200 });
    }
    if (url.endsWith("/events") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const id = `ev_${nextEventNum++}`;
      const ev = { id, status: "confirmed", ...body };
      remoteEvents.set(id, ev);
      return new Response(JSON.stringify(ev), { status: 200 });
    }
    if (url.includes("/events/ev_") && method === "PATCH") {
      const id = decodeURIComponent(url.split("/events/")[1]!);
      const body = JSON.parse(String(init?.body ?? "{}"));
      const ev = { ...remoteEvents.get(id), ...body, id };
      remoteEvents.set(id, ev);
      return new Response(JSON.stringify(ev), { status: 200 });
    }
    if (url.includes("/events/ev_") && method === "DELETE") {
      const id = decodeURIComponent(url.split("/events/")[1]!);
      remoteEvents.delete(id);
      return new Response(null, { status: 204 });
    }
    return new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;

  // 1. Initial sync creates secondary calendar & pushes 2 milestone events with 5PM/7AM reminders
  const sync1 = await syncGoogleCalendar(o, "video-upscaling", { fetcher: gcalMockFetch });
  assert.deepEqual(sync1, { pulled: 0, pushed: 2, removed: 0, calendarSummary: "EverLoop · Contenidos" });
  assert.equal(remoteEvents.size, 2);

  const shootEv = [...remoteEvents.values()].find((e) => e.extendedProperties.private.everloopMilestone === "shoot");
  assert.ok(shootEv);
  assert.equal(shootEv.transparency, "transparent");
  assert.equal(shootEv.start.dateTime, "2026-12-29T07:00:00");
  assert.deepEqual(shootEv.reminders.overrides, [
    { method: "popup", minutes: 840 },
    { method: "popup", minutes: 0 },
  ]);

  // 2. Simulate dragging the shoot event inside Google Calendar to 2026-12-30
  shootEv.start.dateTime = "2026-12-30T07:00:00";
  shootEv.end.dateTime = "2026-12-30T08:00:00";
  const sync2 = await syncGoogleCalendar(o, "video-upscaling", { fetcher: gcalMockFetch });
  assert.equal(sync2.pulled, 1);
  assert.equal(readStudio(p, "video-upscaling").items[0]!.dates.shoot, "2026-12-30");

  // 3. Clearing publish date in EverLoop removes only that event from the secondary calendar
  await act({
    action: "update-idea",
    topic: "video-upscaling",
    id: ideaId,
    dates: { shoot: "2026-12-30", publish: "" },
  });
  const sync3 = await syncGoogleCalendar(o, "video-upscaling", { fetcher: gcalMockFetch });
  assert.equal(sync3.removed, 1);
  assert.equal(remoteEvents.size, 1);
});

test("Spanish step translator, 1-click memory document detector and costDetails endpoint work end-to-end", async (t) => {
  assert.equal(cleanMemoryPath("/mnt/memory/everloop-oiga-esto/premises/demo-pieza.md"), "premises/demo-pieza.md");
  assert.equal(stepTextEs("reads /mnt/memory/everloop-oiga-esto/premises/demo-pieza.md"), "Leyendo premises/demo-pieza.md");
  assert.equal(stepTextEs("writes /workspace/results/kit-final.md"), "Escribiendo entregas/kit-final.md");
  assert.equal(stepTextEs('runs: git commit -m "done" && git push'), "Publicando entregas en tu repositorio privado");
  assert.equal(stepTextEs("searches the web: historia de pantallas CRT"), "Buscando en la web: historia de pantallas CRT");

  const docs = extractMemoryDocs(
    "Listos los 3 caminos en /mnt/memory/everloop-oiga-esto/premises/demo-pieza.md y el kit en /kits/demo-kit.md (ver también /premises/demo-pieza.md).",
  );
  assert.deepEqual(docs, [
    { path: "/premises/demo-pieza.md", kind: "Premisa", label: "Premisa: demo pieza" },
    { path: "/kits/demo-kit.md", kind: "Kit", label: "Kit: demo kit" },
  ]);

  const { ask, session, o } = await office(t);
  session("idle");
  await o.reload();
  const res = await ask("/api/list?name=costDetails");
  assert.equal(res.status, 200);
  assert.equal(res.body.sessionCapUsd, 10);
  assert.equal(res.body.money.todayUsd, 3);
  assert.equal(res.body.rows.length, 1);
});

test("accumulative voice context (appendNote) and Psychologist Mode (needsQuestions -> curaduria.json -> mobile sync) work end-to-end", async (t) => {
  const savedToken = process.env.EVERLOOP_GITHUB_TOKEN;
  process.env.EVERLOOP_GITHUB_TOKEN = "ghp_test_psychologist_flow";
  t.after(() => {
    if (savedToken === undefined) delete process.env.EVERLOOP_GITHUB_TOKEN;
    else process.env.EVERLOOP_GITHUB_TOKEN = savedToken;
  });

  const { o, p, act } = await office(t);
  appendFileSync(join(p.root, "lab.yaml"), "\nresults_repository:\n  url: https://github.com/ZorakD/ever-loop-results\n  branch: main\n  token_env: EVERLOOP_GITHUB_TOKEN\n");

  // 1. Seed captured from mobile starts with boilerplate note
  await act({ action: "add-idea", topic: "video-upscaling", title: "Semilla ambigua por aterrizar", note: "Capturada desde el celular", group: "" });
  const seedId = readStudio(p, "video-upscaling").items[0]!.id;

  // 2. Mobile command appends voice context AND flags needsQuestions without prematurely forcing stage="premise"
  const puts: Array<{ url: string; content: string }> = [];
  const mockFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.includes("mobile/comandos.json")) {
      const body = JSON.stringify({
        commands: [
          {
            id: "ctx1",
            type: "update-idea",
            itemId: seedId,
            appendNote: "Vi esto caminando ayer pero aún no sé cuál es la tesis real.",
            needsQuestions: true,
          },
        ],
      });
      return new Response(JSON.stringify({ sha: "sha_ctx1", content: Buffer.from(body, "utf8").toString("base64") }), { status: 200 });
    }
    if (method === "GET" && url.includes("mobile/agenda.json")) {
      return new Response("Not found", { status: 404 });
    }
    if (method === "PUT") {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { content: string };
      puts.push({ url, content: Buffer.from(parsed.content, "base64").toString("utf8") });
      return new Response(JSON.stringify({ content: { sha: "sha_put" } }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;

  await syncMobileCommands(o, "video-upscaling", mockFetch);
  let board = readStudio(p, "video-upscaling");
  let item = board.items.find((i) => i.id === seedId)!;
  assert.equal(item.stage, "idea");
  assert.equal(item.needsQuestions, true);
  assert.equal(item.note, "Vi esto caminando ayer pero aún no sé cuál es la tesis real.");
  assert.match(renderIdeaBankMarkdown(board), /\[pide preguntas\]/);

  // 3. Adding another voice note on PC accumulates cleanly onto existing context
  await act({
    action: "update-idea",
    topic: "video-upscaling",
    id: seedId,
    appendNote: "Además grabé un clip corto de 10 segundos en la esquina.",
  });
  item = readStudio(p, "video-upscaling").items.find((i) => i.id === seedId)!;
  assert.match(item.note, /Vi esto caminando ayer/);
  assert.match(item.note, /Además grabé un clip corto de 10 segundos/);

  // 4. Applying Showrunner Psychologist curation stores questions & clears needsQuestions
  const curationDir = join(p.topics, "video-upscaling", "memory-seed", "ideas");
  mkdirSync(curationDir, { recursive: true });
  writeFileSync(
    join(curationDir, "curaduria.json"),
    JSON.stringify({
      generatedAt: "2026-12-28",
      summary: "Modo psicólogo: preguntas para destrabar enfoque",
      updates: [
        {
          id: seedId,
          title: "Semilla ambigua por aterrizar",
          questions: [
            "¿Qué emoción exacta sentiste al ver esa escena?",
            "¿Qué te gustaría que el espectador se cuestione al terminar el video?",
          ],
        },
      ],
    }),
  );
  const res = await applyCuration(o, "video-upscaling", false);
  assert.equal(res.updated, 1);

  item = readStudio(p, "video-upscaling").items.find((i) => i.id === seedId)!;
  assert.equal(item.needsQuestions, false);
  assert.equal(item.questions?.length, 2);
  assert.match(item.note, /Además grabé un clip corto/);
});

test("Path of Exile quest tracker supports multiple Principals, preserves each mission's color when a Secondary rises to #1, and postpones to seeds", async (t) => {
  const { o, p, act } = await office(t);
  // Mark video-upscaling as a shared content topic so computeActiveQuest builds PoE quest tiers
  appendFileSync(join(p.topics, "video-upscaling", "everloop.yaml"), "\nmode: content\n");
  await o.reload();

  await act({ action: "add-idea", topic: "video-upscaling", title: "Misión Alfa", note: "Contexto amplio de prueba con más de cuarenta y cinco caracteres reales.", toPipeline: true, priority: "main" });
  await new Promise((r) => setTimeout(r, 5));
  await act({ action: "add-idea", topic: "video-upscaling", title: "Misión Gamma", note: "Segunda misión principal elegida por el creador.", toPipeline: true, priority: "main" });
  await new Promise((r) => setTimeout(r, 5));
  await act({ action: "add-idea", topic: "video-upscaling", title: "Misión Beta", note: "", toPipeline: true, priority: "secondary" });
  await act({ action: "add-idea", topic: "video-upscaling", title: "Semilla Cruda", note: "", toPipeline: false });

  const items = readStudio(p, "video-upscaling").items;
  const alfa = items.find((i) => i.title === "Misión Alfa")!;
  const gamma = items.find((i) => i.title === "Misión Gamma")!;
  const beta = items.find((i) => i.title === "Misión Beta")!;

  // Beta (Secundaria) was touched most recently: it sits #1 at the top WITHOUT stealing the gold "main" color,
  // while BOTH Gamma and Alfa keep their gold "main" tier!
  let state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.ok(state.quests && state.quests.length >= 4);
  assert.equal(state.quests[0]!.title, "Misión Beta");
  assert.equal(state.quests[0]!.tier, "secondary");
  assert.equal(state.quests[0]!.isMostRecent, true);
  assert.equal(state.quests[0]!.stepNum, 1);
  assert.equal(state.quests[1]!.title, "Misión Gamma");
  assert.equal(state.quests[1]!.tier, "main");
  assert.equal(state.quests[2]!.title, "Misión Alfa");
  assert.equal(state.quests[2]!.tier, "main");
  assert.equal(state.quests[2]!.stepNum, 2);
  assert.ok(state.quests.some((q) => q.tier === "tertiary"));

  // Working on Alfa rises Alfa to #1 (still "main"), and then adding context to Beta rises Beta back to #1 STILL keeping "secondary"!
  await act({ action: "update-idea", topic: "video-upscaling", id: alfa.id, promoteFirst: true });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests![0]!.title, "Misión Alfa");
  assert.equal(state.quests![0]!.tier, "main");

  await act({ action: "update-idea", topic: "video-upscaling", id: beta.id, appendNote: "Nota rápida añadida mientras me dio gana trabajarla." });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests![0]!.title, "Misión Beta");
  assert.equal(state.quests![0]!.tier, "secondary");
  assert.equal(state.quests![1]!.title, "Misión Alfa");
  assert.equal(state.quests![1]!.tier, "main");
  assert.equal(state.quests![2]!.title, "Misión Gamma");
  assert.equal(state.quests![2]!.tier, "main");

  // Changing Gamma's priority to secondary flips its color in place without touching recency order
  await act({ action: "update-idea", topic: "video-upscaling", id: gamma.id, priority: "secondary" });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests![0]!.title, "Misión Beta");
  assert.equal(state.quests![2]!.title, "Misión Gamma");
  assert.equal(state.quests![2]!.tier, "secondary");

  // Direct drag-and-drop reorder in the right-side Quest Tracker (unifiedActive: true) moves Gamma above Alfa while preserving EVERY mission's color
  await act({
    action: "reorder-idea",
    topic: "video-upscaling",
    id: gamma.id,
    status: "pipeline",
    beforeId: alfa.id,
    unifiedActive: true,
  });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests![0]!.title, "Misión Beta");
  assert.equal(state.quests![0]!.tier, "secondary");
  assert.equal(state.quests![1]!.title, "Misión Gamma");
  assert.equal(state.quests![1]!.tier, "secondary");
  assert.equal(state.quests![2]!.title, "Misión Alfa");
  assert.equal(state.quests![2]!.tier, "main");

  // Postponing Beta moves it out of active quests into seeds
  await act({ action: "update-idea", topic: "video-upscaling", id: beta.id, status: "seed" });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.questStats?.inFocus, 2);
  assert.equal(state.questStats?.seeds, 2);
  assert.ok(!state.quests!.some((q) => q.title === "Misión Beta"));
});

test("phonetic STT normalizer and living Creator Bible (/creator/perfil.md) sync across PC, mobile and remote Showrunner auto-enrichment", async (t) => {
  // 1. Phonetic speech-to-text normalizer fixes common es-CO + Spanglish dictation errors without touching regular prose
  assert.equal(
    normalizeVoiceTranscript("esto va para sora d con buen birol y ei rol más un buen tumbneil del show runner sobre bader mainjof"),
    "esto va para ZorakD con buen B-roll y A-roll más un buen Thumbnail del Showrunner sobre Baader-Meinhof",
  );

  const savedToken = process.env.EVERLOOP_GITHUB_TOKEN;
  process.env.EVERLOOP_GITHUB_TOKEN = "ghp_test_creator_bible";
  t.after(() => {
    if (savedToken === undefined) delete process.env.EVERLOOP_GITHUB_TOKEN;
    else process.env.EVERLOOP_GITHUB_TOKEN = savedToken;
  });

  const { o, p, act } = await office(t);
  appendFileSync(join(p.root, "lab.yaml"), "\nresults_repository:\n  url: https://github.com/ZorakD/ever-loop-results\n  branch: main\n  token_env: EVERLOOP_GITHUB_TOKEN\n");

  // 2. Appending a voice note from PC saves to creator-bible.md and syncs to /creator/perfil.md
  await act({
    action: "append-creator-bible",
    topic: "video-upscaling",
    note: "Juego pádel dos veces por semana y siempre analizo cómo se frustra la gente en pareja.",
  });
  let bible = await readCreatorBible(o, "video-upscaling");
  assert.match(bible.text, /Juego pádel dos veces por semana/);

  // 3. Mobile bible-note command appends cleanly on sync
  const mockFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.includes("mobile/comandos.json")) {
      const body = JSON.stringify({
        commands: [
          {
            id: "b1",
            type: "bible-note",
            text: "Recuerdo dictado caminando: suelo preparar café filtrado antes de editar.",
          },
        ],
      });
      return new Response(JSON.stringify({ sha: "bsha1", content: Buffer.from(body, "utf8").toString("base64") }), { status: 200 });
    }
    if (method === "PUT") {
      return new Response(JSON.stringify({ content: { sha: "bsha2" } }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;

  const synced = await syncMobileCommands(o, "video-upscaling", mockFetch);
  assert.equal(synced.bibleNotes, 1);

  // 4. If the Showrunner appends a newly learned dated bullet in remote Anthropic memory during a session, readCreatorBible merges it back locally
  const remoteUpdated = `${(await readCreatorBible(o, "video-upscaling")).text.trimEnd()}\n- **[2026-12-28 · Auto-aprendido por Showrunner]:** Usa la expresión "de tú a tú" para explicar temas técnicos complejos.\n`;
  await o.memory("video-upscaling").write(CREATOR_BIBLE_MEMORY_PATH, remoteUpdated);

  bible = await readCreatorBible(o, "video-upscaling");
  assert.match(bible.text, /suelo preparar café filtrado antes de editar/);
  assert.match(bible.text, /Auto-aprendido por Showrunner/);
});

test("intra-column reorder-idea preserves Mission #1, filmed seeds never jump to Step 5, and Haiku auto-nudge enriches blank seeds", async (t) => {
  const { o, p, f, act } = await office(t);
  appendFileSync(join(p.topics, "video-upscaling", "everloop.yaml"), "\nmode: content\n");
  await o.reload();

  // Add 3 items in focus: add-idea unshifts, so adding C, then B, then A puts [A, B, C] in order #1, #2, #3
  await act({ action: "add-idea", topic: "video-upscaling", title: "Misión Tres", note: "Contexto detallado para la tercera idea en foco del tablero.", toPipeline: true, priority: "secondary" });
  await new Promise((r) => setTimeout(r, 5));
  await act({ action: "add-idea", topic: "video-upscaling", title: "Misión Dos", note: "Contexto detallado para la segunda idea en foco del tablero.", toPipeline: true, priority: "secondary" });
  await new Promise((r) => setTimeout(r, 5));
  await act({ action: "add-idea", topic: "video-upscaling", title: "Misión Uno", note: "Contexto detallado para la misión principal número uno.", toPipeline: true, priority: "main" });

  let focus = readStudio(p, "video-upscaling").items.filter((i) => i.status === "pipeline");
  assert.deepEqual(focus.map((i) => i.title), ["Misión Uno", "Misión Dos", "Misión Tres"]);
  const m1 = focus[0]!;
  const m2 = focus[1]!;
  const m3 = focus[2]!;

  // 1. Reorder Misión Dos below Misión Tres inside Secundarias — Misión Uno MUST remain #1 (and keep "main")!
  const reordered = await act({
    action: "reorder-idea",
    topic: "video-upscaling",
    id: m2.id,
    status: "pipeline",
    beforeId: null,
    priority: "secondary",
  });
  assert.equal(reordered.status, 200);

  focus = readStudio(p, "video-upscaling").items.filter((i) => i.status === "pipeline");
  assert.deepEqual(focus.map((i) => i.title), ["Misión Uno", "Misión Tres", "Misión Dos"]);

  let state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests?.[0]?.title, "Misión Uno");
  assert.equal(state.quests?.[0]?.tier, "main");
  assert.equal(state.quests?.[1]?.title, "Misión Tres");
  assert.equal(state.quests?.[1]?.tier, "secondary");
  assert.equal(state.quests?.[2]?.title, "Misión Dos");
  assert.equal(state.quests?.[2]?.tier, "secondary");

  // Reorder Misión Dos back before Misión Tres — Misión Uno STILL stays #1
  await act({
    action: "reorder-idea",
    topic: "video-upscaling",
    id: m2.id,
    status: "pipeline",
    beforeId: m3.id,
    priority: "secondary",
  });
  focus = readStudio(p, "video-upscaling").items.filter((i) => i.status === "pipeline");
  assert.deepEqual(focus.map((i) => i.title), ["Misión Uno", "Misión Dos", "Misión Tres"]);

  // 2. Stage mapping: a seed with B-roll clips (status="filmed", stage="idea") or stage="rundown" NEVER jumps to Step 5 (Publish Kit)
  await act({ action: "add-idea", topic: "video-upscaling", title: "Crónica con clips", note: "Tengo varios clips de viaje grabados en el teléfono.", toPipeline: false });
  const clipsItem = readStudio(p, "video-upscaling").items.find((i) => i.title === "Crónica con clips")!;
  await act({ action: "update-idea", topic: "video-upscaling", id: clipsItem.id, status: "filmed", stage: "idea", promoteFirst: true });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests?.[0]?.title, "Crónica con clips");
  assert.equal(state.quests?.[0]?.stepNum, 2); // Step 2 (Pedir 3 caminos), NOT Step 5!

  await act({ action: "update-idea", topic: "video-upscaling", id: clipsItem.id, status: "filmed", stage: "rundown", promoteFirst: true });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests?.[0]?.stepNum, 4); // Step 4 (Guion), NOT Step 5!

  await act({ action: "update-idea", topic: "video-upscaling", id: clipsItem.id, status: "filmed", stage: "edit", promoteFirst: true });
  state = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(state.quests?.[0]?.stepNum, 5); // Only stage="edit" reaches Step 5 (Kit + Portada)!

  // 3. Toggle autoNudge preference and run lightweight Haiku nudge on a blank seed
  await act({ action: "set-auto-nudge", topic: "video-upscaling", enabled: false });
  assert.equal(readStudio(p, "video-upscaling").autoNudge, false);
  await act({ action: "set-auto-nudge", topic: "video-upscaling", enabled: true });
  assert.equal(readStudio(p, "video-upscaling").autoNudge, true);

  await act({ action: "add-idea", topic: "video-upscaling", title: "Semilla fría sin contexto", note: "Capturada desde el celular", toPipeline: false });
  const rawSeed = readStudio(p, "video-upscaling").items.find((i) => i.title === "Semilla fría sin contexto")!;

  f.calls.length = 0;
  const nudged = await act({ action: "nudge-idea", topic: "video-upscaling", id: rawSeed.id });
  assert.equal(nudged.status, 200);
  assert.ok(f.ops().includes("messages.create"));

  const enriched = readStudio(p, "video-upscaling").items.find((i) => i.id === rawSeed.id)!;
  assert.match(enriched.note, /💡 /);
  assert.match(enriched.note, /❓ /);
  assert.ok(!/Capturada desde el celular/i.test(enriched.note));
  assert.equal(enriched.nudged, true);
  assert.equal(enriched.group, "Tecnología");
  assert.equal(enriched.questions?.length, 1);

  // Batch nudge drains ALL remaining un-nudged ideas (including ones that already have a creator note!) and resets pendingNudges to 0
  let stBeforeBatch = await o.state({ session: null, seq: 0, screens: 0 });
  assert.ok((stBeforeBatch.questStats?.pendingNudges ?? 0) >= 3);

  const batchRes = await act({ action: "nudge-idea", topic: "video-upscaling" });
  assert.equal(batchRes.status, 200);

  const stAfterBatch = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(stAfterBatch.questStats?.pendingNudges, 0);

  // Preserved original note on Misión Uno while appending the 2-line Haiku nudge!
  const m1After = readStudio(p, "video-upscaling").items.find((i) => i.id === m1.id)!;
  assert.match(m1After.note, /Contexto detallado para la misión principal número uno/);
  assert.match(m1After.note, /💡 /);
  assert.equal(m1After.nudged, true);
});

test("isolated team suggestions drawer blends Creator Bible and Idea Bank themes without polluting active quests until accepted", async (t) => {
  const { o, p, f, act } = await office(t);
  appendFileSync(join(p.topics, "video-upscaling", "everloop.yaml"), "\nmode: content\n");
  await o.reload();

  // Seed personal Bible context and an active idea in the bank
  await act({
    action: "append-creator-bible",
    topic: "video-upscaling",
    note: "Juego deporte de raqueta en pareja dos veces por semana y viajo con frecuencia.",
  });
  await act({
    action: "add-idea",
    topic: "video-upscaling",
    title: "Psicología de la paciencia urbana",
    note: "Observaciones sobre cómo nos desesperamos esperando cosas cotidianas.",
    group: "Psicología y curiosidades",
    toPipeline: true,
  });

  const initialCount = readStudio(p, "video-upscaling").items.length;
  f.calls.length = 0;

  // 1. Generate suggestions into the separated drawer
  const gen = await act({
    action: "generate-suggestions",
    topic: "video-upscaling",
    focus: "observaciones de conversaciones cotidianas",
    channel: "all",
    count: 4,
  });
  assert.equal(gen.status, 200);

  // Verify the prompt sent to Anthropic includes BOTH the Creator Bible and the Idea Bank theme
  const msgCall = f.calls.find((c) => c.op === "messages.create")!;
  assert.ok(msgCall);
  const sentPrompt = String(msgCall.params.messages[0].content);
  assert.match(sentPrompt, /deporte de raqueta en pareja/);
  assert.match(sentPrompt, /Psicología de la paciencia urbana/);
  assert.match(sentPrompt, /observaciones de conversaciones cotidianas/);

  // Suggestions live ONLY in board.suggestions — zero pollution of items or active quests!
  let board = readStudio(p, "video-upscaling");
  assert.equal(board.items.length, initialCount);
  assert.equal(board.suggestions?.length, 2);
  const stateBefore = await o.state({ session: null, seq: 0, screens: 0 });
  assert.equal(stateBefore.quests?.some((q) => q.title.includes("ilusión de velocidad")), false);

  // 2. Accept one suggestion into Semillas and dismiss the other
  const firstSug = board.suggestions![0]!;
  const secondSug = board.suggestions![1]!;

  const accepted = await act({
    action: "accept-suggestion",
    topic: "video-upscaling",
    id: firstSug.id,
    toPipeline: false,
    channels: ["video-upscaling"],
  });
  assert.equal(accepted.status, 200);

  const dismissed = await act({
    action: "dismiss-suggestion",
    topic: "video-upscaling",
    id: secondSug.id,
  });
  assert.equal(dismissed.status, 200);

  board = readStudio(p, "video-upscaling");
  assert.equal(board.suggestions?.length, 0);
  assert.equal(board.items.length, initialCount + 1);
  const savedSeed = board.items.find((i) => i.title === firstSug.title)!;
  assert.equal(savedSeed.status, "seed");
  assert.match(savedSeed.note, /💡 /);
  assert.match(savedSeed.note, /❓ /);
  assert.match(savedSeed.note, /🔗 Conexión:/);
  assert.ok(board.dismissedSuggestions?.includes(secondSug.title));

  // 3. Re-running generate-suggestions with the same mock titles adds 0 duplicates because one is in items and one is in dismissedSuggestions!
  await act({ action: "generate-suggestions", topic: "video-upscaling" });
  board = readStudio(p, "video-upscaling");
  assert.equal(board.suggestions?.length, 0);
});

test("Google AI Studio cover sketch checks key at $0, generates 9:16/16:9 JPEG via Interactions API, and round-trips through private binary vault", async (t) => {
  const savedGemini = process.env.GEMINI_API_KEY;
  const savedGh = process.env.EVERLOOP_GITHUB_TOKEN;
  process.env.GEMINI_API_KEY = "AIzaSyTestGoogleAiStudioKey";
  process.env.EVERLOOP_GITHUB_TOKEN = "ghp_test_binary_vault";
  t.after(() => {
    if (savedGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedGemini;
    if (savedGh === undefined) delete process.env.EVERLOOP_GITHUB_TOKEN;
    else process.env.EVERLOOP_GITHUB_TOKEN = savedGh;
  });

  const { o, p, act } = await office(t);
  await act({
    action: "add-idea",
    topic: "video-upscaling",
    title: "Portada de prueba con contraste",
    note: "Plano cerrado sobre escritorio con luz lateral cálida",
    group: "Tecnología",
  });
  const item = readStudio(p, "video-upscaling").items[0]!;

  // Fake JPEG binary bytes with non-UTF8 bytes (0xFF 0xD8 0xFF 0xE0 ... 0xFF 0xD9) to prove binary safety!
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x80, 0xfe, 0xff, 0xd9]);
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: any }> = [];

  const geminiMockFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, headers, body });

    if (url.endsWith("/v1beta/models") && method === "GET") {
      assert.equal(headers["x-goog-api-key"], "AIzaSyTestGoogleAiStudioKey");
      return new Response(JSON.stringify({ models: [{ name: "models/gemini-nano-banana-3" }] }), { status: 200 });
    }
    if (url.endsWith("/v1beta/interactions") && method === "POST") {
      assert.equal(headers["x-goog-api-key"], "AIzaSyTestGoogleAiStudioKey");
      assert.equal(headers["api-revision"], "2026-05-20");
      assert.equal(body.model, SKETCH_MODEL);
      assert.equal(body.response_format.type, "image");
      assert.equal(body.response_format.mime_type, "image/jpeg");
      assert.equal(body.response_format.aspect_ratio, "16:9");
      assert.equal(body.response_format.image_size, "1K");
      return new Response(
        JSON.stringify({
          steps: [
            {
              type: "model_output",
              content: [{ type: "image", data: fakeJpeg.toString("base64") }],
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;

  await checkGeminiKey(undefined, geminiMockFetch);
  const generated = await generateCoverSketch(
    o,
    { topic: "video-upscaling", ideaId: item.id, aspect: "16:9" },
    geminiMockFetch,
  );
  assert.equal(generated.aspect, "16:9");
  assert.equal(generated.bytes, fakeJpeg.length);

  const view = readCoverSketch(p, item.id);
  assert.equal(view.exists, true);
  assert.equal(view.hasKey, true);
  assert.equal(view.dataUrl, `data:image/jpeg;base64,${fakeJpeg.toString("base64")}`);

  // Verify binary JPEG survives private vault backup + restore byte-for-byte without UTF-8 corruption!
  appendFileSync(
    join(p.root, "lab.yaml"),
    "\nresults_repository:\n  url: https://github.com/ZorakD/ever-loop-results\n  branch: main\n  token_env: EVERLOOP_GITHUB_TOKEN\n",
  );
  const blobs = new Map<string, { content: string; encoding: string }>();
  let currentTree: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  let blobCounter = 1;
  const vaultFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url.endsWith("/repos/ZorakD/ever-loop-results") && method === "GET") {
      return new Response(JSON.stringify({ private: true }), { status: 200 });
    }
    if (url.includes("/git/ref/heads/main")) {
      return new Response(JSON.stringify({ object: { sha: "commit_1" } }), { status: 200 });
    }
    if (url.endsWith("/git/commits/commit_1")) {
      return new Response(JSON.stringify({ tree: { sha: "tree_1" } }), { status: 200 });
    }
    if (url.includes("/git/trees/tree_1")) {
      return new Response(JSON.stringify({ tree: currentTree }), { status: 200 });
    }
    if (url.endsWith("/git/blobs") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { content: string; encoding: string };
      const raw = body.encoding === "base64" ? Buffer.from(body.content, "base64") : Buffer.from(body.content, "utf8");
      const sha = `${gitBlobShaBuffer(raw)}_${blobCounter++}`;
      blobs.set(sha, body);
      return new Response(JSON.stringify({ sha }), { status: 201 });
    }
    if (url.includes("/git/blobs/") && method === "GET") {
      const sha = url.split("/git/blobs/")[1]!;
      const stored = blobs.get(sha)!;
      const b64 =
        stored.encoding === "base64" ? stored.content : Buffer.from(stored.content, "utf8").toString("base64");
      return new Response(JSON.stringify({ content: b64, encoding: "base64" }), { status: 200 });
    }
    if (url.endsWith("/git/trees") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { tree: Array<{ path: string; mode: string; type: string; sha: string }> };
      currentTree = body.tree.filter((e) => Boolean(e.sha));
      return new Response(JSON.stringify({ sha: "tree_1" }), { status: 201 });
    }
    if (url.endsWith("/git/commits") && method === "POST") {
      return new Response(JSON.stringify({ sha: "commit_2" }), { status: 201 });
    }
    if (method === "PATCH") {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;

  await backupPrivateVault(p, vaultFetch);
  const sketchDiskPath = join(p.topics, "sketches", `${item.id}.jpg`);
  rmSync(sketchDiskPath);
  assert.equal(existsSync(sketchDiskPath), false);

  await restorePrivateVault(p, vaultFetch);
  assert.equal(existsSync(sketchDiskPath), true);
  assert.deepEqual(readFileSync(sketchDiskPath), fakeJpeg);
});

test("discreet floor management renames floors, hides inactive floors non-destructively with 1-click restore, and protects last floor", async (t) => {
  const { p } = await office(t);
  assert.equal(isSafeVaultRelPath(".everloop/floors.json"), true);

  // Convert first topic to content mode and create a second content floor
  const yaml1 = join(p.topics, "video-upscaling", "everloop.yaml");
  appendFileSync(yaml1, "\nmode: content\n");
  const dir2 = join(p.topics, "segundo-piso");
  mkdirSync(dir2, { recursive: true });
  writeFileSync(join(dir2, "everloop.yaml"), readFileSync(yaml1, "utf8").replace("name: video-upscaling", "name: segundo-piso"));

  const renamed = renameStudioFloor(p, "segundo-piso", { label: "ZorakD", title: "ZorakD — Ensayos largos" });
  assert.equal(renamed.label, "ZorakD");
  assert.equal(loadProject(p, "segundo-piso").config.title, "ZorakD — Ensayos largos");

  assert.equal(visibleContentChannels(p).length, 2);
  setActiveTopic(p, "segundo-piso");

  // Hiding the active floor switches active topic to the remaining visible floor and keeps files intact
  const hidden = setFloorArchived(p, "segundo-piso", true);
  assert.equal(hidden.switchedTo, "video-upscaling");
  assert.equal(existsSync(join(dir2, "everloop.yaml")), true);
  assert.deepEqual(
    visibleContentChannels(p).map((c) => c.id),
    ["video-upscaling"],
  );

  // Refuses to hide the last visible floor
  assert.throws(() => setFloorArchived(p, "video-upscaling", true), /al menos un piso/);

  // 1-click restore brings the floor right back
  setFloorArchived(p, "segundo-piso", false);
  assert.equal(visibleContentChannels(p).length, 2);
  assert.equal(listStudioFloors(p).find((f) => f.id === "segundo-piso")?.archived, false);
});

test("Google Calendar key parser supports Desktop keys locally and Web OAuth keys with /google redirect URI on Vercel", () => {
  const desktopJson = JSON.stringify({
    installed: {
      client_id: "123456-abc.apps.googleusercontent.com",
      client_secret: "GOCSPX-desktop",
      project_id: "everloop-local",
    },
  });
  const webJson = JSON.stringify({
    web: {
      client_id: "123456-web.apps.googleusercontent.com",
      client_secret: "GOCSPX-web",
      project_id: "everloop-vercel",
      redirect_uris: ["https://mi-estudio.vercel.app/google"],
    },
  });

  // Local PC mode (site = undefined)
  assert.equal(parseDesktopKey(desktopJson, undefined).project, "everloop-local");
  assert.throws(() => parseDesktopKey(webJson, undefined), /Aplicación de escritorio/);

  // Vercel web mode (site = "https://mi-estudio.vercel.app")
  assert.equal(parseDesktopKey(webJson, "https://mi-estudio.vercel.app").project, "everloop-vercel");
  assert.throws(() => parseDesktopKey(desktopJson, "https://mi-estudio.vercel.app"), /Aplicación web/);
  assert.throws(() => parseDesktopKey(webJson, "https://otro-dominio.vercel.app"), /dirección de retorno autorizada/);
});

test("evidence-based momentum cues fire on major stage leaps and throttle minor steps without diminutives", async () => {
  const { evaluateIdeaUpdateMomentum, evaluatePromotionMomentum, resetMomentumStateForTests } = await import("../server/momentum.ts");
  resetMomentumStateForTests();

  const baseItem = {
    id: "fake-it",
    title: "Fake it until you make it",
    note: "Conversación con mi hermana en Estados Unidos y mi tío sobre proyectar seguridad total.",
    group: "Psicología y curiosidades",
    status: "pipeline" as const,
    stage: "idea" as const,
    dates: {},
    updatedAt: "2026-12-29",
  };
  const board = {
    topic: "oiga-esto",
    shared: true,
    channels: [{ id: "oiga-esto", label: "Oiga esto", active: true }],
    cadence: { current: "1/mes", target: "1/sem", horizon: "4 meses" },
    items: [baseItem],
    pendingNudges: 0,
    autoNudge: true,
    suggestions: [],
  };

  // Major stage advance always fires an advance cue with concrete evidence
  const scriptCue = evaluateIdeaUpdateMomentum(
    board,
    baseItem,
    { ...baseItem, stage: "script" },
    { addedContext: false, addedDate: false, now: 1_000 },
  );
  assert.ok(scriptCue);
  assert.equal(scriptCue.advance, true);
  assert.equal(scriptCue.role, "designer");
  assert.doesNotMatch(scriptCue.text, /\b(poquito|cosita|empujoncito|ahorita|pequeñito)\b/i);

  // Minor steps fire on 1st step, then throttle on 2nd and 3rd, and respect 45s cooldown
  const minor1 = evaluatePromotionMomentum(board, 10_000);
  assert.ok(minor1);
  assert.equal(minor1.advance, false);
  assert.equal(evaluatePromotionMomentum(board, 20_000), null);
  assert.equal(evaluatePromotionMomentum(board, 30_000), null);
  // 4th call (index 4 => 4 % 3 === 1) within 45s cooldown is still throttled
  assert.equal(evaluatePromotionMomentum(board, 40_000), null);
  // Next cycle after >45s cooldown fires cleanly
  assert.equal(evaluatePromotionMomentum(board, 100_000), null);
  assert.equal(evaluatePromotionMomentum(board, 110_000), null);
  const minorNext = evaluatePromotionMomentum(board, 120_000);
  assert.ok(minorNext);
  assert.doesNotMatch(minorNext.text, /\b(poquito|cosita|empujoncito|ahorita|pequeñito)\b/i);
});

test("deliverable matcher connects memory premises and research to matching piece and advances stage monotonically", async () => {
  const { matchDeliverablesToItems } = await import("../server/content.ts");
  const items = [
    {
      id: "pixel-cordillera",
      title: "Me robaron el Google Pixel 11 Pro en el Festival Cordillera",
      note: "Historia real del robo en Cordillera.",
      group: "Prioridad alta",
      status: "pipeline" as const,
      stage: "idea" as const,
      dates: {},
      updatedAt: "2026-12-29",
    },
    {
      id: "viajar-sim-fisica",
      title: "Viajar con SIM física tras el robo del celular",
      note: "Perder la eSIM antes de viajar.",
      group: "Viajes y crónicas",
      status: "pipeline" as const,
      stage: "idea" as const,
      dates: {},
      updatedAt: "2026-12-29",
    },
  ];
  const files = [
    { path: "/premises/robo-pixel-cordillera.md", topic: "oiga-esto" },
    { path: "/research/robo-pixel-cordillera.md", topic: "oiga-esto" },
    { path: "/research/index.md", topic: "oiga-esto" },
  ];

  const { items: synced, changed } = matchDeliverablesToItems(items, files);
  assert.equal(changed, true);
  assert.equal(synced[0]!.stage, "premise");
  assert.deepEqual(
    synced[0]!.deliverables?.map((d) => d.kind),
    ["premise", "research"],
  );
  // Does not false-match unrelated piece that only shares 1 token ("robo")
  assert.equal(synced[1]!.stage, "idea");
  assert.equal(synced[1]!.deliverables, undefined);
});

test("budget limits editor, YouTube 2-day maturity metrics formatter, and zero-knowledge QR + Master Password WebCrypto round-trip work end-to-end", async (t) => {
  const { p, act } = await office(t);

  // 1. Inline budget limits editor updates lab.yaml cleanly
  await act({
    action: "set-budget-limits",
    sessionUsd: 6,
    dailyUsd: 18,
    monthlyUsd: 90,
  });
  const labYaml = readFileSync(join(p.root, "lab.yaml"), "utf8");
  assert.match(labYaml, /session_usd:\s*6/);
  assert.match(labYaml, /daily_usd:\s*18/);
  assert.match(labYaml, /monthly_usd:\s*90/);

  // 2. YouTube read-only formatter enforces 2-day maturity rule before benchmarking
  const { formatYouTubeMetricsMarkdown } = await import("../server/youtube.ts");
  const now = Date.UTC(2027, 0, 10, 12, 0, 0);
  const md = formatYouTubeMetricsMarkdown(
    "ZorakD",
    [
      {
        id: "vid_mature",
        title: "El síndrome de París explicado",
        publishedAt: new Date(now - 5 * 86_400_000).toISOString(),
        views: 12450,
        likes: 980,
        comments: 142,
      },
      {
        id: "vid_fresh",
        title: "Video recién subido hoy",
        publishedAt: new Date(now - 4 * 3_600_000).toISOString(),
        views: 120,
        likes: 18,
        comments: 3,
      },
    ],
    now,
  );
  assert.ok(md);
  assert.match(md, /El síndrome de París explicado/);
  assert.doesNotMatch(md, /Video recién subido hoy/);

  // 3. Master Password PBKDF2 (600,000 iter) + AES-256-GCM Node <-> WebCrypto byte compatibility
  const { encryptMasterVaultBundle, decryptMasterVaultBundle } = await import("../server/remoteAuth.ts");
  const bundle = {
    anthropicKey: "sk-ant-test-key-1234567890",
    githubToken: "ghp_test_token_1234567890",
    geminiKey: "AIzaSyTestGeminiKey12345",
  };
  const envelope = await encryptMasterVaultBundle(bundle, "clave-segura-pedro-2027");
  assert.equal(envelope.v, 1);
  assert.equal(envelope.iter, 600_000);
  assert.deepEqual(await decryptMasterVaultBundle(envelope, "clave-segura-pedro-2027"), bundle);
  await assert.rejects(() => decryptMasterVaultBundle(envelope, "clave-incorrecta"), /incorrecta/i);

  // Verify browser WebCrypto (`crypto.subtle`) decrypts the exact Node envelope
  const fromB64Url = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
  const enc = new TextEncoder();
  const keyMat = await globalThis.crypto.subtle.importKey("raw", enc.encode("clave-segura-pedro-2027"), "PBKDF2", false, ["deriveKey"]);
  const webAesKey = await globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromB64Url(envelope.salt), iterations: envelope.iter, hash: "SHA-256" },
    keyMat,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const webPlain = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64Url(envelope.iv) },
    webAesKey,
    fromB64Url(envelope.ct),
  );
  assert.deepEqual(JSON.parse(new TextDecoder().decode(webPlain)), bundle);

  // 4. Ephemeral ECDH P-256 + HKDF-SHA256 + AES-256-GCM QR handshake round-trip (Android WebView <-> Vercel Web)
  const challengeId = "0123456789abcdef0123456789abcdef";
  const webPair = await globalThis.crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const webRawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", webPair.publicKey));

  // Phone side imports web's raw P-256 public key, generates ephemeral keypair, encrypts bundle
  const phoneImportedWebPub = await globalThis.crypto.subtle.importKey("raw", webRawPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const phonePair = await globalThis.crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const phoneRawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", phonePair.publicKey));
  const phoneShared = await globalThis.crypto.subtle.deriveBits({ name: "ECDH", public: phoneImportedWebPub }, phonePair.privateKey, 256);
  const phoneHkdf = await globalThis.crypto.subtle.importKey("raw", phoneShared, "HKDF", false, ["deriveKey"]);
  const phoneAes = await globalThis.crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(challengeId), info: enc.encode("everloop-qr-auth-v1") },
    phoneHkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const qrIv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const qrCt = new Uint8Array(
    await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv: qrIv }, phoneAes, enc.encode(JSON.stringify(bundle))),
  );

  // Web side derives the exact same AES-256-GCM key and decrypts
  const webImportedPhonePub = await globalThis.crypto.subtle.importKey("raw", phoneRawPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const webShared = await globalThis.crypto.subtle.deriveBits({ name: "ECDH", public: webImportedPhonePub }, webPair.privateKey, 256);
  const webHkdf = await globalThis.crypto.subtle.importKey("raw", webShared, "HKDF", false, ["deriveKey"]);
  const webQrAes = await globalThis.crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(challengeId), info: enc.encode("everloop-qr-auth-v1") },
    webHkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const qrDecrypted = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: qrIv }, webQrAes, qrCt);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(qrDecrypted)), bundle);

  // 5. Gmail App Password normalizer + AES-256-GCM server-sealed Email OTP recovery round-trip
  const { normalizeGmailAppPassword } = await import("../../src/smtp.ts");
  assert.equal(normalizeGmailAppPassword("abcd efgh ijkl mnop"), "abcdefghijklmnop");
  assert.throws(() => normalizeGmailAppPassword("corta"), /16 letras/i);

  const { sealEmailRecoveryBundle, unsealEmailRecoveryBundle, OWNER_RECOVERY_EMAIL } = await import("../server/remoteAuth.ts");
  const sealKeyB64 = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const emailPayload = {
    ownerEmail: OWNER_RECOVERY_EMAIL,
    gmailAppPassword: "abcdefghijklmnop",
    bundle,
  };
  const sealed = await sealEmailRecoveryBundle(emailPayload, sealKeyB64);
  assert.equal(sealed.v, 1);
  assert.deepEqual(await unsealEmailRecoveryBundle(sealed, sealKeyB64), emailPayload);
});
