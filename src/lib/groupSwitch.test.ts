import { create } from "@bufbuild/protobuf";
import { describe, expect, it, vi } from "vitest";

import type { ConnectionRow, ConnectionsData } from "../api/daemon";
import type { StreamSnapshot } from "../api/stream";
import { ConnectionSchema } from "../gen/daemon/started_service_pb";
import { createGroupSwitchAction, oldGroupConnectionIds } from "./groupSwitch";

type Snapshot = StreamSnapshot<ConnectionsData>;

function row(id: string, chainList = ["N", "B", "A"], outbound = "N", closedAt: number | null = null): ConnectionRow {
  return {
    connection: create(ConnectionSchema, { id, chainList, outbound }),
    uplinkRate: 0, downlinkRate: 0, uplinkTotal: 0n, downlinkTotal: 0n, closedAt,
  };
}

function snapshot(entries: [string, ConnectionRow][] = [], phase: Snapshot["phase"] = "active", loaded = true): Snapshot {
  return { phase, data: { rows: new Map(entries), loaded } };
}

function matchingSnapshot(count = 1): Snapshot {
  return snapshot(Array.from({ length: count }, (_, index) => [`old-${index}`, row(`embedded-${index}`)]));
}

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}

function harness(initial = matchingSnapshot()) {
  let current = initial;
  const connections = vi.fn(() => current);
  const select = vi.fn((_group: string, _target: string, _signal: AbortSignal): Promise<void> => Promise.resolve());
  const close = vi.fn((_id: string, _signal: AbortSignal): Promise<void> => Promise.resolve());
  const action = createGroupSwitchAction({ connections, select, close });
  return { action, connections, select, close, setSnapshot: (next: Snapshot) => { current = next; } };
}

const signal = () => new AbortController().signal;
const switched = (requested: number, failed = 0, tracking = true) => ({ status: "switched", tracking, requested, failed });
const closedIds = (h: ReturnType<typeof harness>) => h.close.mock.calls.map(([id]) => id);

// Drain only promise continuations; no real daemon, network, timers or polling.
async function flushMicrotasks() {
  for (let index = 0; index < 12; index++) await Promise.resolve();
}

const unavailable = [
  ["connecting", false], ["connecting", true], ["error", false], ["error", true], ["active", false],
] as const;

describe("oldGroupConnectionIds", () => {
  it.each(["A", "B", "N"])("uses exact historical chain [N, B, A] for %s", (group) => {
    expect(oldGroupConnectionIds(matchingSnapshot(), group)).toEqual(["old-0"]);
  });

  it("distinguishes nested groups and unrelated groups sharing the same leaf", () => {
    const state = snapshot([
      ["nested", row("1")], ["direct", row("2", ["N", "A"])],
      ["other", row("3", ["N", "C"])], ["leaf-only", row("4", [])],
      ["outbound-is-group", row("5", [], "A")],
    ]);
    expect(oldGroupConnectionIds(state, "A")).toEqual(["nested", "direct"]);
    expect(oldGroupConnectionIds(state, "B")).toEqual(["nested"]);
    expect(oldGroupConnectionIds(state, "C")).toEqual(["other"]);
    expect(oldGroupConnectionIds(state, "unrecorded-parent")).toEqual([]);
  });

  it("requires exact case and whole tags, not substring, whitespace or outbound equality", () => {
    const chains = [["A", "A"], ["a"], ["AA"], ["prefix-A"], ["A-suffix"], [" A"], ["A "], []];
    const state = snapshot(chains.map((chain, index) => [String(index), row(String(index), chain, "A")]));
    expect(oldGroupConnectionIds(state, "A")).toEqual(["0"]);
  });

  it("uses only row.closedAt === null, excluding history even at timestamp zero", () => {
    const active = row("active");
    active.connection.closedAt = 123n;
    const state = snapshot([["active", active], ["zero", row("zero", ["A"], "N", 0)], ["history", row("history", ["A"], "N", 10)]]);
    expect(oldGroupConnectionIds(state, "A")).toEqual(["active"]);
  });

  it("takes unique Map keys, not embedded IDs, including duplicate or empty embedded IDs", () => {
    const state = snapshot([["event-1", row("duplicate")], ["event-2", row("duplicate")], ["event-3", row("")]]);
    expect(oldGroupConnectionIds(state, "A")).toEqual(["event-1", "event-2", "event-3"]);
  });

  it.each(unavailable)("cannot capture %s / loaded=%s, even with stale matching rows", (phase, loaded) => {
    expect(oldGroupConnectionIds({ ...matchingSnapshot(), phase, data: { ...matchingSnapshot().data, loaded } }, "A")).toBeNull();
  });

  it("returns an independent empty or populated ID list without changing the snapshot", () => {
    expect(oldGroupConnectionIds(snapshot(), "A")).toEqual([]);
    const state = matchingSnapshot();
    const before = structuredClone(state);
    oldGroupConnectionIds(state, "A")!.push("not-an-event");
    expect(oldGroupConnectionIds(state, "A")).toEqual(["old-0"]);
    expect(state).toEqual(before);
  });
});

