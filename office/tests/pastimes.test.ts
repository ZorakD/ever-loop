import assert from "node:assert/strict";
import { test } from "node:test";
import { COLUMNS, flapsFor, LIT, ROWS } from "../world/flaps.ts";
import { Ori } from "../world/ori.ts";
import { together } from "../world/pastimes.ts";
import { CRT_SCREEN, DESKS, FURNITURE, LOUNGE, TEEPEE } from "../world/plan.ts";
import { Race } from "../world/race.ts";
import { BEAT, Rally } from "../world/rally.ts";
import { beanbagPropOf, loungePropOf, World, type Wanted } from "../world/world.ts";

test("table tennis players hit the ball in turns and never freeze", () => {
  const rally = new Rally(() => 0.4);
  const meet0 = () => ({ x: -0.9, y: 0.9, z: 4.0 });
  const meet1 = () => ({ x: 1.5, y: 0.9, z: 4.0 });
  let hits = 0;
  for (let t = 0; t < 20; t += 1 / 60) {
    const m0 = rally.move(0, t, meet0);
    const m1 = rally.move(1, t, meet1);
    const ball = rally.ball(t);
    if (t > BEAT * 4) {
      assert.ok(m0.plays && m1.plays);
      assert.ok(ball !== null && ball.y > 0.7);
      hits++;
    }
  }
  assert.ok(hits > 500);
});

test("the board game advances pieces by dice throws until someone wins", () => {
  const race = new Race(() => 0.85);
  const seated = [
    { name: "Researcher", plays: true },
    { name: "Designer", plays: true },
    { name: "Tester", plays: true },
    null,
  ];
  let sawWinner = false;
  for (let i = 0; i < 60 * 90; i++) {
    race.tick(1 / 60, seated);
    if (race.winner !== null) {
      sawWinner = true;
      break;
    }
  }
  assert.ok(sawWinner, "a game reaches a winner");
});

test("resting agents rotate between activities and nobody plays a 2-player game alone", () => {
  let seed = 17;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const w = new World(rnd);
  const team: Wanted[] = [
    { name: "Manager", role: "manager", state: "done", doing: "" },
    { name: "Researcher", role: "researcher", state: "done", doing: "" },
    { name: "Designer", role: "designer", state: "done", doing: "" },
    { name: "Tester", role: "tester", state: "done", doing: "" },
  ];
  w.want(team, true);
  const initial = [...w.actors.values()].map((a) => `${a.name}:${a.pose}`).join(",");
  let changed = false;
  for (let i = 0; i < 220 * 20; i++) {
    w.tick(0.05);
    const resting = [...w.actors.values()];
    for (const kind of ["table tennis", "board game", "chat"] as const) {
      const assigned = resting.filter((a) => a.rest?.kind === kind);
      if (assigned.length > 0 && together(kind)) {
        assert.ok(assigned.length >= 2, `nobody assigned alone to ${kind}`);
      }
    }
    const current = resting.map((a) => `${a.name}:${a.pose}`).join(",");
    if (resting.every((a) => a.path.length === 0) && current !== initial) changed = true;
  }
  assert.ok(changed, "resting agents switch activities over time");
});

test("split-flap pages support Spanish accents and Ñ within exact row/column grid", () => {
  const pages = flapsFor({
    lit: true,
    when: "12:45",
    title: "Oiga esto",
    text: "Diseñando guion y escaleta en español para mañana.",
  });
  assert.ok(pages.length >= 1);
  for (const p of pages) {
    assert.equal(p.length, COLUMNS * ROWS);
  }
  assert.ok(pages[0]!.startsWith(`${LIT} 12:45`));
  assert.ok(pages[0]!.includes("DISEÑANDO"));
});

