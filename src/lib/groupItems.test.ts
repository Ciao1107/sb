import { describe, expect, it } from "vitest";
import { sortGroupItemsByDelay } from "./groupItems";

const item = (tag: string, urlTestDelay: number) => ({ tag, urlTestDelay });
const tags = (items: ReturnType<typeof item>[]) => items.map((entry) => entry.tag);

describe("sortGroupItemsByDelay", () => {
  it("sorts measured nodes ascending, not alphabetically", () => {
    expect(tags(sortGroupItemsByDelay([item("A", 80), item("Z", 12), item("B", 35)]))).toEqual(["Z", "B", "A"]);
  });
  it("keeps equal positive delays in daemon order", () => {
    expect(tags(sortGroupItemsByDelay([item("Z", 20), item("A", 20), item("C", 1)]))).toEqual(["C", "Z", "A"]);
  });
  it("places untested, failed, and nonfinite delays last, stably", () => {
    const input = [item("untested", 0), item("failed", -1), item("slow", 100), item("nan", NaN), item("infinity", Infinity), item("negative-infinity", -Infinity), item("fast", 1)];
    expect(tags(sortGroupItemsByDelay(input))).toEqual(["fast", "slow", "untested", "failed", "nan", "infinity", "negative-infinity"]);
  });
  it("does not mutate a frozen backend array or clone its nodes", () => {
    const slow = Object.freeze(item("slow", 80));
    const fast = Object.freeze(item("fast", 20));
    const input = Object.freeze([slow, fast]);
    const sorted = sortGroupItemsByDelay(input);
    expect(input).toEqual([slow, fast]);
    expect(sorted).not.toBe(input);
    expect(sorted[0]).toBe(fast);
    expect(sorted[1]).toBe(slow);
  });
  it("handles empty and singleton groups", () => {
    expect(sortGroupItemsByDelay([])).toEqual([]);
    expect(tags(sortGroupItemsByDelay([item("one", 0)]))).toEqual(["one"]);
  });
  it("preserves original order when every node is unmeasured or failed", () => {
    expect(tags(sortGroupItemsByDelay([item("Z", -2), item("B", 0), item("A", -1)]))).toEqual(["Z", "B", "A"]);
  });
  it("recalculates on new streamed delays without retaining previous sort order", () => {
    const initial = [item("first", 80), item("second", 20), item("third", 0)];
    expect(tags(sortGroupItemsByDelay(initial))).toEqual(["second", "first", "third"]);
    const next = initial.map((entry) => ({ ...entry, urlTestDelay: entry.tag === "third" ? 1 : 20 }));
    expect(tags(sortGroupItemsByDelay(next))).toEqual(["third", "first", "second"]);
  });
});
