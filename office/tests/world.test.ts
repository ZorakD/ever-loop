import { test } from "node:test";
import assert from "node:assert/strict";
import { DESKS, DOOR, FURNITURE, isFree, LOUNGE, STROLL, way, type Point } from "../world/plan.ts";
import { Stage } from "../world/stage.ts";
import { World, type Wanted } from "../world/world.ts";
import type { FeedItem, OfficeState, ScreenItem, SessionInfo } from "../server/types.ts";

const MANAGER: Wanted = { name: "Manager", role: "manager", state: "working", doing: "" };
const DESIGNER: Wanted = { name: "Designer", role: "designer", state: "working", doing: "writes script.md" };

function run(w: { tick(s: number): void }, seconds: number, each: () => void = () => {}): void {
  for (let i = 0; i < seconds * 60; i++) {
    w.tick(1 / 60);
    each();
  }
}

test("every place in the office can be reached without walking through furniture", () => {
  const places: Point[] = [...DESKS.flatMap((d) => [d.sit, ...d.visit]), ...LOUNGE, ...STROLL];
  for (const to of places) {
    const path = way(DOOR.outside, to);
    assert.deepEqual(path.at(-1), { x: to.x, z: to.z });
    assert.ok(Math.hypot(to.x - path.at(-2)!.x, to.z - path.at(-2)!.z) < 0.9, `the last step to ${JSON.stringify(to)} is ${JSON.stringify(path.slice(-2))}`);
    let from: Point = DOOR.inside;
    for (const p of path.slice(1, -1)) {
      for (let k = 1; k < 20; k++) assert.ok(isFree({ x: from.x + ((p.x - from.x) * k) / 20, z: from.z + ((p.z - from.z) * k) / 20 }), `blocked on the way to ${JSON.stringify(to)}`);
      from = p;
    }
  }

  // Also check agent-to-agent transitions between any two spots (e.g. beanbag 1 -> ping-pong never cuts through beanbag 2).
  for (const start of places) {
    for (const end of places) {
      if (start === end) continue;
      const path = way(start, end);
      for (let i = 0; i < path.length - 2; i++) {
        const [a, b] = [path[i]!, path[i + 1]!];
        for (let k = 1; k < 20; k++) {
          const pt = { x: a.x + ((b.x - a.x) * k) / 20, z: a.z + ((b.z - a.z) * k) / 20 };
          assert.ok(isFree(pt), `blocked between ${JSON.stringify(start)} and ${JSON.stringify(end)} at ${JSON.stringify(pt)}`);
        }
      }
      for (const bean of FURNITURE.beanbags) {
        if (Math.hypot(start.x - bean.x, start.z - bean.z) < 0.2 || Math.hypot(end.x - bean.x, end.z - bean.z) < 0.2) continue;
        for (let i = 0; i < path.length - 1; i++) {
          const [a, b] = [path[i]!, path[i + 1]!];
          for (let k = 0; k <= 20; k++) {
            const pt = { x: a.x + ((b.x - a.x) * k) / 20, z: a.z + ((b.z - a.z) * k) / 20 };
            assert.ok(Math.hypot(pt.x - bean.x, pt.z - bean.z) >= 0.45, `path clipped beanbag at ${JSON.stringify(pt)}`);
          }
        }
      }
    }
  }
});

test("a new person comes in through the door and sits down at a desk of their role", () => {
  const w = new World(() => 0.5);
  w.want([MANAGER], true);
  assert.equal(w.actors.get("Manager")!.pose, "type");
  w.want([MANAGER, DESIGNER]);
  const dev = w.actors.get("Designer")!;
  assert.equal(dev.x, DOOR.outside.x);
  w.tick(1 / 60);
  assert.equal(dev.pose, "walk");
  run(w, 14);
  assert.equal(dev.desk!.role, "designer");
  assert.deepEqual([dev.x, dev.z, dev.pose], [dev.desk!.sit.x, dev.desk!.sit.z, "type"]);
});