test("Ori starts in his teepee, strolls around furniture, and returns home when called", () => {
  let seed = 31;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const ori = new Ori(rnd);
  assert.deepEqual([ori.x, ori.z, ori.activity], [TEEPEE.x, TEEPEE.z, "teepee"]);

  const obstacles = [
    ...DESKS.map((d) => (Math.abs(Math.sin(d.face)) > 0.5 ? { x: d.x, z: d.z, w: 0.75, d: 1.5 } : { x: d.x, z: d.z, w: 1.5, d: 0.75 })),
    ...Object.entries(FURNITURE)
      .filter(([k]) => k !== "teepee")
      .flatMap(([, v]) => (Array.isArray(v) ? v : [v])),
  ];
  const visited = new Set<string>([ori.activity]);
  for (let i = 0; i < 90 * 20; i++) {
    ori.tick(0.05);
    visited.add(ori.activity);
    if (ori.y < 0.05) {
      for (const b of obstacles) {
        assert.ok(
          Math.abs(ori.x - b.x) >= b.w / 2 || Math.abs(ori.z - b.z) >= b.d / 2,
          `Ori collided with furniture at (${ori.x}, ${ori.z})`,
        );
      }
    }
  }
  assert.ok(visited.size >= 2, "Ori visits other studio spots on his own");

  const arrive = () => {
    for (let i = 0; i < 25 * 20 && (ori.walking || ori.jumping); i++) ori.tick(0.05);
  };

  ori.goTo("perch");
  arrive();
  assert.equal(ori.walking, false);
  assert.equal(ori.activity, "perch");
  assert.ok(ori.y > 1.2, "Ori climbs up the wall steps onto his elevated perch stand");

  ori.goTo("scratch");
  arrive();
  assert.equal(ori.walking, false);
  assert.equal(ori.activity, "scratch");
  assert.equal(ori.y, 0, "Ori hops back down to the floor to use his scratcher");

  ori.goTo("roll");
  arrive();
  assert.equal(ori.walking, false);
  assert.equal(ori.activity, "roll");
  assert.equal(ori.y, 0, "Ori walks to the center floor to flop and roll");

  // Force Ori to route from center floor directly to the CRT gamer rug and verify he routes around the beanbags!
  ori.goTo("retro");
  for (let i = 0; i < 30 * 60 && (ori.walking || ori.jumping); i++) {
    ori.tick(1 / 60);
    for (const b of FURNITURE.beanbags) {
      assert.ok(
        Math.hypot(ori.x - b.x, ori.z - b.z) >= 0.48,
        `Ori clipped beanbag (${b.x}, ${b.z}) at (${ori.x}, ${ori.z})`,
      );
    }
    for (const b of obstacles) {
      assert.ok(
        Math.abs(ori.x - b.x) >= b.w / 2 || Math.abs(ori.z - b.z) >= b.d / 2,
        `Ori collided with furniture while going to CRT at (${ori.x}, ${ori.z})`,
      );
    }
  }
  assert.equal(ori.activity, "retro");

  ori.goHome();
  arrive();
  assert.equal(ori.walking, false);
  assert.equal(ori.activity, "teepee");
  assert.equal(ori.y, 0);
  assert.ok(Math.hypot(ori.x - TEEPEE.x, ori.z - TEEPEE.z) < 0.01);
});

test("CRT beanbags face the CRT screen and lounge seats mix Kindle, book, and at most one Switch", () => {
  for (const spot of LOUNGE.filter((s) => s.kind === "console")) {
    const towardCrt = Math.atan2(CRT_SCREEN.x - spot.x, CRT_SCREEN.z - spot.z);
    const diff = Math.abs(Math.atan2(Math.sin(towardCrt - spot.face), Math.cos(towardCrt - spot.face)));
    assert.ok(diff < 0.08, `beanbag at (${spot.x}, ${spot.z}) faces CRT screen (diff=${diff})`);
  }

  let seed = 53;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const w = new World(rnd);
  const team: Wanted[] = [
    { name: "Showrunner", role: "manager", state: "done", doing: "" },
    { name: "Investigador", role: "researcher", state: "done", doing: "" },
    { name: "Guionista", role: "designer", state: "done", doing: "" },
    { name: "Director Creativo", role: "tester", state: "done", doing: "" },
  ];
  w.want(team, true);
  const seenProps = new Set<string>();
  const seenBeanbag = new Set<string>();
  for (let i = 0; i < 900 * 10; i++) {
    w.tick(0.1);
    let switches = 0;
    for (const a of w.actors.values()) {
      const prop = loungePropOf(a, w);
      if (prop) seenProps.add(prop);
      const bProp = beanbagPropOf(a);
      if (bProp) seenBeanbag.add(bProp);
      if (prop === "switch") {
        switches++;
        assert.ok(Math.abs(a.z - 1.0) < 0.12, "only sofa sitters pick up the coffee-table Switch");
      }
    }
    assert.ok(switches <= 1, "never more than 1 coffee-table Switch held at once");
  }
  assert.ok(seenProps.has("kindle"), "agents read on Kindle in the lounge");
  assert.ok(seenProps.has("phone"), "agents also check their smartphone in the lounge");
  assert.ok(seenProps.has("book"), "agents read hardcover books in the lounge");
  assert.ok(seenProps.has("switch"), "a sofa agent occasionally picks up the Switch from the coffee table");
  assert.ok(seenBeanbag.has("snes"), "beanbag sitters play SNES on the CRT");
  assert.ok(seenBeanbag.has("phone") || seenBeanbag.has("kindle"), "beanbag sitters also chill reading or checking their phone");
});