describe("createGroupSwitchAction ordering and scope", () => {
  it("does nothing for an unchanged selection", async () => {
    const h = harness();
    expect(await h.action("A", "N", "N", signal())).toEqual({ status: "unchanged" });
    expect(h.connections).not.toHaveBeenCalled();
    expect(h.select).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "N", "new", signal())).toEqual(switched(1));
  });

  it("captures before select, waits for acknowledgment, then uses Map IDs and the same signal", async () => {
    const h = harness();
    const selection = deferred();
    const order: string[] = [];
    const abortSignal = signal();
    h.connections.mockImplementation(() => { order.push("snapshot"); return matchingSnapshot(); });
    h.select.mockImplementation(() => { order.push("select"); return selection.promise; });
    h.close.mockImplementation(() => { order.push("close"); return Promise.resolve(); });
    const result = h.action("A", "previous-not-a-leaf", "new", abortSignal);
    expect(order).toEqual(["snapshot", "select"]);
    expect(h.select).toHaveBeenCalledExactlyOnceWith("A", "new", abortSignal);
    expect(h.close).not.toHaveBeenCalled();
    selection.resolve();
    expect(await result).toEqual(switched(1));
    expect(order).toEqual(["snapshot", "select", "snapshot", "close"]);
    expect(h.close).toHaveBeenCalledExactlyOnceWith("old-0", abortSignal);
  });

  it.each(["reject", "throw"])("never closes on selection %s and releases the lock", async (mode) => {
    const h = harness();
    const error = new Error("selection denied");
    h.select.mockImplementationOnce(() => {
      if (mode === "throw") throw error;
      return Promise.reject(error);
    });
    await expect(h.action("A", "old", "new", signal())).rejects.toBe(error);
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });

  it("does not close while a deferred selection is pending or when it later rejects", async () => {
    const h = harness();
    const selection = deferred();
    h.select.mockReturnValueOnce(selection.promise);
    const pending = h.action("A", "old", "new", signal());
    const rejection = expect(pending).rejects.toThrow("deferred denial");
    await flushMicrotasks();
    expect(h.close).not.toHaveBeenCalled();
    selection.reject(new Error("deferred denial"));
    await rejection;
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });

  it("freezes membership before even synchronous select-side stream changes", async () => {
    const initial = matchingSnapshot();
    const excluded = row("excluded", ["N", "C"]);
    initial.data.rows.set("previously-excluded", excluded);
    const h = harness(initial);
    h.select.mockImplementationOnce(() => {
      initial.data.rows.delete("old-0");
      initial.data.rows.set("new-on-old-leaf", row("new-old"));
      initial.data.rows.set("new-on-new-leaf", row("new-new", ["new", "A"], "new"));
      excluded.connection.chainList.push("A");
      return Promise.resolve();
    });
    expect(await h.action("A", "old", "new", signal())).toEqual(switched(1));
    expect(closedIds(h)).toEqual(["old-0"]);
  });

  it("does not re-evaluate captured membership from the new topology or leaf", async () => {
    const h = harness();
    const selection = deferred();
    h.select.mockReturnValueOnce(selection.promise);
    const pending = h.action("A", "old", "new", signal());
    h.setSnapshot(snapshot([["old-0", row("different-embedded-id", ["new", "C"], "new")], ["new-id", row("new-id")]]));
    selection.resolve();
    expect(await pending).toEqual(switched(1));
    expect(closedIds(h)).toEqual(["old-0"]);
  });

  it("keeps unrelated, empty-chain and closed rows out of every close request", async () => {
    const h = harness(snapshot([
      ["eligible", row("wrong-id")], ["shared-leaf", row("shared", ["N", "C"])],
      ["empty-chain", row("empty", [], "A")], ["wrong-case", row("case", ["a"], "A")],
      ["substring", row("substring", ["AA"], "A")], ["closed", row("closed", ["A"], "A", 0)],
    ]));
    expect(await h.action("A", "N", "new", signal())).toEqual(switched(1));
    expect(closedIds(h)).toEqual(["eligible"]);
  });

  it("treats an active loaded empty snapshot as tracked without any global close", async () => {
    const h = harness(snapshot());
    expect(await h.action("A", "old", "new", signal())).toEqual(switched(0));
    expect(h.select).toHaveBeenCalledTimes(1);
    expect(h.close).not.toHaveBeenCalled();
  });
});

