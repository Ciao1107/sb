import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from "react";

import { useLatestRef } from "./useLatest";
import {
  adjacentSwipePage, beginSwipe, finishSwipe, moveSwipe,
  type SwipeGesture, type SwipeSample, type SwipeDirection,
} from "../lib/mobilePageSwipe";

export { MOBILE_NAV_PAGES } from "../lib/mobilePageSwipe";
import { MOBILE_NAV_PAGES } from "../lib/mobilePageSwipe";

function isTopLevelPage(page: string): boolean {
  return (MOBILE_NAV_PAGES as readonly string[]).includes(page);
}

function isInteractiveOrExcluded(target: EventTarget | null, main: HTMLElement): boolean {
  if (!(target instanceof Element)) return true;
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed) return true;
  if (document.querySelector('dialog[open], .drawer, .menu')) return true;
  if (main.querySelector(".back-button")) return true;
  const interactive = "input, textarea, select, button, a, [contenteditable]:not([contenteditable='false']), [role='button'], [role='link'], [role='menuitem'], [role='dialog'], [role='slider'], [role='textbox']";
  let node: Element | null = target;
  while (node) {
    if (node.matches(`${interactive}, [data-no-page-swipe], .detail`)) return true;
    if (node instanceof HTMLElement) {
      const overflowX = getComputedStyle(node).overflowX;
      if ((overflowX === "auto" || overflowX === "scroll" || overflowX === "overlay") && node.scrollWidth > node.clientWidth) return true;
    }
    if (node === main) break;
    node = node.parentElement;
  }
  return false;
}

function pageAtGestureEnd(
  gesture: SwipeGesture | null, sample: SwipeSample, currentPage: string, pages: readonly string[],
): string | null {
  if (!gesture) return null;
  const direction = finishSwipe(gesture, sample);
  return direction ? adjacentSwipePage(pages, currentPage, direction) : null;
}

export function useMobilePageSwipe(
  enabled: boolean,
  currentPage: string,
  onNavigate: (page: string) => void,
  pages: readonly string[] = MOBILE_NAV_PAGES,
) {
  const gesture = useRef<SwipeGesture | null>(null);
  const callbackRef = useLatestRef(onNavigate);
  const enabledRef = useLatestRef(enabled);
  const pageRef = useLatestRef(currentPage);
  const pagesRef = useLatestRef(pages);
  const touchId = useRef<number | null>(null);
  const previousPage = useRef(currentPage);

  useLayoutEffect(() => {
    if (previousPage.current !== currentPage) { gesture.current = null; touchId.current = null; }
    previousPage.current = currentPage;
  }, [currentPage]);
  useLayoutEffect(() => {
    if (!enabled) { gesture.current = null; touchId.current = null; }
  }, [enabled]);

  const startTouch = (event: ReactTouchEvent<HTMLElement>) => {
    gesture.current = null;
    touchId.current = null;
    if (!enabledRef.current || event.touches.length !== 1 || !isTopLevelPage(pageRef.current)) return;
    const main = event.currentTarget;
    if (isInteractiveOrExcluded(event.target, main)) return;
    const touch = event.changedTouches[0];
    if (touch) {
      touchId.current = touch.identifier;
      gesture.current = beginSwipe({ x: touch.clientX, y: touch.clientY, time: event.timeStamp });
    }
  };
  const moveTouch = (event: ReactTouchEvent<HTMLElement>) => {
    if (!gesture.current) return;
    if (!enabledRef.current || !isTopLevelPage(pageRef.current) || event.touches.length !== 1 || event.touches[0]?.identifier !== touchId.current || isInteractiveOrExcluded(event.target, event.currentTarget)) { gesture.current = null; touchId.current = null; return; }
    const touch = Array.from(event.changedTouches).find((item) => item.identifier === touchId.current);
    if (touch) gesture.current = moveSwipe(gesture.current, { x: touch.clientX, y: touch.clientY, time: event.timeStamp });
  };
  const endTouch = (event: ReactTouchEvent<HTMLElement>) => {
    const active = gesture.current;
    const id = touchId.current;
    gesture.current = null;
    touchId.current = null;
    if (!enabledRef.current || !active || !isTopLevelPage(pageRef.current) || isInteractiveOrExcluded(event.target, event.currentTarget)) return;
    if (event.touches.length !== 0) return;
    const touch = Array.from(event.changedTouches).find((item) => item.identifier === id);
    if (!touch) return;
    const target = pageAtGestureEnd(active, { x: touch.clientX, y: touch.clientY, time: event.timeStamp }, pageRef.current, pagesRef.current);
    if (target) callbackRef.current(target);
  };
  const cancelTouch = () => { gesture.current = null; };

  // Legacy pointer API remains available for existing consumers; the app should wire touch
  // handlers instead, which preserve browser-native horizontal scrolling and pinch gestures.
  const pointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    gesture.current = null;
    touchId.current = null;
    if (!enabledRef.current || !event.isPrimary || event.pointerType !== "touch" || !isTopLevelPage(pageRef.current)) return;
    if (isInteractiveOrExcluded(event.target, event.currentTarget)) return;
    gesture.current = beginSwipe({ x: event.clientX, y: event.clientY, time: event.timeStamp });
  };
  const pointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!gesture.current) return;
    if (!event.isPrimary || !enabledRef.current || !isTopLevelPage(pageRef.current) || isInteractiveOrExcluded(event.target, event.currentTarget)) { gesture.current = null; return; }
    gesture.current = moveSwipe(gesture.current, { x: event.clientX, y: event.clientY, time: event.timeStamp });
  };
  const pointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const active = gesture.current;
    gesture.current = null;
    if (!enabledRef.current || !event.isPrimary) return;
    const target = pageAtGestureEnd(active, { x: event.clientX, y: event.clientY, time: event.timeStamp }, pageRef.current, pagesRef.current);
    if (target) callbackRef.current(target);
  };
  const pointerCancel = () => { gesture.current = null; };

  return {
    onTouchStart: startTouch, onTouchMove: moveTouch, onTouchEnd: endTouch, onTouchCancel: cancelTouch,
    onPointerDown: pointerDown, onPointerMove: pointerMove, onPointerUp: pointerUp,
    onPointerCancel: pointerCancel, onLostPointerCapture: pointerCancel,
  };
}

export const swipeNavigationTarget = (current: string, direction: SwipeDirection, pages: readonly string[] = MOBILE_NAV_PAGES) =>
  adjacentSwipePage(pages, current, direction);
export const isSwipeExcludedTarget = (target: EventTarget | null): boolean => !(target instanceof Element) ||
  Boolean(target.closest("input, textarea, select, button, a, [contenteditable]:not([contenteditable='false']), [role='button'], [role='link'], [data-no-page-swipe]"));
