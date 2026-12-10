import type { GroupItem } from "../gen/daemon/started_service_pb";

/** Display-only stable ordering; never mutates the daemon's array or items. */
export function sortGroupItemsByDelay<T extends Pick<GroupItem, "urlTestDelay">>(items: readonly T[]): T[] {
  const delay = (item: T) =>
    Number.isFinite(item.urlTestDelay) && item.urlTestDelay > 0 ? item.urlTestDelay : Infinity;
  return [...items].sort((a, b) => {
    const left = delay(a);
    const right = delay(b);
    return left === right ? 0 : left < right ? -1 : 1;
  });
}