test("when the office opens, everyone stays where they already are and resumes smoothly", () => {
  const stage = new Stage(new World(() => 0.5));
  stage.shut = true;
  const session = { id: "sesn_1", mode: "build", running: true, people: [
    { name: "Manager", role: "manager", joinedAt: "2026-01-01T10:00:00Z", state: "working" },
    { name: "Developer", role: "developer", joinedAt: "2026-01-01T10:01:00Z", state: "working" },
    { name: "Tester", role: "tester", joinedAt: "2026-01-01T10:02:00Z", state: "done" },
  ] } as unknown as SessionInfo;
  stage.receive({ session, team: [], feed: [], screens: [] } as unknown as OfficeState);
  const people = [...stage.world.actors.values()];
  const places = people.map((a) => [a.x, a.z, a.pose]);
  run(stage, 2);
  assert.deepEqual(people.map((a) => [a.x, a.z, a.pose]), places, "nothing moves behind the opening");

  stage.open();
  assert.equal(stage.shut, false);
  assert.deepEqual(people.map((a) => [a.x, a.z, a.pose]), places, "nobody disappears or teleports outside");
  run(stage, 2);
  assert.deepEqual(people.map((a) => [a.x, a.z, a.pose]), places);
});

test("the manager walks over, says it, and goes back to work", () => {
  const w = new World(() => 0.5);
  w.want([MANAGER, DESIGNER], true);
  w.say({ id: "1", from: "Manager", to: "Designer", text: "Build the page" });
  const [manager, dev] = [w.actors.get("Manager")!, w.actors.get("Designer")!];
  let spokeAt: Point | null = null;
  run(w, 25, () => {
    if (manager.bubble && !spokeAt) {
      spokeAt = { x: manager.x, z: manager.z };
      assert.equal(manager.bubble.text, "Build the page");
      assert.ok(Math.hypot(dev.x - manager.x, dev.z - manager.z) < 2, "stands next to the developer");
    }
  });
  assert.ok(spokeAt, "it was said");
  assert.equal(manager.bubble, null);
  assert.deepEqual([manager.pose, dev.pose, w.talks], ["type", "type", 0]);
});

test("nobody is in two conversations at once, and all of them are held in order", () => {
  const w = new World(() => 0.5);
  const others = [1, 2, 3].map((n): Wanted => ({ ...DESIGNER, name: `Designer ${n}` }));
  w.want([MANAGER, ...others], true);
  for (const o of others) w.say({ id: `task ${o.name}`, from: "Manager", to: o.name, text: "Do it" });
  for (const o of others) w.say({ id: `report ${o.name}`, from: o.name, to: "Manager", text: "Done" });
  const heard: string[] = [];
  run(w, 150, () => {
    const said = [...w.actors.values()].flatMap((a) => (a.bubble ? [a.bubble.id] : []));
    assert.ok(said.length <= 1, said.join(" and "));
    if (said[0] && !heard.includes(said[0])) heard.push(said[0]);
  });
  assert.deepEqual(heard, ["task Designer 1", "task Designer 2", "task Designer 3", "report Designer 1", "report Designer 2", "report Designer 3"]);
  assert.equal(w.talks, 0);
});

test("when the lounge is full, the others go home, and come back for new work", () => {
  const w = new World(() => 0.5);
  const team = (state: Wanted["state"]) => [{ ...MANAGER, state }, ...Array.from({ length: 16 }, (_, i): Wanted => ({ name: `Researcher ${i}`, role: "researcher", state, doing: "" }))];
  w.want(team("done"), true);
  assert.equal(w.actors.size, LOUNGE.length);
  assert.equal(w.away.size, 17 - LOUNGE.length);
  assert.ok(w.actors.has("Manager"));
  assert.equal(new Set([...w.actors.values()].map((a) => `${a.x} ${a.z}`)).size, LOUNGE.length, "everyone has a place of their own");
  const back = [...w.away][0]!;
  w.want(team("done").map((p) => (p.name === back ? { ...p, state: "working" } : p)));
  assert.ok(w.actors.has(back));
});

