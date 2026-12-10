import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as storage from "../lib/storage";
import { loadGroupLayout, saveGroupLayout, type GroupLayout } from "./groupLayoutPreferences";

const STORAGE_KEY = "sing-box-dashboard.group-layout";
const layouts: GroupLayout[] = ["single", "double"];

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

describe("group layout storage wrapper contract", () => {
  beforeEach(() => {
    vi.spyOn(storage, "loadStoredJson").mockReturnValue(null);
    vi.spyOn(storage, "saveStoredJson").mockImplementation(() => undefined);
  });

  describe("loadGroupLayout", () => {
    it.each(layouts)("loads the stored %s layout using the unprefixed key", (layout) => {
      vi.mocked(storage.loadStoredJson).mockReturnValue(layout);

      expect(loadGroupLayout()).toBe(layout);
      expect(storage.loadStoredJson).toHaveBeenCalledTimes(1);
      expect(storage.loadStoredJson).toHaveBeenCalledWith("group-layout");
      expect(storage.saveStoredJson).not.toHaveBeenCalled();
    });

    it.each([null, undefined])("defaults to single when the stored value is %s", (value) => {
      vi.mocked(storage.loadStoredJson).mockReturnValue(value);

      expect(loadGroupLayout()).toBe("single");
      expect(storage.saveStoredJson).not.toHaveBeenCalled();
    });

    it("rejects strings other than the exact double literal", () => {
      for (const value of ["", "DOUBLE", "Double", " double", "double ", "two", '"double"']) {
        vi.mocked(storage.loadStoredJson).mockReturnValue(value);
        expect(loadGroupLayout(), JSON.stringify(value)).toBe("single");
      }
    });

    it("rejects non-string values without coercing them", () => {
      const values: unknown[] = [
        false,
        true,
        0,
        1,
        NaN,
        [],
        ["double"],
        { layout: "double" },
        { toString: () => "double" },
      ];
      for (const value of values) {
        vi.mocked(storage.loadStoredJson).mockReturnValue(value);
        expect(loadGroupLayout()).toBe("single");
      }
    });

    it("falls back to single when the storage wrapper throws", () => {
      vi.mocked(storage.loadStoredJson).mockImplementation(() => {
        throw new Error("Storage read is unavailable");
      });

      expect(loadGroupLayout()).toBe("single");
      expect(storage.saveStoredJson).not.toHaveBeenCalled();
    });
  });

  describe("saveGroupLayout", () => {
    it.each(layouts)("saves %s through the existing JSON wrapper", (layout) => {
      expect(saveGroupLayout(layout)).toBeUndefined();
      expect(storage.saveStoredJson).toHaveBeenCalledTimes(1);
      expect(storage.saveStoredJson).toHaveBeenCalledWith("group-layout", layout);
      expect(storage.loadStoredJson).not.toHaveBeenCalled();
    });

    it("silently ignores storage wrapper write failures", () => {
      vi.mocked(storage.saveStoredJson).mockImplementation(() => {
        throw new Error("Storage write is unavailable");
      });

      expect(() => saveGroupLayout("double")).not.toThrow();
      expect(storage.saveStoredJson).toHaveBeenCalledWith("group-layout", "double");
      expect(storage.loadStoredJson).not.toHaveBeenCalled();
    });
  });
});

describe("group layout with the real browser storage wrappers", () => {
  let browserStorage: MemoryStorage;

  beforeEach(() => {
    browserStorage = new MemoryStorage();
    vi.stubGlobal("localStorage", browserStorage);
  });

  it("round-trips both layouts as JSON at the prefixed browser key", () => {
    for (const layout of layouts) {
      saveGroupLayout(layout);

      expect(browserStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(layout));
      expect(browserStorage.getItem("group-layout")).toBeNull();
      expect(loadGroupLayout()).toBe(layout);
    }
  });

  it("defaults to single without writing a missing preference", () => {
    const setItem = vi.spyOn(browserStorage, "setItem");

    expect(loadGroupLayout()).toBe("single");
    expect(browserStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
  });

  it("survives malformed JSON without rewriting it", () => {
    browserStorage.setItem(STORAGE_KEY, "{not json");
    const setItem = vi.spyOn(browserStorage, "setItem");

    expect(loadGroupLayout()).toBe("single");
    expect(browserStorage.getItem(STORAGE_KEY)).toBe("{not json");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("falls back to single when localStorage reads fail", () => {
    const getItem = vi.spyOn(browserStorage, "getItem").mockImplementation(() => {
      throw new Error("Storage access denied");
    });

    expect(loadGroupLayout()).toBe("single");
    expect(getItem).toHaveBeenCalledWith(STORAGE_KEY);
  });

  it("ignores failed writes without changing the previous preference", () => {
    browserStorage.setItem(STORAGE_KEY, JSON.stringify("double"));
    const setItem = vi.spyOn(browserStorage, "setItem").mockImplementation(() => {
      throw new Error("Storage quota exceeded");
    });

    expect(() => saveGroupLayout("single")).not.toThrow();
    expect(setItem).toHaveBeenCalledWith(STORAGE_KEY, JSON.stringify("single"));
    expect(loadGroupLayout()).toBe("double");
  });

  it("is safe when browser storage is unavailable in Node", () => {
    vi.stubGlobal("localStorage", undefined);

    expect(loadGroupLayout()).toBe("single");
    expect(() => saveGroupLayout("double")).not.toThrow();
  });

  it("does not read or change unrelated storage keys", () => {
    const unrelated = [
      ["sing-box-dashboard.servers", '[{"id":"home","url":"localhost:9090"}]'],
      ["sing-box-dashboard.connection-sort", '"traffic"'],
      ["sing-box-dashboard.connection-state-filter", '"closed"'],
      ["sing-box-dashboard.connection-sort-direction", '"asc"'],
      ["other-app.setting", '"keep"'],
      ["group-layout", '"double"'],
    ] as const;
    for (const [key, value] of unrelated) {
      browserStorage.setItem(key, value);
    }
    const getItem = vi.spyOn(browserStorage, "getItem");
    const setItem = vi.spyOn(browserStorage, "setItem");

    expect(loadGroupLayout()).toBe("single");
    saveGroupLayout("double");
    expect(loadGroupLayout()).toBe("double");
    saveGroupLayout("single");
    expect(loadGroupLayout()).toBe("single");
    expect(getItem.mock.calls.map(([key]) => key)).toEqual([STORAGE_KEY, STORAGE_KEY, STORAGE_KEY]);
    expect(setItem.mock.calls).toEqual([
      [STORAGE_KEY, '"double"'],
      [STORAGE_KEY, '"single"'],
    ]);
    for (const [key, value] of unrelated) {
      expect(browserStorage.getItem(key)).toBe(value);
    }
  });
});