describe("createGroupSwitchAction tracking and stream changes", () => {
  it.each(unavailable)("selects without cleanup when capture is %s / loaded=%s, even if tracking recovers", async (phase, loaded) => {
    const state = matchingSnapshot();
    const h = harness({ ...state, phase, data: { ...state.data, loaded } });
    const selection = deferred();
    h.select.mockReturnValueOnce(selection.promise);
    const pending = h.action("A", "old", "new", signal());
    h.setSnapshot(matchingSnapshot(3));
    selection.resolve();
    expect(await pending).toEqual(switched(0, 0, false));
    expect(h.select).toHaveBeenCalledTimes(1);
    expect(h.connections).toHaveBeenCalledTimes(1);
    expect(h.close).not.toHaveBeenCalled();
  });

  it.each(unavailable)("retains captured IDs when tracking becomes %s / loaded=%s; stale closed rows cannot skip them", async (phase, loaded) => {
    const h = harness();
    const selection = deferred();
    h.select.mockReturnValueOnce(selection.promise);
    const pending = h.action("A", "old", "new", signal());
    h.setSnapshot(snapshot([["old-0", row("embedded-0", ["A"], "N", 100)], ["new-id", row("new-id")]], phase, loaded));
    selection.resolve();
    expect(await pending).toEqual(switched(1));
    expect(closedIds(h)).toEqual(["old-0"]);
  });

  it("skips IDs definitely closed before dispatch and counts only actual requests", async () => {
    const h = harness(matchingSnapshot(3));
    const selection = deferred();
    h.select.mockReturnValueOnce(selection.promise);
    const pending = h.action("A", "old", "new", signal());
    h.setSnapshot(snapshot([
      ["old-0", row("embedded-0", ["A"], "N", 0)],
      ["old-1", row("embedded-1", ["A"], "N", 10)], ["old-2", row("embedded-2")],
    ]));
    selection.resolve();
    expect(await pending).toEqual(switched(1));
    expect(closedIds(h)).toEqual(["old-2"]);
  });

  it("reports zero requested when every captured ID has become closed", async () => {
    const h = harness();
    h.select.mockImplementationOnce(() => {
      h.setSnapshot(snapshot([["old-0", row("embedded-0", ["A"], "N", 1)]]));
      return Promise.resolve();
    });
    expect(await h.action("A", "old", "new", signal())).toEqual(switched(0));
    expect(h.close).not.toHaveBeenCalled();
  });

  it("does not infer closed status from a missing row after a reconnect reset", async () => {
    const h = harness();
    h.select.mockImplementationOnce(() => { h.setSnapshot(snapshot()); return Promise.resolve(); });
    expect(await h.action("A", "old", "new", signal())).toEqual(switched(1));
    expect(closedIds(h)).toEqual(["old-0"]);
  });

  it("does not mutate rows, protobuf fields, counters or Map contents on success or failure", async () => {
    const state = matchingSnapshot(2);
    const before = structuredClone(state);
    const entries = [...state.data.rows];
    for (const value of state.data.rows.values()) {
      Object.freeze(value.connection.chainList);
      Object.freeze(value.connection);
      Object.freeze(value);
    }
    const set = vi.spyOn(state.data.rows, "set");
    const remove = vi.spyOn(state.data.rows, "delete");
    const clear = vi.spyOn(state.data.rows, "clear");
    Object.freeze(state.data);
    Object.freeze(state);
    const h = harness(state);
    h.close.mockRejectedValueOnce(new Error("close denied"));
    expect(await h.action("A", "old", "new", signal())).toEqual(switched(2, 1));
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    set.mockRestore(); remove.mockRestore(); clear.mockRestore();
    expect(state).toEqual(before);
    expect([...state.data.rows]).toEqual(entries);
    for (const [id, value] of entries) expect(state.data.rows.get(id)).toBe(value);
  });
});

