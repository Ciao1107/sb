import { loadStoredJson, saveStoredJson } from "../lib/storage";

const GROUP_LAYOUT_KEY = "group-layout";

export type GroupLayout = "single" | "double";

export function loadGroupLayout(): GroupLayout {
  try {
    return loadStoredJson(GROUP_LAYOUT_KEY) === "double" ? "double" : "single";
  } catch {
    return "single";
  }
}

export function saveGroupLayout(value: GroupLayout): void {
  try {
    saveStoredJson(GROUP_LAYOUT_KEY, value);
  } catch {
    // Persistence is best-effort; callers retain the current layout in UI state.
  }
}
