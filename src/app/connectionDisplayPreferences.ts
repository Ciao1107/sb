import { loadStoredJson, saveStoredJson } from "../lib/storage";

const CONNECTION_DISPLAY_KEY = "connection-display";

export type ConnectionDisplayMode = "auto" | "cards" | "table";

const DISPLAY_MODES: ConnectionDisplayMode[] = ["auto", "cards", "table"];

export function loadConnectionDisplayMode(): ConnectionDisplayMode {
  try {
    const value = loadStoredJson(CONNECTION_DISPLAY_KEY);
    return DISPLAY_MODES.find((mode) => mode === value) ?? "auto";
  } catch {
    return "auto";
  }
}

export function saveConnectionDisplayMode(value: ConnectionDisplayMode): void {
  try {
    saveStoredJson(CONNECTION_DISPLAY_KEY, value);
  } catch {
    // Persistence is best-effort; callers retain the current mode in UI state.
  }
}