const at = (s: number) => new Date(Date.parse("2026-12-22T10:00:00Z") + s * 1000).toISOString();
const PEOPLE: SessionInfo["people"] = [
  { name: "Manager", role: "manager", joinedAt: at(0), state: "waiting", seconds: 60, costUsd: 1 },
  { name: "Designer", role: "designer", joinedAt: at(60), state: "working", seconds: 60, costUsd: 1 },
];
const SESSION = { id: "s1", topic: "bakery", title: "Bakery", mode: "build", running: true, createdAt: at(0), people: PEOPLE } as SessionInfo;
const FEED: FeedItem[] = [
  { seq: 1, id: "e1", at: at(5), who: "Manager", text: "reads README.md", step: true },
  { seq: 2, id: "e2", at: at(60), who: "Manager", to: "Designer", text: "Build the page", headline: "Build the page" },
  { seq: 3, id: "e3", at: at(100), who: "Designer", text: "writes app.ts", step: true },
  { seq: 4, id: "e4", at: at(900), who: "Designer", to: "Manager", text: "The page is done", headline: "The page is done" },
];
const state = (patch: Partial<OfficeState>) => ({ session: SESSION, feed: [], screens: [], team: [], ...patch }) as OfficeState;

test("live, only what was just said is acted out", () => {
  const s = new Stage(new World(() => 0.5));
  s.receive(state({ feed: FEED.slice(0, 3) }), Date.parse(at(600)));
  assert.equal(s.world.talks, 0, "the task was given ten minutes ago");
  assert.deepEqual(s.people.map((p) => [p.name, p.state, p.doing]), [["Manager", "waiting", ""], ["Designer", "working", "writes app.ts"]]);
  s.receive(state({ feed: FEED.slice(3) }), Date.parse(at(905)));
  assert.equal(s.world.talks, 1);
  s.receive(state({}), Date.parse(at(908)));
  assert.equal(s.world.talks, 1, "it is told once");
  assert.equal(s.feed.length, 4);
});

test("a session watched again shows everything in order, and ends with everyone resting", () => {
  const s = new Stage(new World(() => 0.5));
  s.receive(state({ feed: FEED }), Date.parse(at(2000)));
  s.watch({ session: SESSION, feed: FEED, screens: [] });
  assert.deepEqual([...s.world.actors.keys()], ["Manager"], "the designer has not come yet");
  const heard: string[] = [];
  let working = false;
  run(s, 120, () => {
    for (const a of s.world.actors.values()) if (a.bubble && !heard.includes(a.bubble.id)) heard.push(a.bubble.id);
    working ||= s.people.find((p) => p.name === "Designer")?.doing === "writes app.ts";
  });
  assert.deepEqual(heard, ["e2", "e4"]);
  assert.ok(working);
  assert.equal(s.replay!.playing, false);
  assert.deepEqual(s.people.map((p) => p.state), ["done", "done"]);
  s.backToNow();
  assert.deepEqual(s.people.map((p) => p.state), ["waiting", "working"]);
});

test("a computer shows what was on it at the moment that is watched", () => {
  const picture = (id: string, seconds: number): ScreenItem => ({ id, at: at(seconds), who: "Designer", kind: "picture", title: `/shots/${id}.png` });
  const [early, late] = [picture("p1", 300), picture("p2", 800)];
  const s = new Stage(new World(() => 0.5));
  assert.equal(s.computers().size, 0, "nobody was here yet");
  // Lists of different people are read at the same time, so the order is not the order in time.
  s.receive(state({ feed: FEED, screens: [late, early] }), Date.parse(at(2000)));
  assert.equal(s.seen, 2);
  assert.deepEqual(s.screenOf("Designer").map((i) => i.id), ["p2", "p1"]);
  assert.equal(s.pictures.get("Designer")?.id, "p2");
  assert.deepEqual([...s.computers()], [["manager", "Manager"], ["designer", "Designer"]]);

  s.watch({ session: SESSION, feed: FEED, screens: [late, early] });
  assert.deepEqual(s.screenOf("Designer"), []);
  s.seek(Date.parse(at(500)));
  assert.deepEqual(s.screenOf("Designer").map((i) => i.id), ["p1"]);
  assert.equal(s.pictures.get("Designer")?.id, "p1");
  s.backToNow();
  assert.equal(s.pictures.get("Designer")?.id, "p2");
});
