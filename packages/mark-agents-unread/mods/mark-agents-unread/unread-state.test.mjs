import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";
import { settleUnread } from "./unread-state.mjs";

const agent = (status) => ({ address: "t1", pane: "p1", status });
const terminal = (pid = 10, turn = 0) => ({ address: "t1", state: "live", pid, foreground: { pid: pid + 1 }, turn });
const markedPane = { pane: "p1", terminal: "t1" };
const otherPane = { pane: "p2", terminal: "t2" };

function fixture(saved = { t1: { left: true } }) {
  const state = { focus: null, idle: new Map(), missing: new Map() };
  let current = saved;
  return {
    get marks() { return current; },
    set marks(value) { current = value; },
    update(fields = {}) {
      current = settleUnread(state, {
        marks: current, agents: [agent("idle")], terminals: [terminal()],
        machines: [{ name: null, layout: "ready" }], focus: otherPane, now: 0, ...fields,
      });
      return current;
    },
  };
}

test("restored focus and a kept terminal without an agent preserve an unread mark", () => {
  const view = fixture();
  view.update({ focus: markedPane, agents: [], terminals: [{ address: "t1", state: "lost" }] });
  view.update({ focus: markedPane, agents: [], terminals: [terminal()], now: 30_000 });
  view.update({ focus: markedPane, agents: [agent("working")] });
  view.update({ focus: markedPane });
  assert.deepEqual(view.marks, { t1: { left: true } });
});

test("a replacement process can start up even when the old process was observed idle", () => {
  const view = fixture();
  view.update();
  view.update({ terminals: [terminal(20)], agents: [agent("working")] });
  assert.deepEqual(view.marks, { t1: { left: true } });
  view.update({ terminals: [terminal(20)] });
  view.update({ terminals: [terminal(20)], agents: [agent("working")] });
  assert.deepEqual(view.marks, {});
});

test("a real new turn clears a mark even if working finishes between renders", () => {
  const view = fixture();
  view.update({ terminals: [terminal(10, 4)] });
  view.update({ terminals: [terminal(10, 5)] });
  assert.deepEqual(view.marks, {});
});

test("a fresh mark survives the sidebar catching up with an already completed turn", () => {
  const view = fixture({});
  view.update({ terminals: [terminal(10, 4)] });
  const { mark } = functionsFrom(new URL("./unread.js", import.meta.url), {
    shared: () => view.marks,
    setShared: (_key, next) => { view.marks = next; },
    agents: () => [agent("idle")],
    terminals: () => [terminal(10, 5)],
  }, ["mark"]);
  mark("t1");
  assert.equal(view.marks.t1.progress.turn, 5);
  view.update({ terminals: [terminal(10, 5)], agents: [agent("done")] });
  assert.ok(view.marks.t1);
  view.update({ terminals: [terminal(10, 5)] });
  assert.ok(view.marks.t1);
  view.update({ terminals: [terminal(10, 5)], agents: [agent("working")] });
  assert.deepEqual(Object.keys(view.marks), []);
});

test("a live process keeps its idle observation while the agent is missing", () => {
  const view = fixture();
  view.update();
  view.update({ agents: [] });
  assert.ok(view.marks.t1);
  view.update({ agents: [agent("working")] });
  assert.deepEqual(view.marks, {});
});

test("a replacement process does not inherit the missing agent's idle observation", () => {
  const view = fixture();
  view.update();
  view.update({ agents: [], terminals: [terminal(20)] });
  view.update({ agents: [agent("working")], terminals: [terminal(20)] });
  assert.ok(view.marks.t1);
});

test("marking the focused pane does not clear it until a deliberate return", () => {
  const view = fixture({ t1: { left: false } });
  view.update({ focus: markedPane });
  view.update({ focus: null });
  assert.deepEqual(view.marks, { t1: { left: false } });
  view.update({ focus: otherPane });
  assert.deepEqual(view.marks, { t1: { left: true } });
  view.update({ focus: markedPane });
  assert.deepEqual(view.marks, {});
});

test("Mark as read clears a mark and later updates do not restore it", () => {
  const view = fixture();
  view.update({ focus: markedPane });
  const { unmark } = functionsFrom(new URL("./unread.js", import.meta.url), {
    shared: () => view.marks,
    setShared: (_key, next) => { view.marks = next; },
  }, ["unmark"]);
  unmark("t1");
  view.update({ focus: markedPane });
  assert.deepEqual(Object.keys(view.marks), []);
});

test("only a closed terminal missing from a readable layout ages out", () => {
  const view = fixture();
  view.update({ agents: [], terminals: [], machines: [{ name: null, layout: "loading" }] });
  view.update({ agents: [], terminals: [terminal()], now: 30_000 });
  view.update({ agents: [], terminals: [], now: 40_000 });
  view.update({ agents: [], terminals: [], now: 49_999 });
  assert.deepEqual(view.marks, { t1: { left: true } });
  view.update({ agents: [], terminals: [{ address: "t1", state: "finished" }], now: 50_000 });
  assert.deepEqual(view.marks, {});
});