describe("createGroupSwitchAction per-group locking", () => {
  it("locks synchronously, rejects same-group overlap and permits different groups", async () => {
    const h = harness();
    const selectionA = deferred();
    const selectionB = deferred();
    const closing = deferred();
    h.select.mockImplementation((group) => group === "A" ? selectionA.promise : selectionB.promise);
    h.close.mockReturnValue(closing.promise);
    const first = h.action("A", "old", "new", signal());
    const busy = h.action("A", "old", "other", signal());
    const independent = h.action("B", "old", "new", signal());
    expect(h.select).toHaveBeenCalledTimes(2);
    expect(h.connections).toHaveBeenCalledTimes(2);
    expect(await busy).toEqual({ status: "busy" });
    selectionA.resolve();
    selectionB.resolve();
    await flushMicrotasks();
    expect(await h.action("A", "old", "other", signal())).toEqual({ status: "busy" });
    expect(h.close).toHaveBeenCalledTimes(2);
    closing.resolve();
    expect(await first).toEqual(switched(1));
    expect(await independent).toEqual(switched(1));
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });

  it("acquires the lock before invoking the synchronous snapshot callback", async () => {
    const h = harness();
    let overlapping: ReturnType<typeof h.action> | undefined;
    h.connections.mockImplementationOnce(() => {
      overlapping = h.action("A", "old", "overlap", signal());
      return matchingSnapshot();
    });
    expect(await h.action("A", "old", "new", signal())).toEqual(switched(1));
    expect(await overlapping).toEqual({ status: "busy" });
    expect(h.select).toHaveBeenCalledTimes(1);
  });

  it("also releases the lock after snapshot access throws", async () => {
    const h = harness();
    const error = new Error("snapshot failed");
    h.connections.mockImplementationOnce(() => { throw error; });
    await expect(h.action("A", "old", "new", signal())).rejects.toBe(error);
    expect(h.select).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });
});

