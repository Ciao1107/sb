import { describe, expect, it } from "vitest";

import {
  MOBILE_NAV_PAGES, adjacentSwipePage, availableMobilePages, beginSwipe,
  finishSwipe, isHorizontalSwipe, moveSwipe,
} from "./mobilePageSwipe";

const pages = MOBILE_NAV_PAGES;
const sample = (x: number, y: number, time = 0) => ({ x, y, time });

describe("availableMobilePages and adjacentSwipePage", () => {
  it("permits exactly the ordered main routes and filters caller availability", () => {
    expect(availableMobilePages()).toEqual(["overview", "groups", "connections", "logs", "settings"]);
    expect(availableMobilePages(["settings/preferences", "groups", "tools", "overview"])).toEqual(["overview", "groups"]);
    expect(adjacentSwipePage(["overview", "groups", "connections", "logs", "settings", "settings/editor"], "settings/preferences", "next")).toBeNull();
    expect(adjacentSwipePage(pages, "tools/network-quality", "next")).toBeNull();
  });

  it("moves one available neighbor without wrapping", () => {
    expect(adjacentSwipePage(pages, "groups", "previous")).toBe("overview");
    expect(adjacentSwipePage(["overview", "connections", "logs"], "overview", "next")).toBe("connections");
    expect(adjacentSwipePage(pages, "overview", "previous")).toBeNull();
    expect(adjacentSwipePage(pages, "settings", "next")).toBeNull();
  });

  it("returns null if current page is unavailable", () => {
    expect(adjacentSwipePage(["overview", "logs"], "groups", "next")).toBeNull();
  });
});

describe("swipe threshold and gesture path", () => {
  it("requires >=72 px and >=1.5 horizontal dominance", () => {
    expect(isHorizontalSwipe(-72, 48)).toBe(true);
    expect(isHorizontalSwipe(72, 49)).toBe(false);
    expect(isHorizontalSwipe(71, 0)).toBe(false);
    expect(isHorizontalSwipe(100, -70)).toBe(false);
  });

  it("detects left and right swipes", () => {
    expect(finishSwipe(beginSwipe(sample(100, 0)), sample(28, 0, 200))).toBe("next");
    expect(finishSwipe(beginSwipe(sample(0, 0)), sample(72, 0, 200))).toBe("previous");
  });

  it("rejects vertical path over 16px even after reversal", () => {
    let g = beginSwipe(sample(0, 0));
    g = moveSwipe(g, sample(0, 10, 50));
    g = moveSwipe(g, sample(0, 0, 100));
    expect(g.cancelled).toBe(true);
    expect(finishSwipe(g, sample(100, 0, 200))).toBeNull();
    expect(finishSwipe(beginSwipe(sample(0, 0)), sample(100, 17, 200))).toBeNull();
  });

  it("allows exactly 16px vertical travel, rejects >700ms", () => {
    const g = moveSwipe(beginSwipe(sample(0, 0)), sample(0, 16, 100));
    expect(g.cancelled).toBe(false);
    expect(finishSwipe(g, sample(100, 16, 700))).toBe("previous");
    expect(moveSwipe(beginSwipe(sample(0, 0)), sample(80, 0, 701)).cancelled).toBe(true);
    expect(finishSwipe(beginSwipe(sample(0, 0)), sample(80, 0, 701))).toBeNull();
  });
});
