import assert from "node:assert/strict";
import { test } from "node:test";
import { Seats } from "../src/anthropic/seats.ts";
import { Activity } from "../src/cli/live/activity.ts";

const at = (minute: number) => `2026-12-26T10:${String(minute).padStart(2, "0")}:00.000000Z`;
let n = 0;
const event = (type: string, minute: number, extra: object): any => ({ id: `e${++n}`, type, processed_at: at(minute), ...extra });
const name = (role: string) => `everloop-oiga-esto-${role}`;
const called = (t: string, role: string, m: number) => event("session.thread_created", m, { session_thread_id: t, agent_name: name(role) });
const told = (t: string, role: string, m: number) => event("agent.thread_message_sent", m, { to_session_thread_id: t, to_agent_name: name(role), content: [{ type: "text", text: "Hazlo." }] });
const finished = (t: string, role: string, m: number, reason = "end_turn") => event("session.thread_status_idle", m, { session_thread_id: t, agent_name: name(role), stop_reason: { type: reason } });
const thread = (id: string, role: string, m: number, cents: number, status = "idle"): any => ({
  id,
  parent_thread_id: role === "manager" ? null : "m",
  agent: { name: name(role) },
  status,
  created_at: at(m),
  updated_at: at(m),
  usage: { active_seconds: 60, list_cost: { amount: String(cents) } },
});

const settings = (counts: Partial<Record<"researcher" | "designer" | "developer" | "tester", number>>): any => ({
  team: {
    researchers: { count: counts.researcher ?? 1 },
    designers: { count: counts.designer ?? 1 },
    developers: { count: counts.developer ?? 1 },
    testers: { count: counts.tester ?? 1 },
  },
});

test("a fresh subagent thread for a new task reuses the same employee seat", () => {
  const a = new Activity(new Seats(settings({ researcher: 1, designer: 1 })));
  a.add([called("r1", "researcher", 1), told("r1", "researcher", 1), called("d1", "designer", 2)]);
  a.add([finished("r1", "researcher", 5), finished("d1", "designer", 8)]);
  a.add([called("r2", "researcher", 12), called("d2", "designer", 14), told("r2", "researcher", 14)]);
  assert.deepEqual(["r1", "d1", "r2", "d2"].map((t) => a.name(t)), ["Researcher", "Designer", "Researcher", "Designer"]);

  const threads = [
    thread("m", "manager", 0, 200),
    thread("r1", "researcher", 1, 50),
    thread("d1", "designer", 2, 40),
    thread("r2", "researcher", 12, 30, "running"),
    thread("d2", "designer", 14, 20),
  ];
  assert.deepEqual(
    a.members(threads, true).map((m) => [m.name, m.state, m.costUsd!.toFixed(2), m.seconds]),
    [
      ["Manager", "waiting", "2.00", 60],
      ["Researcher", "working", "0.80", 120],
      ["Designer", "done", "0.60", 120],
    ],
  );
});

test("a second seat appears only when two copies actually run concurrently", () => {
  const a = new Activity(new Seats(settings({ tester: 1 })));
  a.add([called("t1", "tester", 1), called("t2", "tester", 2)]);
  assert.deepEqual([a.name("t1"), a.name("t2")], ["Tester", "Tester 2"]);
  a.add([finished("t2", "tester", 3), finished("t1", "tester", 4), called("t3", "tester", 5)]);
  assert.equal(a.name("t3"), "Tester");
});
