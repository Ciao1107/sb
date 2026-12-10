export const MOBILE_NAV_PAGES = ["overview", "groups", "connections", "logs", "settings"] as const;
export type MobileNavPage = (typeof MOBILE_NAV_PAGES)[number];
export type SwipeDirection = "previous" | "next";

export interface SwipeSample {
  x: number;
  y: number;
  time: number;
}

export interface SwipeGesture {
  start: SwipeSample;
  last: SwipeSample;
  verticalTravel: number;
  cancelled: boolean;
}

/** Keeps only exact, top-level pages, retaining the caller's availability order. */
export function availableMobilePages(pages: readonly string[] = MOBILE_NAV_PAGES): MobileNavPage[] {
  return MOBILE_NAV_PAGES.filter((page) => pages.includes(page));
}

export function adjacentSwipePage(
  pages: readonly string[], currentPage: string, direction: SwipeDirection,
): string | null {
  const validPages = availableMobilePages(pages);
  if (!MOBILE_NAV_PAGES.includes(currentPage as MobileNavPage)) return null;
  const index = validPages.indexOf(currentPage as MobileNavPage);
  if (index < 0) return null;
  const nextIndex = index + (direction === "next" ? 1 : -1);
  return nextIndex >= 0 && nextIndex < validPages.length ? validPages[nextIndex] : null;
}

export function isHorizontalSwipe(deltaX: number, deltaY: number, threshold = 72): boolean {
  return Math.abs(deltaX) >= threshold && Math.abs(deltaX) >= Math.abs(deltaY) * 1.5;
}

export function beginSwipe(sample: SwipeSample): SwipeGesture {
  return { start: sample, last: sample, verticalTravel: 0, cancelled: false };
}

/** Tracks the entire vertical path, so a vertical excursion cannot be hidden by reversal. */
export function moveSwipe(gesture: SwipeGesture, sample: SwipeSample): SwipeGesture {
  if (gesture.cancelled) return gesture;
  const verticalTravel = gesture.verticalTravel + Math.abs(sample.y - gesture.last.y);
  return {
    ...gesture,
    last: sample,
    verticalTravel,
    cancelled: verticalTravel > 16 || sample.time - gesture.start.time > 700,
  };
}

export function finishSwipe(gesture: SwipeGesture, sample: SwipeSample): SwipeDirection | null {
  if (gesture.cancelled || sample.time - gesture.start.time > 700) return null;
  const deltaX = sample.x - gesture.start.x;
  const deltaY = sample.y - gesture.start.y;
  if (gesture.verticalTravel + Math.abs(sample.y - gesture.last.y) > 16 || !isHorizontalSwipe(deltaX, deltaY)) return null;
  return deltaX < 0 ? "next" : "previous";
}
