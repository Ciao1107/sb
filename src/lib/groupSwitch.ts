import type { ConnectionsData } from "../api/daemon";
import type { StreamSnapshot } from "../api/stream";

// Only an exact historical chain tag proves group membership. Outbound is the
// final leaf, which may be shared by unrelated groups. Event Map keys, not the
// embedded connection IDs, are the authoritative IDs accepted by CloseConnection.
export function oldGroupConnectionIds(snapshot: StreamSnapshot<ConnectionsData>, group: string): string[] | null {
  if (snapshot.phase !== "active" || !snapshot.data.loaded) return null;
  const ids: string[] = [];
  for (const [id, row] of snapshot.data.rows) {
    if (row.closedAt === null && row.connection.chainList.includes(group)) ids.push(id);
  }
  return ids;
}

export type GroupSwitchResult =
  | { status: "unchanged" | "busy" }
  | {
    status: "switched";
    /** Whether a usable pre-selection snapshot was captured, even if empty. */
    tracking: boolean;
    /** Actual CloseConnection invocations, excluding IDs reported closed. */
    requested: number;
    /** Failed close invocations; aborts reject the action instead. */
    failed: number;
  };

interface GroupSwitchApi {
  connections(): StreamSnapshot<ConnectionsData>;
  select(group: string, target: string, signal: AbortSignal): Promise<void>;
  close(id: string, signal: AbortSignal): Promise<void>;
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
}

// Stop waiting and release the group lock even if a transport ignores abort.
// Attaching both handlers also consumes any late RPC rejection after abort.
function runAbortable(operation: () => Promise<void>, signal: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      operation().then(
        () => { cleanup(); resolve(); },
        (error: unknown) => { cleanup(); reject(error); },
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

// One lock per group, acquired before the first await (and snapshot read).
// Copy IDs before SelectOutbound; never expand that set from later snapshots.
// Close failures must not roll back an acknowledged selection or mutate rows.
export function createGroupSwitchAction(api: GroupSwitchApi) {
  const pending = new Set<string>();
  return async (group: string, previous: string, target: string, signal: AbortSignal): Promise<GroupSwitchResult> => {
    throwIfAborted(signal);
    if (previous === target) return { status: "unchanged" };
    if (pending.has(group)) return { status: "busy" };
    pending.add(group);
    try {
      const ids = oldGroupConnectionIds(api.connections(), group);
      await runAbortable(() => api.select(group, target, signal), signal);
      throwIfAborted(signal);
      if (ids === null) return { status: "switched", tracking: false, requested: 0, failed: 0 };
      let index = 0;
      let requested = 0;
      let failed = 0;
      const worker = async () => {
        while (index < ids.length) {
          throwIfAborted(signal);
          const id = ids[index++];
          // Only a usable snapshot can definitely report this ID closed.
          // Missing rows and reconnecting/stale snapshots are not proof.
          const current = api.connections();
          const row = current.phase === "active" && current.data.loaded ? current.data.rows.get(id) : undefined;
          if (row && row.closedAt !== null) continue;
          try {
            await runAbortable(() => {
              requested++;
              return api.close(id, signal);
            }, signal);
          } catch {
            throwIfAborted(signal);
            failed++;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, ids.length) }, worker));
      throwIfAborted(signal);
      return { status: "switched", tracking: true, requested, failed };
    } finally {
      pending.delete(group);
    }
  };
}
