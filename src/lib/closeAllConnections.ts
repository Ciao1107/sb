import type { ConnectionsData } from "../api/daemon";
import type { StreamSnapshot } from "../api/stream";

// Count the complete backend snapshot, never the filtered or capped display list.
export function activeConnectionCount(data: ConnectionsData): number {
  let count = 0;
  for (const row of data.rows.values()) if (row.closedAt === null) count++;
  return count;
}

export function canCloseAllConnections(snapshot: StreamSnapshot<ConnectionsData>, activeCount: number): boolean {
  return snapshot.phase === "active" && snapshot.data.loaded && activeCount > 0;
}

// The synchronous lock precedes both React's next render and the RPC invocation.
// Never mutate stream data: only the backend can report which connections closed.
export function createCloseAllAction(close: () => Promise<void>, onError: (error: unknown) => void, onPending: (pending: boolean) => void) {
  let pending = false;
  return async (enabled: boolean): Promise<void> => {
    if (!enabled || pending) return;
    pending = true;
    onPending(true);
    try {
      await close();
    } catch (error) {
      onError(error);
    } finally {
      pending = false;
      onPending(false);
    }
  };
}
