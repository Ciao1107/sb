import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as storage from "../lib/storage";
import { loadConnectionDisplayMode, saveConnectionDisplayMode, type ConnectionDisplayMode } from "./connectionDisplayPreferences";

const STORAGE_KEY = "sing-box-dashboard.connection-display";
const modes: ConnectionDisplayMode[] = ["auto", "cards", "table"];

class MemoryStorage {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("connection display mode storage wrapper contract", () => {
  beforeEach(() => {
    vi.spyOn(storage, "loadStoredJson").mockReturnValue(null);
    vi.spyOn(storage, "saveStoredJson").mockImplementation(() => undefined);
  });

  it.each(modes)("loads the stored %s mode with the unprefixed key", (mode) => {
    vi.mocked(storage.loadStoredJson).mockReturnValue(mode);
    expect(loadConnectionDisplayMode()).toBe(mode);
    expect(storage.loadStoredJson).toHaveBeenCalledWith("connection-display");
    expect(storage.saveStoredJson).not.toHaveBeenCalled();
  });

  it.each([null, undefined])("defaults to auto for missing %s", (value) => {
    vi.mocked(storage.loadStoredJson).mockReturnValue(value);
    expect(loadConnectionDisplayMode()).toBe("auto");
  });

  it("rejects invalid strings and non-string values", () => {
    const values: unknown[] = ["", "AUTO", "Cards", " cards", "table ", "list", false, 0, [], ["cards"], { mode: "table" }];
    for (const value of values) {
      vi.mocked(storage.loadStoredJson).mockReturnValue(value);
      expect(loadConnectionDisplayMode(), JSON.stringify(value)).toBe("auto");
    }
  });

  it("falls back to auto when reads throw", () => {
    vi.mocked(storage.loadStoredJson).mockImplementation(() => { throw new Error("read failed"); });
    expect(loadConnectionDisplayMode()).toBe("auto");
  });

  it.each(modes)("saves %s through the existing JSON wrapper", (mode) => {
    expect(saveConnectionDisplayMode(mode)).toBeUndefined();
    expect(storage.saveStoredJson).toHaveBeenCalledWith("connection-display", mode);
    expect(storage.loadStoredJson).not.toHaveBeenCalled();
  });

  it("silently ignores write failures", () => {
    vi.mocked(storage.saveStoredJson).mockImplementation(() => { throw new Error("write failed"); });
    expect(() => saveConnectionDisplayMode("table")).not.toThrow();
  });
});

describe("connection display mode with browser storage", () => {
  let browserStorage: MemoryStorage;

  beforeEach(() => {
    browserStorage = new MemoryStorage();
    vi.stubGlobal("localStorage", browserStorage);
  });

  it("round-trips all modes under the prefixed key", () => {
    for (const mode of modes) {
      saveConnectionDisplayMode(mode);
      expect(browserStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(mode));
      expect(loadConnectionDisplayMode()).toBe(mode);
    }
  });

  it("defaults to auto when storage is absent", () => {
    expect(loadConnectionDisplayMode()).toBe("auto");
    expect(browserStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("survives malformed JSON without rewriting it", () => {
    browserStorage.setItem(STORAGE_KEY, "{not json");
    const setItem = vi.spyOn(browserStorage, "setItem");
    expect(loadConnectionDisplayMode()).toBe("auto");
    expect(browserStorage.getItem(STORAGE_KEY)).toBe("{not json");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("falls back safely when browser reads or writes fail", () => {
    const getItem = vi.spyOn(browserStorage, "getItem").mockImplementation(() => { throw new Error("read denied"); });
    expect(loadConnectionDisplayMode()).toBe("auto");
    expect(getItem).toHaveBeenCalledWith(STORAGE_KEY);
    vi.spyOn(browserStorage, "setItem").mockImplementation(() => { throw new Error("write denied"); });
    expect(() => saveConnectionDisplayMode("cards")).not.toThrow();
  });
});
