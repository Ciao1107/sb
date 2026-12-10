import { describe, expect, it, vi } from "vitest";

import type { ConnectionRow, ConnectionsData } from "../api/daemon";
import { activeConnectionCount, canCloseAllConnections, createCloseAllAction } from "./closeAllConnections";
import { emptyConnectionFilters, queryConnections } from "./connectionQuery";

// Only closedAt is read by the count; query short-circuits the closed-state test.
const data = (active: number, closed = 1): ConnectionsData => ({ loaded: true, rows: new Map(Array.from({ length: active + closed }, (_, i) => [String(i), { closedAt: i < active ? null : 100 } as ConnectionRow])) });

describe("close all connections", () => {
  it("counts all active rows beyond the 500-row display cap without counting history", () => {
    expect(activeConnectionCount(data(650, 20))).toBe(650);
  });
  it("ignores a zero-result search and closed-page filtering", () => {
    const snapshot = data(3, 0);
    const rows = queryConnections(snapshot.rows.values(), { state: "closed", sort: "date", direction: "desc", search: "no-match", filters: emptyConnectionFilters() });
    expect(rows).toHaveLength(0);
    expect(canCloseAllConnections({ data: snapshot, phase: "active" }, activeConnectionCount(snapshot))).toBe(true);
  });
  it("disables unloaded, empty, connecting and unavailable snapshots", () => {
    expect(canCloseAllConnections({ data: { ...data(1), loaded: false }, phase: "active" }, 1)).toBe(false);
    expect(canCloseAllConnections({ data: data(0), phase: "active" }, 0)).toBe(false);
    for (const phase of ["connecting", "error"] as const) expect(canCloseAllConnections({ data: data(1), phase }, 1)).toBe(false);
  });
  it("rejects disabled invocation without a pending transition or RPC", async () => {
    const close = vi.fn(); const pending = vi.fn();
    await createCloseAllAction(close, vi.fn(), pending)(false);
    expect(close).not.toHaveBeenCalled(); expect(pending).not.toHaveBeenCalled();
  });
  it("locks synchronously across same-tick invocations from both entry points", async () => {
    let finish!: () => void;
    const close = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const pending = vi.fn(); const action = createCloseAllAction(close, vi.fn(), pending);
    const first = action(true); await action(true); await action(true);
    expect(close).toHaveBeenCalledTimes(1); expect(pending.mock.calls).toEqual([[true]]);
    finish(); await first; expect(pending.mock.calls).toEqual([[true], [false]]);
  });
  it("reports failures, unlocks, and allows retry", async () => {
    const error = new Error("denied"); const close = vi.fn().mockRejectedValueOnce(error).mockResolvedValue(undefined);
    const report = vi.fn(); const pending = vi.fn(); const action = createCloseAllAction(close, report, pending);
    await action(true); await action(true);
    expect(close).toHaveBeenCalledTimes(2); expect(report).toHaveBeenCalledExactlyOnceWith(error);
    expect(pending.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
  it("also unlocks after synchronous RPC errors", async () => {
    const error = new Error("sync"); const report = vi.fn(); const pending = vi.fn();
    const action = createCloseAllAction(() => { throw error; }, report, pending);
    await action(true); await action(true);
    expect(report).toHaveBeenCalledTimes(2); expect(pending).toHaveBeenLastCalledWith(false);
  });
  it("does not clear local stream rows when RPC succeeds", async () => {
    const snapshot = data(4); const before = [...snapshot.rows];
    await createCloseAllAction(vi.fn().mockResolvedValue(undefined), vi.fn(), vi.fn())(true);
    expect([...snapshot.rows]).toEqual(before); expect(activeConnectionCount(snapshot)).toBe(4);
  });
});
