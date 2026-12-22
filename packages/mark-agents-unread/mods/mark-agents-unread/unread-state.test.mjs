import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";
import { settleUnread } from "./unread-state.mjs";
import { isForegroundShell } from "./task-processes.mjs";

const agent = (status) => ({ address: "t1", pane: "p1", status });
const terminal = (pid = 10, turn = 0) => ({ address: "t1", state: "live", pid, foreground: { pid: pid + 1 }, turn });
const markedPane = { pane: "p1", terminal: "t1" };
const otherPane = { pane: "p2", terminal: "t2" };

function fixture(saved = { t1: { left: true } }) {
  const state = { focus: null, loaded: new Set(), idle: new Map(), missing: new Map() };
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
  assert.equal(view.marks.t1.left, true);
});

test("a replacement process can start up even when the old process was observed idle", () => {
  const view = fixture();
  view.update();
  view.update({ terminals: [terminal(20)], agents: [agent("working")] });
  assert.equal(view.marks.t1.left, true);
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
    isForegroundShell,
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

test("marking an idle agent while Core still shows the shell waits for the agent PID", () => {
  const view = fixture({});
  const codex = { ...agent("idle"), app: "codex" };
  const shell = { ...terminal(10, 5), foreground: { pid: 10, name: "zsh" }, program: { shell: false } };
  const { mark } = functionsFrom(new URL("./unread.js", import.meta.url), {
    shared: () => view.marks,
    setShared: (_key, next) => { view.marks = next; },
    agents: () => [codex],
    terminals: () => [shell],
    isForegroundShell,
  }, ["mark"]);
  mark("t1");
  assert.equal(view.marks.t1.app, "codex");
  assert.equal(view.marks.t1.progress, undefined);
  view.update({ agents: [codex], terminals: [terminal(10, 5)] });
  assert.deepEqual(view.marks.t1.progress, { pid: 10, foregroundPid: 11, turn: 5 });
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

test("Claude does not inherit a Codex mark after a spell at the shell in the same pane", () => {
  const view = fixture({});
  const codex = { ...agent("idle"), app: "codex" };
  view.update({ agents: [codex], focus: markedPane });
  const { mark } = functionsFrom(new URL("./unread.js", import.meta.url), {
    shared: () => view.marks,
    setShared: (_key, next) => { view.marks = next; },
    agents: () => [codex],
    terminals: () => [terminal()],
    isForegroundShell,
  }, ["mark"]);
  mark("t1");
  assert.equal(view.marks.t1.app, "codex");
  const shell = { ...terminal(), foreground: { pid: 10 } };
  view.update({ agents: [], terminals: [shell], focus: markedPane, now: 60_000 });
  assert.ok(view.marks.t1);
  const claude = { ...agent("idle"), app: "claude-code" };
  const replacement = { ...terminal(), foreground: { pid: 12 } };
  view.update({ agents: [claude], terminals: [replacement], focus: markedPane });
  assert.deepEqual(Object.keys(view.marks), []);
});

test("a resumed agent's idle process and turn survive a sidebar reload", () => {
  const initialMark = { left: true, app: "codex", progress: { pid: 10, foregroundPid: 11, turn: 4 } };
  const view = fixture({ t1: initialMark });
  const resumed = terminal(20, 1);
  view.update({ agents: [{ ...agent("working"), app: "codex" }], terminals: [resumed] });
  assert.deepEqual(view.marks.t1, initialMark);
  view.update({ agents: [{ ...agent("idle"), app: "codex" }], terminals: [resumed] });
  assert.deepEqual(view.marks.t1.progress, { pid: 20, foregroundPid: 21, turn: 1 });

  const reloaded = fixture(JSON.parse(JSON.stringify(view.marks)));
  reloaded.update({ agents: [{ ...agent("working"), app: "codex" }], terminals: [resumed] });
  assert.deepEqual(reloaded.marks, {});
});

test("a reload during a foreground handoff keeps the saved agent until its PID returns", () => {
  const saved = { left: true, app: "codex", progress: { pid: 10, foregroundPid: 11, turn: 4 } };
  const view = fixture({ t1: saved });
  const foregroundChild = { ...terminal(10, 4), foreground: { pid: 12 } };
  view.update({ agents: [{ ...agent("working"), app: "codex" }], terminals: [foregroundChild] });
  assert.deepEqual(view.marks.t1, saved);
  // Core can report the completed turn before it refreshes the foreground PID.
  view.update({ agents: [{ ...agent("idle"), app: "codex" }], terminals: [{ ...foregroundChild, turn: 5 }] });
  assert.deepEqual(view.marks.t1, saved);
  view.update({ agents: [{ ...agent("idle"), app: "codex" }], terminals: [terminal(10, 5)] });
  assert.deepEqual(view.marks, {});
});

test("an observed return to the shell allows a same-type replacement to take over the mark", () => {
  const saved = { left: true, app: "codex", progress: { pid: 10, foregroundPid: 11, turn: 4 } };
  const shell = { ...terminal(10, 4), foreground: { pid: 10 }, program: { shell: true }, status: null };
  const view = fixture({ t1: saved });
  view.update({ agents: [], terminals: [shell] });
  assert.deepEqual(view.marks.t1, saved); // A shell in the first snapshot can be provisional.
  view.update({ agents: [{ ...agent("idle"), app: "codex" }], terminals: [terminal(10, 4)] });
  view.update({ agents: [], terminals: [shell] });
  assert.deepEqual(view.marks.t1, { left: true, app: "codex" });
  const provisional = { ...shell, program: { shell: false }, foreground: { pid: 10, name: "zsh" }, turn: 5 };
  view.update({ agents: [{ ...agent("idle"), app: "codex" }], terminals: [provisional] });
  assert.deepEqual(view.marks.t1, { left: true, app: "codex" });
  const replacement = { ...terminal(10, 5), foreground: { pid: 13 } };
  view.update({ agents: [{ ...agent("working"), app: "codex" }], terminals: [replacement] });
  assert.ok(view.marks.t1);
  view.update({ agents: [{ ...agent("idle"), app: "codex" }], terminals: [replacement] });
  assert.deepEqual(view.marks.t1.progress, { pid: 10, foregroundPid: 13, turn: 5 });
});

test("marking the focused pane does not clear it until a deliberate return", () => {
  const view = fixture({ t1: { left: false } });
  view.update({ focus: markedPane });
  view.update({ focus: null });
  assert.equal(view.marks.t1.left, false);
  view.update({ focus: otherPane });
  assert.equal(view.marks.t1.left, true);
  view.update({ focus: markedPane });
  assert.deepEqual(view.marks, {});
});

const remoteAgent = { ...agent("idle"), address: "mac/t1", pane: "mac/p1" };
const remoteTerminal = { ...terminal(), address: "mac/t1" };
const remotePane = { pane: "mac/p1", terminal: "mac/t1" };
const machinesWith = (layout) => [{ name: null, layout: "ready" }, { name: "mac", layout }];

for (const left of [true, false]) {
  test(`Herdr restoring a remote pane after a local one is not a visit (left: ${left})`, () => {
    const view = fixture({ "mac/t1": { left } });
    // The remote terminal can be listed before its machine's layout has loaded.
    view.update({ focus: otherPane, machines: machinesWith("loading"), agents: [], terminals: [remoteTerminal] });
    const loaded = { machines: machinesWith("ready"), agents: [remoteAgent], terminals: [remoteTerminal] };
    view.update({ focus: remotePane, ...loaded });
    assert.ok(view.marks["mac/t1"]);
    view.update({ focus: remotePane, ...loaded });
    assert.ok(view.marks["mac/t1"]);
    view.update({ focus: otherPane, ...loaded });
    view.update({ focus: remotePane, ...loaded });
    assert.deepEqual(view.marks, {});
  });
}

test("a visit to a remote pane counts while its machine reconnects", () => {
  const view = fixture({ "mac/t1": { left: true } });
  const remote = { agents: [remoteAgent], terminals: [remoteTerminal] };
  view.update({ focus: otherPane, machines: machinesWith("ready"), ...remote });
  view.update({ focus: otherPane, machines: machinesWith("unavailable"), ...remote });
  view.update({ focus: remotePane, machines: machinesWith("loading"), ...remote });
  assert.deepEqual(view.marks, {});
});

test("a machine removed and added again can restore its pane without a visit", () => {
  const view = fixture({ "mac/t1": { left: true } });
  const remote = { agents: [remoteAgent], terminals: [remoteTerminal] };
  view.update({ focus: otherPane, machines: machinesWith("ready"), ...remote });
  view.update({ focus: otherPane, agents: [], terminals: [] });
  view.update({ focus: remotePane, machines: machinesWith("ready"), ...remote });
  assert.ok(view.marks["mac/t1"]);
});

// Core names a shell as the foreground for the agent's whole life when the shell runs it
// without job control (`sh -c`, a script) and for some PowerShell installs on Windows.
for (const name of ["sh", "pwsh.exe"]) {
  const behind = (pid, turn) => ({ ...terminal(pid, turn), foreground: { pid, name }, program: { shell: false } });
  const codex = (status) => [{ ...agent(status), app: "codex" }];

  test(`new work clears the mark of an agent that runs behind ${name}`, () => {
    for (const finishedBetweenRenders of [false, true]) {
      const view = fixture({});
      view.update({ agents: codex("idle"), terminals: [behind(10, 4)] });
      const { mark } = functionsFrom(new URL("./unread.js", import.meta.url), {
        shared: () => view.marks,
        setShared: (_key, next) => { view.marks = next; },
        agents: () => codex("idle"),
        terminals: () => [behind(10, 4)],
        isForegroundShell,
      }, ["mark"]);
      mark("t1");
      view.update({ agents: codex("idle"), terminals: [behind(10, 4)] });
      assert.ok(view.marks.t1);
      if (!finishedBetweenRenders) view.update({ agents: codex("working"), terminals: [behind(10, 4)] });
      view.update({ agents: codex("idle"), terminals: [behind(10, 5)] });
      assert.deepEqual(Object.keys(view.marks), []);
    }
  });

  test(`an agent restored behind ${name} keeps its mark until it starts new work`, () => {
    const view = fixture({ t1: { left: true, app: "codex", progress: { pid: 10, foregroundPid: 11, turn: 4 } } });
    view.update({ agents: codex("working"), terminals: [behind(20, 4)] });
    assert.ok(view.marks.t1);
    view.update({ agents: codex("idle"), terminals: [behind(20, 5)] });
    assert.deepEqual(view.marks.t1, { left: true, app: "codex" });
    view.update({ agents: codex("idle"), terminals: [behind(20, 5)] });
    assert.ok(view.marks.t1);
    view.update({ agents: codex("working"), terminals: [behind(20, 5)] });
    assert.deepEqual(view.marks, {});
  });
}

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