describe("createGroupSwitchAction close workers", () => {
  it("counts synchronous and asynchronous failures independently and continues every captured ID", async () => {
    const h = harness(matchingSnapshot(10));
    h.close.mockImplementation((id) => {
      if (id === "old-0") throw new Error("synchronous close failure");
      if (id === "old-1") return Promise.reject(new Error("close denied"));
      if (id === "old-2") return Promise.reject(new DOMException("RPC canceled independently", "AbortError"));
      return Promise.resolve();
    });
    expect(await h.action("A", "old", "new", signal())).toEqual(switched(10, 3));
    expect(closedIds(h)).toEqual(Array.from({ length: 10 }, (_, index) => `old-${index}`));
    expect(h.select).toHaveBeenCalledTimes(1);
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(10, 3));
  });

  it("keeps at most six close requests in flight, even across multiple batches", async () => {
    const count = 19;
    const h = harness(matchingSnapshot(count));
    const gates = new Map<string, ReturnType<typeof deferred>>();
    let active = 0;
    let peak = 0;
    h.close.mockImplementation((id) => {
      const gate = deferred();
      gates.set(id, gate);
      peak = Math.max(peak, ++active);
      return gate.promise.finally(() => { active--; });
    });
    const pending = h.action("A", "old", "new", signal());
    await flushMicrotasks();
    expect(h.close).toHaveBeenCalledTimes(6);
    expect(active).toBe(6);
    for (let index = 0; index < count; index++) {
      const gate = gates.get(`old-${index}`);
      expect(gate).toBeDefined();
      gate!.resolve();
      await flushMicrotasks();
      expect(active).toBe(Math.min(6, count - index - 1));
      expect(peak).toBe(6);
    }
    expect(await pending).toEqual(switched(count));
    expect(new Set(closedIds(h)).size).toBe(count);
    expect(active).toBe(0);
  });

  it("rechecks queued IDs just before dispatch, skipping new closed evidence without widening scope", async () => {
    const h = harness(matchingSnapshot(8));
    const firstBatch = deferred();
    h.close.mockReturnValue(firstBatch.promise);
    const pending = h.action("A", "old", "new", signal());
    await flushMicrotasks();
    expect(h.close).toHaveBeenCalledTimes(6);
    const next = matchingSnapshot(8);
    next.data.rows.get("old-6")!.closedAt = 0;
    next.data.rows.get("old-7")!.closedAt = 100;
    next.data.rows.set("new-id", row("new-id"));
    h.setSnapshot(next);
    firstBatch.resolve();
    expect(await pending).toEqual(switched(6));
    expect(closedIds(h)).toEqual(["old-0", "old-1", "old-2", "old-3", "old-4", "old-5"]);
  });
});

