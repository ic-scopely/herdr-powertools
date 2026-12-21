// How long a terminal may be absent from a readable layout before its mark goes.
const GONE_MS = 10000;

function sameProcess(progress, terminal) {
  return progress && progress.pid === (terminal.pid ?? null)
    && progress.foregroundPid === (terminal.foreground?.pid ?? null);
}

export function settleUnread(state, { marks, agents, terminals, machines, focus, now }) {
  const focusedPane = focus?.pane;
  const visited = focusedPane && state.focus && state.focus !== focusedPane;
  if (focusedPane) state.focus = focusedPane;

  const ready = new Set(machines.filter((m) => m.layout === "ready").map((m) => m.name));
  const live = new Map(terminals.filter((t) => t.state === "live").map((t) => [t.address, t]));
  const present = new Set(terminals.filter((t) => t.state === "live" || t.state === "lost").map((t) => t.address));
  const byAddress = new Map(agents.map((a) => [a.address, a]));
  const idle = new Map();
  const startedWork = new Set();
  for (const [address, terminal] of live) {
    const agent = byAddress.get(address);
    const before = state.idle.get(address);
    if (!agent) {
      // A live process can briefly disappear from the agents list.
      if (sameProcess(before, terminal) && (before.pid != null || before.foregroundPid != null)) {
        idle.set(address, before);
      }
      continue;
    }
    const progress = marks[address]?.progress;
    const markedInProcess = sameProcess(progress, terminal);
    const baseline = markedInProcess ? progress : sameProcess(before, terminal) ? before : null;
    // A new process can report working during startup. Only a departure from
    // idle (or a completed turn) in the same process counts as new work. A turn
    // already complete when the mark was made cannot clear that mark.
    const busy = agent.status !== "idle" && (!markedInProcess || agent.status !== "done");
    if (baseline && (busy || terminal.turn > baseline.turn)) {
      startedWork.add(address);
    }
    if (agent.status === "idle") {
      idle.set(address, { pid: terminal.pid ?? null, foregroundPid: terminal.foreground?.pid ?? null, turn: terminal.turn });
    }
  }
  state.idle = idle;

  let next = null;
  for (const [address, mark] of Object.entries(marks)) {
    const agent = byAddress.get(address);
    let keep = mark;
    if (agent || present.has(address)) {
      state.missing.delete(address);
      const focused = focusedPane && (focus.terminal === address || agent?.pane === focusedPane);
      if (startedWork.has(address) || (visited && focused && mark.left)) keep = null;
      else if (!mark.left && focusedPane && !focused && (agent?.pane || focus.terminal)) keep = { ...mark, left: true };
    } else {
      const machine = address.includes("/") ? address.split("/")[0] : null;
      if (!ready.has(machine)) state.missing.delete(address);
      else if (state.missing.has(address)) {
        if (now - state.missing.get(address) >= GONE_MS) keep = null;
      } else state.missing.set(address, now);
    }
    if (keep === mark) continue;
    next ??= { ...marks };
    if (keep) next[address] = keep;
    else { delete next[address]; state.missing.delete(address); }
  }
  return next ?? marks;
}
