// How long a terminal may be absent from a readable layout before its mark goes.
const GONE_MS = 10000;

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
    if (!agent) continue;
    const process = `${terminal.pid ?? ""}:${terminal.foreground?.pid ?? ""}`;
    const before = state.idle.get(address);
    // A new process can report working during startup. Only a departure from
    // idle (or a completed turn) in the same process counts as new work.
    if (before?.process === process && (agent.status !== "idle" || terminal.turn > before.turn)) {
      startedWork.add(address);
    }
    if (agent.status === "idle") idle.set(address, { process, turn: terminal.turn });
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