describe("createGroupSwitchAction cancellation", () => {
  it.each(["old", "new"])("rejects an already aborted signal before doing anything (target %s) and remains reusable", async (target) => {
    const h = harness();
    const controller = new AbortController();
    controller.abort();
    await expect(h.action("A", "old", target, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(h.connections).not.toHaveBeenCalled();
    expect(h.select).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });

  it("honors cancellation raised by the snapshot callback before selection dispatch", async () => {
    const h = harness();
    const controller = new AbortController();
    h.connections.mockImplementationOnce(() => { controller.abort(); return matchingSnapshot(); });
    await expect(h.action("A", "old", "new", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(h.select).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });

  it.each(["resolve", "reject"])("releases promptly if selection ignores abort; late %s cannot close or unlock a newer operation", async (late) => {
    const h = harness();
    const oldSelection = deferred();
    const newSelection = deferred();
    const controller = new AbortController();
    h.select.mockReturnValueOnce(oldSelection.promise).mockReturnValueOnce(newSelection.promise);
    const canceled = h.action("A", "old", "new", controller.signal);
    controller.abort();
    await expect(canceled).rejects.toMatchObject({ name: "AbortError" });
    expect(h.close).not.toHaveBeenCalled();
    const retrySignal = signal();
    const retry = h.action("A", "old", "retry", retrySignal);
    expect(h.select).toHaveBeenCalledTimes(2);
    if (late === "resolve") oldSelection.resolve();
    else oldSelection.reject(new Error("late selection failure"));
    await flushMicrotasks();
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "overlap", signal())).toEqual({ status: "busy" });
    newSelection.resolve();
    expect(await retry).toEqual(switched(1));
    expect(h.close).toHaveBeenCalledExactlyOnceWith("old-0", retrySignal);
  });

  it("does not close if selection resolves and cancellation wins before the continuation", async () => {
    const h = harness();
    const selection = deferred();
    const controller = new AbortController();
    h.select.mockReturnValueOnce(selection.promise);
    const pending = h.action("A", "old", "new", controller.signal);
    selection.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });

  it("does not dispatch a close if cancellation occurs while reading its latest snapshot", async () => {
    const h = harness();
    const controller = new AbortController();
    h.connections.mockReturnValueOnce(matchingSnapshot()).mockImplementationOnce(() => {
      controller.abort();
      return matchingSnapshot();
    });
    await expect(h.action("A", "old", "new", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(h.close).not.toHaveBeenCalled();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });

  it("stops all queued closes promptly on abort, even when the six in-flight RPCs ignore it", async () => {
    const h = harness(matchingSnapshot(9));
    const closing = deferred();
    const controller = new AbortController();
    h.close.mockReturnValue(closing.promise);
    const pending = h.action("A", "old", "new", controller.signal);
    await flushMicrotasks();
    expect(h.close).toHaveBeenCalledTimes(6);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const oldCalls = [...h.close.mock.calls];
    expect(oldCalls.every(([, abortSignal]) => abortSignal === controller.signal && abortSignal.aborted)).toBe(true);
    h.close.mockResolvedValue(undefined);
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(9));
    expect(h.close).toHaveBeenCalledTimes(15);
    closing.resolve();
    await flushMicrotasks();
    expect(h.close).toHaveBeenCalledTimes(15);
    expect(h.close.mock.calls.filter(([, abortSignal]) => abortSignal === controller.signal)).toHaveLength(6);
  });

  it("halts immediately when the first close synchronously aborts the lifecycle signal", async () => {
    const h = harness(matchingSnapshot(9));
    const controller = new AbortController();
    h.close.mockImplementationOnce(() => { controller.abort(); return Promise.resolve(); });
    await expect(h.action("A", "old", "new", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(h.close).toHaveBeenCalledExactlyOnceWith("old-0", controller.signal);
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(9));
  });

  it("rejects abort instead of reporting a partial failure or requesting more IDs", async () => {
    const h = harness(matchingSnapshot(8));
    const controller = new AbortController();
    h.close.mockImplementationOnce(() => {
      controller.abort();
      return Promise.reject(new Error("transport canceled"));
    });
    await expect(h.action("A", "old", "new", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(8));
  });

  it("removes every abort listener after successful and failed RPCs settle", async () => {
    const h = harness(matchingSnapshot(2));
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, "addEventListener");
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    h.close.mockRejectedValueOnce(new Error("close denied"));
    expect(await h.action("A", "old", "new", controller.signal)).toEqual(switched(2, 1));
    const listeners = add.mock.calls.filter(([type]) => type === "abort").map(([, listener]) => listener);
    expect(listeners).toHaveLength(3);
    for (const listener of listeners) expect(remove).toHaveBeenCalledWith("abort", listener);
    add.mockRestore(); remove.mockRestore();
  });

  it("cleans the abort listener immediately even when an aborted RPC never settles", async () => {
    const h = harness();
    const neverSettles = deferred();
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, "addEventListener");
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    h.select.mockReturnValueOnce(neverSettles.promise);
    const pending = h.action("A", "old", "new", controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const listener = add.mock.calls[0][1];
    expect(remove).toHaveBeenCalledWith("abort", listener);
    expect(h.close).not.toHaveBeenCalled();
    add.mockRestore(); remove.mockRestore();
    expect(await h.action("A", "old", "retry", signal())).toEqual(switched(1));
  });
});
